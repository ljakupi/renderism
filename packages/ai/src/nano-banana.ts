import { GoogleGenAI } from "@google/genai";
import { FailureWithReason, IMAGE_MODEL, stubSwitchedOn } from "@renderism/core";
import { PRICE_4K_USD, PRICE_RENDER_USD } from "@renderism/core/estimates";
import { stubImage } from "./image-model-stub.ts";
import type { EncodedImage } from "@renderism/images";

export { IMAGE_MODEL };
export const IMAGE_SIZES = ["1K", "2K", "4K"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];
/**
 * Every render the agent makes is this size (about 1400 px on the long side, between 720p
 * and 1080p): iterating is where most images are generated, and a small image costs the
 * least. A larger version is only made when the user asks for the download.
 */
export const WORKING_SIZE: ImageSize = "1K";
/** The size of the delivery version, made from a working render on request. */
export const DELIVERY_SIZE: ImageSize = "4K";

/**
 * Estimated USD per generated image, for what is said and checked before a call. The ledger holds
 * the cost worked out from the token counts of the answer (imageUsageCost in @renderism/core); only
 * without them does it hold an estimate, marked `estimated`. A render with references is estimated
 * by renderEstimateUsd.
 */
export const ESTIMATED_PRICE_USD: Record<ImageSize, number> = { "1K": PRICE_RENDER_USD, "2K": 0.05, "4K": PRICE_4K_USD };

export type Part = { text: string } | { image: EncodedImage };
/** `standIn` marks an image the stand-in made: nothing was paid for it, so nothing is charged. */
export type Generated = { png: Buffer; seconds: number; usage: unknown; standIn?: true };

/** The image model answered without a picture. The call may be billed all the same: `usage` holds its token counts. */
export class NoImageReturned extends FailureWithReason {
  readonly usage: unknown;
  constructor(said: string, usage: unknown) {
    super(
      `The image model returned no image.${said ? ` It said: ${said}` : ""}`,
      "The image model sent back no picture this time. Try again; if it keeps happening, ask the assistant to change what it asks for.",
    );
    this.name = "NoImageReturned";
    this.usage = usage;
  }
}

const MISSING_KEY = "GEMINI_API_KEY is not set. Add it to .env.local and restart the app.";

let client: GoogleGenAI | undefined;
function ai() {
  // The owner decided (2026-12-13) that this message may be shown to the architect as it is.
  if (!process.env.GEMINI_API_KEY) throw new FailureWithReason(MISSING_KEY, MISSING_KEY);
  return (client ??= new GoogleGenAI({ httpOptions: { apiVersion: "v1beta" } }));
}

/** What a failed request to the image model means for the architect, from the HTTP status the client reports (none: no answer came). */
export function imageModelReason(error: unknown): string {
  const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : undefined;
  if (status === undefined) return "The image model could not be reached. Check the internet connection, then try again.";
  if (status === 401 || status === 403) return "The image model did not accept the app's key. Check the key, restart the app and try again.";
  if (status === 429) return "The image model is busy or its usage limit was reached. Wait a few minutes, then try again.";
  if (status >= 500) return "The image model had a problem on its side. Try again in a few minutes.";
  return "The image model refused this request. Try again, or ask the assistant to change what it asks for.";
}

/**
 * The token counts of an answer as the service returned them. The client library adds
 * `initial_input_tokens`, for conversations of several requests; for one request it repeats the input.
 */
function returnedUsage(usage: unknown): unknown {
  if (typeof usage !== "object" || usage === null) return null;
  return Object.fromEntries(Object.entries(usage).filter(([name]) => name !== "initial_input_tokens"));
}

async function create(body: Record<string, unknown>, signal?: AbortSignal): Promise<Generated> {
  const started = Date.now();
  const model = ai();
  let interaction: any;
  try {
    // The Interactions API is newer than the SDK's types.
    interaction = await (model as any).interactions.create(body, signal ? { signal } : undefined);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new FailureWithReason(error instanceof Error ? error.message : String(error), imageModelReason(error), { cause: error });
  }
  const data = interaction?.output_image?.data;
  const usage = returnedUsage(interaction?.usage);
  if (!data) {
    const said = (interaction?.outputs ?? []).map((o: any) => o?.text).filter(Boolean).join(" ").slice(0, 300);
    throw new NoImageReturned(said, usage);
  }
  return { png: Buffer.from(data, "base64"), seconds: Math.round((Date.now() - started) / 100) / 10, usage };
}

/** Text and images in, one image out. With no aspect ratio given, the output follows the first input image. */
export async function generateImage(parts: Part[], opts: { size?: ImageSize; signal?: AbortSignal } = {}): Promise<Generated> {
  if (stubSwitchedOn("RENDERISM_STUB_IMAGE_MODEL")) {
    const first = parts.find((part) => "image" in part);
    if (!first) throw new Error("The image model stand-in copies the first image of a request, and this request has none.");
    return stubImage(first.image, { size: opts.size ?? WORKING_SIZE, task: "render", signal: opts.signal });
  }
  const input = parts.map((part) =>
    "text" in part ? { type: "text", text: part.text } : { type: "image", mime_type: part.image.mimeType, data: part.image.data },
  );
  return create({ model: IMAGE_MODEL, input, response_format: { type: "image", mime_type: "image/png", image_size: opts.size ?? WORKING_SIZE } }, opts.signal);
}

/** Enlarge an image without changing its content. */
export async function upscaleImage(image: EncodedImage, opts: { size: ImageSize; signal?: AbortSignal }): Promise<Generated> {
  if (stubSwitchedOn("RENDERISM_STUB_IMAGE_MODEL")) return stubImage(image, { size: opts.size, task: "upscale", signal: opts.signal });
  return create({
    model: IMAGE_MODEL,
    input: [{ type: "image", mime_type: image.mimeType, data: image.data }],
    generation_config: { image_config: { task: "upscale" } },
    response_format: { type: "image", mime_type: "image/png", image_size: opts.size },
  }, opts.signal);
}
