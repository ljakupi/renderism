// One question to the assistant's model outside its conversation: texts and pictures in, an answer in
// a fixed form out. For judgements that must not know the assistant's reasoning.
import { FailureWithReason } from "@renderism/core";
import type { EncodedImage } from "@renderism/images";
import { z } from "zod";
import { MODEL } from "./models.ts";
import { usageCost } from "./usage-cost.ts";

export type QuestionPart = { text: string } | { image: EncodedImage };

/**
 * The most one answer may be, its thinking included. An answer is expected to need a quarter of it;
 * one that is cut off here has been paid for and cannot be used.
 */
const MAX_ANSWER_TOKENS = 16_000;

/**
 * How long one answer may take: the longest one there can be (MAX_ANSWER_TOKENS) with a margin, and
 * less than the five minutes after which Node's own fetch gives up with an error that looks like a
 * lost connection.
 */
const ANSWER_LIMIT_MS = 285_000;

const tokens = z.number().int().nonnegative();
const answered = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  stop_reason: z.string().nullish(),
});
const billed = z.object({
  usage: z.object({ input_tokens: tokens, output_tokens: tokens, cache_read_input_tokens: tokens.nullish(), cache_creation_input_tokens: tokens.nullish() }),
});
const refused = z.object({ error: z.object({ message: z.string() }) });

const TRY_AGAIN = "The assistant's model sent back an answer that could not be used. Ask the assistant to try again.";

/** What a failed request means for the architect, from its HTTP status. */
function refusalReason(status: number): string {
  if (status === 401 || status === 403) return "The assistant's model did not accept the app's key. Check the key, restart the app and try again.";
  if (status === 429 || status >= 500) return "The assistant's model is busy or has a problem on its side. Wait a few minutes, then try again.";
  return "The assistant's model refused this request. Ask the assistant to try again.";
}

/** The service did not answer in time. The request was sent, so it may be billed. */
class NoAnswerInTime extends FailureWithReason {
  constructor(cause: unknown) {
    super("The model did not answer in time. Call again; if it keeps happening, tell the user.",
      "The assistant's model did not answer in time. Wait a few minutes, then ask the assistant to try again.", { cause });
  }
}

async function post(body: unknown): Promise<unknown> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    const missing = "ANTHROPIC_API_KEY is not set. Add it to .env.local and restart the app.";
    throw new FailureWithReason(missing, missing);
  }
  const service = (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, "");
  const limit = AbortSignal.timeout(ANSWER_LIMIT_MS);
  let response: Response;
  try {
    response = await fetch(`${service}/v1/messages`, {
      method: "POST", signal: limit, body: JSON.stringify(body),
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
    });
  } catch (error) {
    if (limit.aborted) throw new NoAnswerInTime(error);
    throw new FailureWithReason(`The model could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      "The assistant's model could not be reached. Check the internet connection, then try again.", { cause: error });
  }
  const answer: unknown = await response.json().catch((error: unknown) => {
    if (limit.aborted && response.ok) throw new NoAnswerInTime(error);
    return null; // Not JSON: told apart below, by what the caller needs from it.
  });
  if (!response.ok) {
    const said = refused.safeParse(answer);
    throw new FailureWithReason(`The model refused the request (${response.status})${said.success ? `: ${said.data.error.message}` : ""}`, refusalReason(response.status));
  }
  return answer;
}

/**
 * Ask the model and return its answer in the form of `schema`. `onBilled` is told what the call cost
 * as soon as it is answered (null when the answer does not say), before the answer is read: an
 * answer that cannot be used is paid for all the same.
 *
 * `signal` keeps a request from being sent. One that was sent may be billed, so it is not broken off:
 * it runs to its end, or to the time limit, and the caller can charge it and keep its answer.
 *
 * The service takes no limits on numbers or lengths in a schema, so the caller checks those.
 */
export async function askModel<T>(
  question: { system: string; parts: QuestionPart[]; schema: z.ZodType<T> },
  { signal, onBilled }: { signal: AbortSignal; onBilled: (usd: number | null) => void },
): Promise<T> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(question.schema);
  const request = {
    model: MODEL,
    max_tokens: MAX_ANSWER_TOKENS,
    system: question.system,
    messages: [{
      role: "user",
      content: question.parts.map((part) => ("text" in part
        ? { type: "text", text: part.text }
        : { type: "image", source: { type: "base64", media_type: part.image.mimeType, data: part.image.data } })),
    }],
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
  };
  signal.throwIfAborted();
  const body = await post(request).catch((error: unknown) => {
    if (error instanceof NoAnswerInTime) onBilled(null);
    throw error;
  });

  const usage = billed.safeParse(body);
  onBilled(usage.success ? usageCost([usage.data.usage]) : null);

  const answer = answered.safeParse(body);
  if (!answer.success) throw new FailureWithReason("The model's answer has no content that can be read.", TRY_AGAIN);
  const text = answer.data.content.flatMap((block) => (block.type === "text" && block.text ? [block.text] : [])).join("");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new FailureWithReason(`The model's answer is not complete (it ended with "${answer.data.stop_reason ?? "no reason"}").`, TRY_AGAIN);
  }
  const parsed = question.schema.safeParse(value);
  if (!parsed.success) throw new FailureWithReason(`The model's answer does not have the form that was asked for: ${z.prettifyError(parsed.error)}`, TRY_AGAIN);
  return parsed.data;
}
