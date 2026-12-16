// A stand-in of @anthropic-ai/claude-agent-sdk whose turns are written out by the test, step by step,
// so that it can look at the app in the middle of a turn. No model is asked anything.
//
// Import this module before ../src/index.ts, as ./priced-sdk.ts (whole turns with a price). Like the
// SDK, it stops with an error once the turn is aborted. The app has handled a step when the next line
// of the script runs.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@anthropic-ai/claude-agent-sdk") return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

/** List prices of the assistant's model: $4 per million input tokens, $20 per million output tokens. */
const inputTokens = (usd: number) => Math.round((usd * 1e6) / 4);
const outputTokens = (usd: number) => Math.round((usd * 1e6) / 20);

type Hook = (input: unknown, id: string, options: { signal: AbortSignal }) => Promise<{ hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }>;
type Options = { resume?: string; abortController: AbortController; hooks?: { PreToolUse?: { hooks: Hook[] }[] }; mcpServers: Record<string, { tools: { name: string; handler: (input: unknown, extra: unknown) => Promise<Result> }[] }> };
type Result = { isError?: boolean; content?: { type: string; text?: string }[] };
const base = { parent_tool_use_id: null };
/** A reply begins: its input is counted. */
export const replyStarts = (id: string, inputUsd: number) =>
  ({ ...base, type: "stream_event", event: { type: "message_start", message: { id, usage: { input_tokens: inputTokens(inputUsd), output_tokens: 0 } } } });
/** The reply ends: its output is counted. */
export const replyEnds = (outputUsd: number) => ({ ...base, type: "stream_event", event: { type: "message_delta", usage: { output_tokens: outputTokens(outputUsd) } } });
/**
 * The turn's result. After one that is an error the SDK also throws, when its process exits (the script
 * does that itself: errorResult). A request that failed at the API ends with subtype "success" and is_error true.
 */
export const turnEnds = (sdkTotalUsd: number, subtype = "success", isError = subtype !== "success") =>
  ({ ...base, type: "result", subtype, total_cost_usd: sdkTotalUsd, num_turns: 1, duration_ms: 5, is_error: isError, result: "" });

/** What the SDK (0.3.341) throws after an error result. */
export const errorResult = (text: string) => new Error(`Claude Code returned an error result: ${text}`);

export type Turn = {
  /** What the app sent: <project_state>, then the user's message. */
  prompt: string;
  callTool: (name: string, input: unknown) => Promise<{ isError?: boolean }>;
  /** As callTool, but guarded as the SDK does it: not once the turn is aborted, and not when a PreToolUse hook refuses it. */
  guardedCall: (name: string, input: unknown) => Promise<{ ran: boolean; text: string }>;
};
export type Script = (turn: Turn) => AsyncGenerator<unknown>;
const scripts: Script[] = [];
export const scriptTurn = (script: Script) => void scripts.push(script);

let count = 0;
export async function* query({ prompt, options }: { prompt: string; options: Options }) {
  const script = scripts.shift();
  if (!script) throw new Error("the test scripted no turn for this call");
  yield { type: "system", subtype: "init", session_id: options.resume ?? `conversation-${process.pid}-${++count}` };
  const tools = Object.values(options.mcpServers).flatMap((server) => server.tools);
  const callTool: Turn["callTool"] = (name, input) => tools.find((candidate) => candidate.name === name)!.handler(input, {});
  const guardedCall: Turn["guardedCall"] = async (name, input) => {
    const { signal } = options.abortController;
    for (const hook of (options.hooks?.PreToolUse ?? []).flatMap((matcher) => matcher.hooks)) {
      const { hookSpecificOutput: said } = await hook({ hook_event_name: "PreToolUse", tool_name: `mcp__renderism__${name}`, tool_input: input, tool_use_id: "call", session_id: "s", transcript_path: "", cwd: "" }, "call", { signal });
      if (said?.permissionDecision === "deny") return { ran: false, text: said.permissionDecisionReason ?? "" };
    }
    if (signal.aborted) return { ran: false, text: "The turn was aborted." };
    const result = await (callTool(name, input) as Promise<Result>);
    return { ran: !result.isError, text: (result.content ?? []).map((part) => part.text ?? "").join("\n") };
  };
  for await (const message of script({ prompt, callTool, guardedCall })) {
    yield message;
    if (options.abortController.signal.aborted) throw new Error("The operation was aborted");
  }
}

export const tool = (name: string, description: string, inputSchema: unknown, handler: unknown) => ({ name, description, inputSchema, handler });
export const createSdkMcpServer = (options: { name: string; tools?: unknown[] }) => ({ type: "sdk", name: options.name, instance: {}, tools: options.tools ?? [] });
