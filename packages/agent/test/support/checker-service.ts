// The model that checks a render against its source (issue #112), answered from this file: the
// Messages API of the Anthropic service (POST .../v1/messages, not streamed). `fetch` is replaced, so
// nothing leaves this machine and nothing is paid; any other address is refused.
//
// The answer comes the way the request asks for it: as a call of its tool when it offers one,
// otherwise as JSON text (structured output).

/** One difference as the checking model reports it. `pair` counts the pairs from 1, in the order they were sent. */
export type Reported = {
  pair: number; kind: string; source_shows: string; render_shows: string;
  confidence: "high" | "medium" | "low"; importance: "important" | "minor";
};
export type CheckRequest = { model: string; text: string; images: Buffer[] };
/** $4 per million input tokens and $20 per million output tokens: this usage costs $0.14. */
export const USAGE = { input_tokens: 30_000, output_tokens: 1_000 };
export const CHECK_USD = 0.14;

type Block = { type: string; text?: string; source?: { data?: string } };
type Body = { model: string; system?: string | Block[]; messages: { content: string | Block[] }[]; tools?: { name: string }[] };
const blocks = (content: string | Block[] | undefined): Block[] => (typeof content === "string" ? [{ type: "text", text: content }] : content ?? []);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * From this call on, every check is answered with these differences; or, given another `answer`, with
 * that in place of { findings }; or refused with the HTTP `status`. Returns the requests, as they come in.
 */
export function answerChecks(findings: Reported[], { answer = { findings }, usage = USAGE, status = 200 }: { answer?: unknown; usage?: typeof USAGE; status?: number } = {}): CheckRequest[] {
  process.env.ANTHROPIC_API_KEY = "fake-key-for-tests-only";
  const requests: CheckRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.pathname.endsWith("/v1/messages")) throw new Error(`network access is not allowed in tests: ${url}`);
    const body = JSON.parse(input instanceof Request ? await input.text() : String(init?.body)) as Body;
    const sent = [...blocks(body.system), ...body.messages.flatMap((message) => blocks(message.content))];
    requests.push({
      model: body.model,
      text: sent.flatMap((block) => (block.type === "text" ? [block.text ?? ""] : [])).join("\n"),
      images: sent.flatMap((block) => (block.type === "image" ? [Buffer.from(block.source?.data ?? "", "base64")] : [])),
    });
    if (status !== 200) return json(status, { type: "error", error: { type: "invalid_request_error", message: "the request was refused" } });
    const tool = body.tools?.[0];
    const content = tool ? [{ type: "tool_use", id: "toolu_1", name: tool.name, input: answer }] : [{ type: "text", text: JSON.stringify(answer) }];
    return json(200, { id: "msg_1", type: "message", role: "assistant", model: body.model, content, stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null, usage });
  }) as typeof fetch;
  return requests;
}
