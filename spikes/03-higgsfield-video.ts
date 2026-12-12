// Spike 3: Higgsfield image-to-video (Kling 3.0 standard) with start and end frames.
// Needs spike 1 output (final_living_2k.png, final_living_end_2k.png).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { need, out, timed } from "./lib.ts";

// Higgsfield credentials are a pair. Accept either the combined "KEY_ID:KEY_SECRET" value
// in HIGGSFIELD_API_KEY, or the two halves in HIGGSFIELD_API_KEY + HIGGSFIELD_API_SECRET.
const rawKey = need("HIGGSFIELD_API_KEY");
const split = rawKey.indexOf(":");
const keyId = split > 0 ? rawKey.slice(0, split) : rawKey;
const secret = split > 0 ? rawKey.slice(split + 1) : need("HIGGSFIELD_API_SECRET");
const auth = { Authorization: `Key ${keyId}:${secret}`, "Content-Type": "application/json" };

// Input frames must be public HTTPS URLs, so upload them to Higgsfield storage first.
// Done by hand: @higgsfield/client 0.2.6 ignores the `upload_headers` the API returns
// (x-amz-tagging), so its presigned PUT fails with SignatureDoesNotMatch.
async function uploadPng(file: string): Promise<string> {
  const res = await fetch("https://api.higgsfield.ai/files/generate-upload-url", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ content_type: "image/png" }),
  });
  if (!res.ok) throw new Error(`upload-url failed ${res.status}: ${await res.text()}`);
  const slot = (await res.json()) as {
    upload_url: string;
    public_url: string;
    content_type: string;
    upload_headers?: Record<string, string>;
  };
  const put = await fetch(slot.upload_url, {
    method: "PUT",
    headers: slot.upload_headers ?? { "Content-Type": slot.content_type },
    body: readFileSync(out(file)),
  });
  if (!put.ok) throw new Error(`upload failed ${put.status}: ${(await put.text()).slice(0, 300)}`);
  return slot.public_url;
}
// Prefer the photoreal frames from spike 1; fall back to the Blender base renders.
const finals = existsSync(out("final_living_2k.png")) && existsSync(out("final_living_end_2k.png"));
const [startFile, endFile] = finals
  ? ["final_living_2k.png", "final_living_end_2k.png"]
  : ["base_living.png", "base_living_end.png"];
const videoFile = finals ? "video_living.mp4" : "video_living_base.mp4";
const startUrl = await uploadPng(startFile);
const endUrl = await uploadPng(endFile);
console.log(`uploaded frames (${startFile}, ${endFile})`);

const submit = await fetch("https://api.higgsfield.ai/kling-video/v3.0/std/image-to-video", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({
    image_url: startUrl,
    last_image_url: endUrl,
    prompt:
      "Slow, steady cinematic camera push-in through a sunlit modern living room. Static architecture and furniture, nothing moves or changes except the camera. Photorealistic interior film.",
    duration: 5,
    sound: "off",
  }),
});
if (!submit.ok) throw new Error(`submit failed ${submit.status}: ${await submit.text()}`);
const job = (await submit.json()) as { request_id: string; status_url: string };
console.log("request", job.request_id, "| submit response keys:", Object.keys(job).join(","));

const result = await timed("video generation", async () => {
  let delay = 2000;
  for (;;) {
    await new Promise((r) => setTimeout(r, delay + Math.random() * 500));
    delay = Math.min(delay * 1.5, 10000);
    const res = await fetch(job.status_url, { headers: auth });
    if (!res.ok) continue;
    const body = (await res.json()) as { status: string; video?: { url: string } };
    if (["completed", "failed", "nsfw", "canceled"].includes(body.status)) return body;
    process.stdout.write(`${body.status} `);
  }
});
console.log("\nstatus:", result.status, "| result keys:", Object.keys(result).join(","));
if (result.status !== "completed" || !result.video) process.exit(1);
writeFileSync(out(videoFile), Buffer.from(await (await fetch(result.video.url)).arrayBuffer()));
console.log(`wrote spikes/out/${videoFile}`);
