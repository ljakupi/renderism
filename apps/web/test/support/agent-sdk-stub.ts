// The stand-in of @anthropic-ai/claude-agent-sdk for unit tests (loaded by ./route-loader.ts).
// It exports what the agent package uses. query() records the prompt and the options it was
// given and answers with a session start and a successful result at no cost: no model is asked
// anything and nothing leaves this machine. A test may script what the next turn's model says
// (scriptNextTurn in ./route-loader.ts): those messages are yielded between the two.
//
// With `runTools`, the stand-in also does what the SDK does with the tool calls in those messages:
// each call is checked as the SDK checks it (allowedTools, disallowedTools, the PreToolUse hooks,
// canUseTool), then the project's own tool (from the in-process MCP server in options.mcpServers)
// runs, and its result comes back as a tool_result, or the refusal as an error result.
type Call = { prompt: string; options: Record<string, unknown> };
type Script = { messages: unknown[]; runTools?: boolean; beforeTools?: () => void | Promise<void> };
type Stub = { calls: Call[]; scripts?: (unknown[] | Script)[] };
const record: Stub = ((globalThis as { __agentSdkStub?: Stub }).__agentSdkStub ??= { calls: [] });

/** The text of the first user message of a streamed prompt. */
async function firstMessageText(prompt: AsyncIterable<any>): Promise<string> {
  for await (const message of prompt) {
    const content = message?.message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map((part: any) => (part?.type === "text" ? part.text : "")).join("\n");
    return "";
  }
  return "";
}

type ToolUse = { id: string; name: string; input: Record<string, unknown> };
const toolUses = (message: any): ToolUse[] =>
  message?.type === "assistant" && Array.isArray(message.message?.content)
    ? message.message.content.filter((block: any) => block?.type === "tool_use" || block?.type === "mcp_tool_use")
    : [];

const refused = (use: ToolUse, reason: string) => ({ type: "tool_result", tool_use_id: use.id, content: [{ type: "text", text: reason }], is_error: true });

/** One tool call, as the SDK runs it: checked first, then the tool's handler. */
async function runTool(use: ToolUse, options: Record<string, any>, sessionId: string, signal: AbortSignal) {
  if (Array.isArray(options.allowedTools) && !options.allowedTools.includes(use.name)) return refused(use, `${use.name} is not an allowed tool.`);
  if (Array.isArray(options.disallowedTools) && options.disallowedTools.includes(use.name)) return refused(use, `${use.name} is not allowed.`);
  let input = use.input;
  for (const matcher of options.hooks?.PreToolUse ?? []) {
    if (matcher.matcher && !new RegExp(matcher.matcher).test(use.name)) continue;
    for (const hook of matcher.hooks ?? []) {
      const out = await hook({ hook_event_name: "PreToolUse", tool_name: use.name, tool_input: input, tool_use_id: use.id, session_id: sessionId, transcript_path: "", cwd: "" }, use.id, { signal });
      const specific = out?.hookSpecificOutput;
      if (specific?.permissionDecision === "deny") return refused(use, specific.permissionDecisionReason ?? "Refused.");
      if (out?.decision === "block") return refused(use, out.reason ?? "Refused.");
      if (specific?.updatedInput) input = specific.updatedInput;
    }
  }
  if (typeof options.canUseTool === "function") {
    const permission = await options.canUseTool(use.name, input, { signal, toolUseID: use.id, suggestions: [] });
    if (permission?.behavior === "deny") return refused(use, permission.message ?? "Refused.");
    if (permission?.updatedInput) input = permission.updatedInput;
  }
  const [, serverName = "", toolName = ""] = /^mcp__(.+?)__(.+)$/.exec(use.name) ?? [];
  const tool = (options.mcpServers?.[serverName]?.tools ?? []).find((candidate: any) => candidate.name === toolName);
  if (!tool) return refused(use, `No such tool available: ${use.name}`);
  const result = await tool.handler(input, {});
  return { type: "tool_result", tool_use_id: use.id, content: result?.content ?? [], is_error: Boolean(result?.isError) };
}

export function query({ prompt, options = {} }: { prompt: string | AsyncIterable<any>; options?: Record<string, any> }) {
  const abort: AbortController = options.abortController ?? new AbortController();
  async function* run() {
    record.calls.push({ prompt: typeof prompt === "string" ? prompt : await firstMessageText(prompt), options });
    const sessionId = `stub-session-${record.calls.length}`;
    yield { type: "system", subtype: "init", session_id: sessionId };
    const next = record.scripts?.shift() ?? [];
    const script: Script = Array.isArray(next) ? { messages: next } : next;
    if (script.runTools) await script.beforeTools?.();
    for (const message of script.messages) {
      yield message;
      const uses = script.runTools ? toolUses(message) : [];
      if (!uses.length) continue;
      const results = [];
      for (const use of uses) results.push(await runTool(use, options, sessionId, abort.signal));
      yield { type: "user", parent_tool_use_id: null, session_id: sessionId, message: { role: "user", content: results } };
    }
    yield { type: "result", subtype: "success", session_id: sessionId, total_cost_usd: 0, num_turns: 1, duration_ms: 1, is_error: false, result: "" };
  }
  const generator = run();
  return Object.assign(generator, { interrupt: async () => {}, close: () => {} });
}

export function tool(name: string, description: string, inputSchema: unknown, handler: unknown, extras: Record<string, unknown> = {}) {
  return { name, description, inputSchema, handler, ...extras };
}

export function createSdkMcpServer(options: { name: string; tools?: unknown[] }) {
  return { type: "sdk", name: options.name, instance: {}, tools: options.tools ?? [] };
}
