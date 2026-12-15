// A stand-in of @anthropic-ai/claude-agent-sdk whose turns have a price: each scripted turn says how
// much its tokens cost and what running total the SDK reports at its end. No model is asked anything.
//
// Import this module before ../src/index.ts. From then on, for this process only, the SDK's name
// resolves to this file, so the agent package uses the query() below.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@anthropic-ai/claude-agent-sdk") return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

/** Output tokens cost $20 per million (PRICE in src/session.ts), so $1.00 is 50,000 of them. */
const outputTokens = (usd: number) => Math.round((usd * 1e6) / 20);

export type ScriptedTurn = {
  /** What the turn's own tokens cost. */
  usd: number;
  /** The running total of the conversation the SDK reports with the turn's result. */
  sdkTotalUsd?: number;
  /** How the result ends. */
  subtype?: "success" | "error_during_execution";
  /** Called instead of reporting a result: the user stops the turn here. */
  stop?: () => void;
  /** The conversation to resume is gone: the SDK throws before the turn starts. */
  conversationLost?: boolean;
};

const script: ScriptedTurn[] = [];
/** The conversation each call resumed (undefined: a new one), oldest first. */
export const resumed: (string | undefined)[] = [];
export const scriptTurn = (...turns: ScriptedTurn[]) => void script.push(...turns);

let count = 0;

export async function* query({ options }: { options: { resume?: string } }) {
  const turn = script.shift();
  if (!turn) throw new Error("the test scripted no turn for this call");
  resumed.push(options.resume);
  if (turn.conversationLost) throw new Error(`No conversation found with session ID: ${options.resume}`);

  const n = ++count;
  const session_id = options.resume ?? `conversation-${n}`;
  const from = { session_id, parent_tool_use_id: null };
  yield { type: "system", subtype: "init", session_id };
  if (turn.usd > 0) {
    const id = `reply-${n}`;
    yield { ...from, type: "stream_event", event: { type: "message_start", message: { id, usage: { input_tokens: 0, output_tokens: 0 } } } };
    yield { ...from, type: "assistant", message: { id, usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "text", text: "Done." }] } };
    yield { ...from, type: "stream_event", event: { type: "message_delta", usage: { output_tokens: outputTokens(turn.usd) } } };
  }
  // Real turns last seconds; without a pause two ledger rows could carry the same millisecond.
  await new Promise((resolve) => setTimeout(resolve, 5));
  if (turn.stop) {
    turn.stop();
    throw new Error("The operation was aborted");
  }
  const subtype = turn.subtype ?? "success";
  yield { ...from, type: "result", subtype, total_cost_usd: turn.sdkTotalUsd, num_turns: 1, duration_ms: 5, is_error: subtype !== "success", result: "" };
}

export const tool = (name: string, description: string, inputSchema: unknown, handler: unknown) => ({ name, description, inputSchema, handler });
export const createSdkMcpServer = (options: { name: string; tools?: unknown[] }) => ({ type: "sdk", name: options.name, instance: {}, tools: options.tools ?? [] });
