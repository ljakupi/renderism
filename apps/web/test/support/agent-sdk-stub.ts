// The stand-in of @anthropic-ai/claude-agent-sdk for unit tests (loaded by ./route-loader.ts).
// It exports what the agent package uses. query() records the prompt and the options it was
// given and answers with a session start and a successful result at no cost: no model is asked
// anything and nothing leaves this machine. A test may script what the next turn's model says
// (scriptNextTurn in ./route-loader.ts): those messages are yielded between the two.
type Call = { prompt: string; options: Record<string, unknown> };
type Stub = { calls: Call[]; scripts?: unknown[][] };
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

export function query({ prompt, options = {} }: { prompt: string | AsyncIterable<any>; options?: Record<string, unknown> }) {
  async function* run() {
    record.calls.push({ prompt: typeof prompt === "string" ? prompt : await firstMessageText(prompt), options });
    const sessionId = `stub-session-${record.calls.length}`;
    yield { type: "system", subtype: "init", session_id: sessionId };
    for (const message of record.scripts?.shift() ?? []) yield message;
    yield { type: "result", subtype: "success", session_id: sessionId, total_cost_usd: 0, num_turns: 1, duration_ms: 1, is_error: false, result: "" };
  }
  const generator = run();
  return Object.assign(generator, { interrupt: async () => {}, close: () => {} });
}

export function tool(name: string, description: string, inputSchema: unknown, handler: unknown, extras: Record<string, unknown> = {}) {
  return { name, description, inputSchema, handler, ...extras };
}

export function createSdkMcpServer(options: { name: string }) {
  return { type: "sdk", name: options.name, instance: {} };
}
