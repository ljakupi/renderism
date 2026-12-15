import { query, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { registerBlenderJobs } from "@renderism/blender";
import { registerRenderJobs } from "@renderism/render";
import {
  addMessage, clearAgentSession, closeTurn, costSummary, emitEvent, ensureProjectDirs, getAgentSessionId, lastSdkRunningTotal,
  listViews, newId, recordTurnCost, requireProject, setAgentSessionId, stubSwitchedOn, touchProject, turnSpending, updateMessage,
} from "@renderism/core";
import { logCostGap, sdkTurnCost } from "./cost-check.ts";
import { projectHooks, type OnlyView } from "./hooks.ts";
import { MODEL, SYSTEM_PROMPT, projectStateBlock } from "./prompt.ts";
import { runScriptedTurn } from "./scripted-agent.ts";
import { splitToolOutput } from "./tool-failures.ts";
import { SERVER_NAME, TOOL_NAMES, createProjectTools, qualified } from "./tools.ts";

/** Most one chat turn may spend on the model, on top of the project budget check. */
export const TURN_CAP_USD = 3;
const MAX_TURNS = 60;
// USD per million tokens for claude-opus-5-5. A turn's cost is worked out from its own token
// usage: on a resumed conversation the SDK's total_cost_usd is the running total of the whole
// conversation, not of the turn (measured: three turns reported 0.42, 0.66, 0.70 for a real
// spend of 0.42, 0.23, 0.04).
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };

/** Cost in USD of the model requests whose usage records are given. */
/**
 * Combine two usage reports of the same API message. Later reports repeat or extend earlier
 * ones (counts only grow), and a report may leave fields out, so each count keeps its largest value.
 */
export function mergeUsage(previous: any, next: any): any {
  if (!previous) return next;
  const merged = { ...previous, ...next };
  for (const key of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) {
    merged[key] = Math.max(previous[key] ?? 0, next[key] ?? 0);
  }
  merged.cache_creation = next.cache_creation ?? previous.cache_creation;
  return merged;
}

export function usageCost(usages: Iterable<any>): number {
  let usd = 0;
  for (const u of usages) {
    // Cache writes cost more with the one-hour lifetime; without the breakdown assume five minutes.
    const write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const write5m = u.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - write1h);
    usd += ((u.input_tokens ?? 0) * PRICE.input + (u.output_tokens ?? 0) * PRICE.output +
      (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + write5m * PRICE.cacheWrite5m + write1h * PRICE.cacheWrite1h) / 1e6;
  }
  return usd;
}

type Running = { abort: AbortController; done: Promise<void> };
// Runs live in this process, also across Next.js dev reloads.
const running: Map<string, Running> = ((globalThis as any).__renderismAgentRuns ??= new Map());

export const isAgentRunning = (projectId: string) => running.has(projectId);

export function stopAgentTurn(projectId: string) {
  running.get(projectId)?.abort.abort();
}

/** Forget the conversation (the transcript shown in the UI stays). */
export function resetAgentSession(projectId: string) {
  if (running.has(projectId)) throw new Error("The assistant is working on this project. Stop it first, then start a new conversation.");
  clearAgentSession(projectId);
  addMessage({ projectId, role: "system", kind: "result", data: { note: "Started a new conversation. The assistant no longer remembers earlier messages." } });
}

/**
 * Start one chat turn. Returns as soon as the run has started; everything it produces
 * reaches the UI through project events and the stored transcript. `context` is text the app
 * adds for the agent (such as `viewContextBlock`); it goes to the model with the message, and the
 * transcript keeps the user's text alone. With `onlyView`, the turn may render that view and no other.
 */
export function startAgentTurn(projectId: string, userText: string, context = "", onlyView?: OnlyView): { done: Promise<void> } {
  const text = userText.trim();
  if (!text) throw new Error("empty message");
  requireProject(projectId);
  if (running.has(projectId)) throw new Error("The assistant is already working on this project. Wait until it is done, or stop it first.");
  // The browser test's stand-in for the agent; refused (by throwing) while a real key is set.
  const scripted = stubSwitchedOn("RENDERISM_STUB_AGENT");
  if (!scripted && !process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set. Add it to .env.local and restart the app.");
  if (costSummary(projectId).remainingUsd <= 0) throw new Error("The project budget is used up. Raise it in the project settings to continue.");

  registerBlenderJobs();
  registerRenderJobs();
  const { id: turnId } = addMessage({ projectId, role: "user", kind: "text", data: { text } });
  touchProject(projectId);

  const abort = new AbortController();
  // The cap is enforced here, from token usage, for the same reason the cost is: the SDK's own
  // budget option would be measured against the conversation's running total.
  const capUsd = Math.min(TURN_CAP_USD, costSummary(projectId).remainingUsd);
  const prompt = context.trim() ? `${context.trim()}\n\n${text}` : text;
  const turn: Turn = { projectId, turnId, text: prompt, abort, onlyView, usage: new Map(), capUsd };
  const done = (scripted ? runScriptedTurn(projectId, turnId, abort.signal, onlyView?.source) : runTurn(turn))
    .catch((error) => {
      if (!abort.signal.aborted) {
        addMessage({ projectId, role: "system", kind: "error", data: { text: error instanceof Error ? error.message : String(error) } });
        if (turnSpending(projectId, turnId).totalUsd > 0) turn.closing ??= {};
      }
    })
    .then(() => {
      // Here and nowhere earlier, so that the turn has one line: the SDK can report an error result
      // and then throw, and a turn can be started again after its result.
      if (turn.closing) closeTurn(projectId, turnId, turn.closing);
    })
    .finally(() => {
      running.delete(projectId);
      emitEvent(projectId, { type: "agent.status", running: false });
    });
  running.set(projectId, { abort, done });
  emitEvent(projectId, { type: "agent.status", running: true, activity: "Thinking" });
  return { done };
}

type Turn = {
  projectId: string; turnId: string; text: string; abort: AbortController; onlyView: OnlyView | undefined;
  /** The turn's usage so far by API message id, kept when the turn is started again, so that nothing counted is lost. */
  usage: Map<string, any>;
  /** The most the whole turn may spend on the model, also when it is started again. */
  capUsd: number;
  /** What the message that closes the turn says beside its cost; absent while there is nothing to close. */
  closing?: Record<string, unknown>;
};

async function runTurn(turn: Turn) {
  const { projectId, abort } = turn;
  const resume = getAgentSessionId(projectId);
  try {
    await consume(turn, resume);
  } catch (error) {
    // A session file can be missing (deleted, or made on another machine): start fresh once.
    if (resume && !abort.signal.aborted && /no conversation found|session.*not found|ENOENT/i.test(String(error))) {
      clearAgentSession(projectId);
      turn.closing = undefined; // the lost attempt's, whose end is not the turn's
      await consume(turn, undefined);
    } else {
      throw error;
    }
  }
}

async function consume(turn: Turn, resume: string | undefined) {
  const { projectId, turnId, text, abort, onlyView, usage: usageByMessage, capUsd } = turn;
  /** What the turn had cost when its conversation was lost and it was started again; the SDK's figures leave it out. */
  const usdBefore = usageCost(usageByMessage.values());
  let overCap = false;
  // Read before this turn has a row of its own, which would be the last one of the conversation.
  const sdkTotalBefore = resume ? lastSdkRunningTotal(projectId, resume) : 0;
  const options: Options = {
    model: MODEL,
    effort: "high", // mapping views and comparing renders is careful visual work
    systemPrompt: SYSTEM_PROMPT,
    mcpServers: { [SERVER_NAME]: createProjectTools(projectId, abort.signal, turnId) },
    tools: [], // no built-in tools: everything the agent does goes through the project's own tools
    allowedTools: TOOL_NAMES.map(qualified),
    settingSources: [],
    cwd: ensureProjectDirs(projectId),
    maxTurns: MAX_TURNS,
    includePartialMessages: true,
    hooks: projectHooks(projectId, onlyView),
    abortController: abort,
    ...(resume ? { resume } : {}),
  };

  const toolMessages = new Map<string, string>(); // tool_use id -> transcript message id
  const toolNames = new Map<string, string>(); // tool_use id -> tool name
  const streaming: string[] = []; // transcript ids of text blocks being streamed, oldest first
  let streamingReply: string | undefined; // API message id of the reply being streamed
  let conversationId: string | undefined; // stored with the turn's cost, so the next turn finds the SDK's total before it
  let recordedUsd: number | undefined; // what the turn's ledger row holds; undefined while it has none
  let gotResult = false;

  try {
    for await (const message of query({ prompt: `${projectStateBlock(projectId)}\n\n${text}`, options })) {
      if (handle(message)) gotResult = true;
    }
  } finally {
    for (const messageId of toolMessages.values()) updateMessage(messageId, { status: "stopped" });
    if (!gotResult) {
      // Stopped, over its cap, or crashed before the final result message.
      if (recordedUsd !== undefined) {
        recordTurnCost(projectId, turnId, { amountUsd: usageCost(usageByMessage.values()), running: false, meta: { stopped: true, overCap, conversationId } });
      }
      if (overCap) turn.closing = { note: RESULT_NOTES.error_max_budget_usd };
      else if (abort.signal.aborted) turn.closing = { note: "Stopped." };
    }
  }

  function recordUsage(messageId: string, usage: any) {
    if (!usage) return;
    usageByMessage.set(messageId, mergeUsage(usageByMessage.get(messageId), usage));
    recordCostSoFar();
  }
  /**
   * The turn's cost is in the ledger as it grows, so it is there also when the app is closed. The
   * row is made at zero when the conversation is known: the SDK may count a request that was cut
   * off, so the total before this turn is then no longer the one to measure the next turn from.
   */
  function recordCostSoFar() {
    const usd = usageCost(usageByMessage.values());
    if (usd === recordedUsd) return;
    recordTurnCost(projectId, turnId, { amountUsd: usd, running: true, meta: { conversationId } });
    recordedUsd = usd;
  }
  function checkCap() {
    if (!overCap && usageCost(usageByMessage.values()) >= capUsd) {
      overCap = true;
      abort.abort();
    }
  }

  /** Returns true for the final result message. */
  function handle(message: SDKMessage): boolean {
    if (message.type === "system" && message.subtype === "init") {
      setAgentSessionId(projectId, message.session_id);
      conversationId = message.session_id;
      recordCostSoFar();
      return false;
    }
    if ("parent_tool_use_id" in message && message.parent_tool_use_id) return false; // subagent chatter

    if (message.type === "stream_event") {
      const event = message.event as any;
      // Token usage arrives in two parts: input and cache counts when a reply starts, and the
      // output count (which includes thinking) when it ends. The assistant messages the SDK
      // yields in between carry only the first part, so a turn priced from them alone misses
      // all of its output.
      if (event.type === "message_start" && event.message?.id) {
        streamingReply = event.message.id;
        recordUsage(event.message.id, event.message.usage);
      } else if (event.type === "message_delta" && streamingReply) {
        recordUsage(streamingReply, event.usage);
        checkCap();
      } else if (event.type === "content_block_start" && event.content_block?.type === "text") {
        streaming.push(newId());
      } else if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && streaming.length) {
        emitEvent(projectId, { type: "assistant.delta", messageId: streaming[streaming.length - 1]!, text: event.delta.text });
      }
      return false;
    }

    if (message.type === "assistant") {
      if (message.message.id) recordUsage(message.message.id, message.message.usage);
      checkCap();
      // The shot list is read once per reply, and only when the reply calls a tool.
      let nameOf: ViewNamer | undefined;
      for (const block of message.message.content) {
        if (block.type === "text" && block.text.trim()) {
          addMessage({ id: streaming.shift() ?? newId(), projectId, role: "assistant", kind: "text", data: { text: block.text } });
        } else if (block.type === "tool_use" || block.type === "mcp_tool_use") {
          const name = block.name.replace(`mcp__${SERVER_NAME}__`, "");
          const input = (block.input ?? {}) as Record<string, any>;
          // Progress is the status line and an approval is its own card: neither needs a tool row.
          if (name === "report_progress" || name === "request_approval") continue;
          nameOf ??= viewNamer(projectId);
          const summary = toolSummary(name, input, nameOf);
          const row = addMessage({
            projectId, role: "tool", kind: "tool",
            data: { name, status: "running", summary, code: name === "blender_exec" ? input.code : undefined },
          });
          toolMessages.set(block.id, row.id);
          toolNames.set(block.id, name);
          emitEvent(projectId, { type: "agent.status", running: true, activity: summary });
        }
      }
      return false;
    }

    if (message.type === "user") {
      const content = message.message.content;
      if (!Array.isArray(content)) return false;
      for (const block of content) {
        if (block.type !== "tool_result") continue;
        const messageId = toolMessages.get(block.tool_use_id);
        if (!messageId) continue;
        toolMessages.delete(block.tool_use_id);
        const parts = Array.isArray(block.content) ? block.content : [{ type: "text" as const, text: String(block.content ?? "") }];
        const { output, reason } = splitToolOutput(parts.map((p: any) => (p.type === "text" ? p.text : "")).join("\n")
          .replace(/\[Image: source: [^\]]*\]/g, "")); // the SDK's note about where it cached the image
        // A call cut off by Stop comes back as an error carrying the SDK's own interrupt text.
        const stopped = abort.signal.aborted && Boolean(block.is_error);
        const failed = !stopped && Boolean(block.is_error);
        updateMessage(messageId, {
          status: stopped ? "stopped" : failed ? "error" : "done",
          output: stopped ? "" : output.slice(0, 4000),
          // The sentence the architect reads in place of the technical output.
          ...(failed && reason ? { reason } : {}),
          // Tools name the files they wrote; show those images in the transcript. (look_at names
          // files it only read, which the user has already seen.)
          images: toolNames.get(block.tool_use_id) === "look_at" ? [] : [...new Set(output.match(/\b(?:previews|renders|panoramas)\/[\w.\-]+\.(?:png|jpg)\b/g) ?? [])],
        });
      }
      emitEvent(projectId, { type: "agent.status", running: true, activity: "Thinking" });
      return false;
    }

    if (message.type === "result") {
      // On a new conversation the SDK's total is this turn alone (since it was last started) and
      // exact, so it is a floor for our own count; on a resumed one it is the running total, and its increase is only compared.
      const counted = usageCost(usageByMessage.values());
      const costUsd = resume ? counted : Math.max(counted, usdBefore + (message.total_cost_usd ?? 0));
      const sdkTurnUsd = sdkTurnCost(message.total_cost_usd, sdkTotalBefore);
      recordTurnCost(projectId, turnId, {
        amountUsd: costUsd, running: false,
        // A request that failed at the API has the subtype "success" too; only is_error tells it apart.
        meta: { turns: message.num_turns, subtype: message.subtype, ...(message.is_error ? { failed: true } : {}), sdkRunningTotalUsd: message.total_cost_usd, sdkTurnUsd, conversationId },
      });
      if (sdkTurnUsd !== undefined) logCostGap(projectId, costUsd - usdBefore, sdkTurnUsd);
      turn.closing = { turns: message.num_turns, durationMs: message.duration_ms, note: resultNote(message.subtype, message.is_error) };
      return true;
    }
    return false;
  }
}

const RESULT_NOTES: Record<string, string> = {
  error_max_turns: `Paused after ${MAX_TURNS} steps. Say "continue" to carry on.`,
  error_max_budget_usd: `Paused: this turn reached its spending cap. Say "continue" to carry on, or raise the project budget.`,
};

/** Why a turn ended early, for its closing line; undefined for one that ran to its end. */
function resultNote(subtype: string, isError: boolean): string | undefined {
  if (subtype === "success") return isError ? "The run ended early." : undefined;
  return RESULT_NOTES[subtype] ?? `The run ended early (${subtype}).`;
}

/** A view's name in the shot list, from the file a tool was given; undefined for a file that is not a view. */
type ViewNamer = (file: unknown) => string | undefined;
function viewNamer(projectId: string): ViewNamer {
  const names = new Map(listViews(projectId).map((view) => [view.relPath, view.name]));
  return (file) => (typeof file === "string" ? names.get(file) : undefined);
}

/** The tool log's line for a call. A call about a view names it by its name in the shot list, whatever the agent passed. */
function toolSummary(name: string, input: Record<string, any>, nameOf: ViewNamer): string {
  switch (name) {
    case "blender_exec": return input.purpose || "Running a scene script";
    case "blender_preview": return input.label || (input.view === "top" ? "Top view preview" : "Preview");
    case "scene_info": return "Reading the scene";
    case "look_at": {
      const files: string[] = (input.images ?? []).map((i: any) => String(i.file ?? "").replace(/^inputs\/[0-9a-f]{8}-/, "").replace(/^\w+\//, ""));
      if (files.length > 1 && (input.images ?? []).every((i: any) => i.box)) return `Comparing ${files.length} details`;
      return files.length === 1 ? `Looking at ${nameOf(input.images[0]?.file) ?? files[0]}` : `Looking at ${files.length} images`;
    }
    case "set_brief": return input.views && !input.scene && !input.look ? "Mapping the views" : "Describing the building and the look";
    case "render_view": {
      const view = nameOf(input.source) ?? input.label;
      return `${input.fix ? "Correcting the render" : "Rendering"}${view ? `: ${view}` : ""}`;
    }
    case "set_shot_list": return "Naming and ordering the views";
    case "set_final_render": return "Choosing the final version";
    default: return name;
  }
}
