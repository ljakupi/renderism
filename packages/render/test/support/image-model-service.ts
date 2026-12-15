// The image model's service, answered from this file, for the tests that read what a real render or
// a real 4K version charges. The app's own client runs, with a fake key and the stand-in
// (RENDERISM_STUB_IMAGE_MODEL) off; `fetch` is replaced, so nothing leaves this machine and nothing
// is paid. What the stand-in makes costs nothing (issue #67), so charges cannot be read from it.
import sharp from "sharp";

/** Long side of what the real model returns, measured (docs/STATUS.md). */
const LONG_SIDE: Record<string, number> = { "1K": 1426, "4K": 5704 };

type Sent = { input: { type: string; data?: string }[]; response_format: { image_size: string } };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * From this call on, every request of the app to the image model is answered with the first image
 * sent, at the size asked for; an image that cannot be read is refused, as the service refuses it.
 */
export function answerAsTheImageModel(): void {
  answerWithUsage({});
}

/**
 * The same, with the token counts the answer carries (null: it carries none). With `says`, the
 * answer is that text and holds no image.
 */
export function answerWithUsage(usage: Record<string, unknown> | null, says?: string): void {
  const counted = usage === null ? {} : { usage };
  for (const key of ["GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
  process.env.GEMINI_API_KEY = "fake-key-for-tests-only";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "generativelanguage.googleapis.com") throw new Error(`network access is not allowed in tests: ${url.hostname}`);
    const sent = JSON.parse(input instanceof Request ? await input.text() : String(init?.body)) as Sent;
    const image = sent.input.find((part) => part.type === "image");
    if (says !== undefined) {
      return json(200, { id: "interaction-1", status: "completed", ...counted, steps: [{ type: "model_output", content: [{ type: "text", text: says }] }] });
    }
    const long = LONG_SIDE[sent.response_format.image_size]!;
    try {
      const png = await sharp(Buffer.from(image!.data!, "base64")).resize({ width: long, height: long, fit: "inside" }).png({ compressionLevel: 1 }).toBuffer();
      return json(200, { id: "interaction-1", status: "completed", ...counted, steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png.toString("base64") }] }] });
    } catch {
      return json(400, { error: { code: 400, message: "Unable to process input image.", status: "INVALID_ARGUMENT" } });
    }
  }) as typeof fetch;
}
