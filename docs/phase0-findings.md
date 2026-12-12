# Phase 0 findings

Status per spike, plus API facts checked against official docs on 2026-12-11. Update as spikes run.

## Environment

- Blender 5.3.1 installed via Homebrew (`/Applications/Blender.app`, CLI `blender`).
- Node 24 runs the TypeScript spikes directly (no build step); pnpm 12 via corepack.
- First Cycles render on this Mac compiles Metal kernels once (several minutes). Product implication: warm the kernels at install time, and keep one persistent Blender worker instead of spawning per render.

## API facts (from official docs)

### Nano Banana 3 (Gemini API)
- Model id: `gemini-nano-banana-3`. SDK: `@google/genai`, `ai.interactions.create(...)`.
- Input: `input: [{type:"text"}, {type:"image", mime_type, data(base64)} ...]`, up to **14 reference images**. Text and image parts can be interleaved, which is how each image gets a role.
- `response_format.aspect_ratio` accepts `1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9, 1:8, 8:1, 1:4, 4:1` (list from the API error; **`2:1` is rejected**). Leaving `aspect_ratio` out makes the output follow the input image's ratio.
- The key's project must have billing enabled; on the free tier this model has a quota of 0.
- Output: `response_format: {type:"image", mime_type, aspect_ratio, image_size}`; sizes `1K | 2K | 4K | 8K`; result in `interaction.output_image.data` (base64).
- Upscale: `generation_config.image_config.task = "upscale"`, image only (text → 400), no `aspect_ratio`, target `2K | 4K | 8K`; needs `apiVersion: "v1beta"`.
- Multi-turn edits: `previous_interaction_id` (useful for "refine this render" by chat).
- Pricing: only third-party figures so far (~$0.03 / $0.05 / $0.11 / $0.34 per image at 1K / 2K / 4K / 8K). Confirm on Google's pricing page or from billed usage after spike 1.

### Higgsfield
- Base `https://api.higgsfield.ai`; header `Authorization: Key <KEY_ID>:<KEY_SECRET>`.
- **Credentials are always a pair** (key ID + secret; docs: "Each credential consists of a key ID and a secret"). There is no key-only or bearer mode. The SDKs also accept the pair as one combined string `KEY_ID:KEY_SECRET` (`HF_KEY` / `HF_CREDENTIALS`), which is what "just the key" usually is. The app accepts either form in `HIGGSFIELD_API_KEY`.
- Image-to-video with end frame: `POST /kling-video/v3.0/std/image-to-video` (also `pro`, `turbo`, `4k` variants). Body: `image_url` (first frame, required), `last_image_url` (final frame), `prompt` (required, ≤ 2500 chars), `duration` 3–15 s (default 5), `sound` `on|off`, `cfg_scale`.
- Async: response has `request_id` + `status_url`; poll from 2 s up to 10 s; terminal states `completed | failed | nsfw | canceled`; result at `video.url`. Outputs kept ≥ 7 days, so download immediately.
- **Frames must be public HTTPS URLs.** For a local app this means uploading frames to Higgsfield storage first: `POST /files/generate-upload-url` with `{content_type}` returns `upload_url`, `public_url`, `content_type` and `upload_headers`; then `PUT` the bytes to `upload_url` with exactly those `upload_headers` (they include `x-amz-tagging: retention=temporary`). Do this by hand: `@higgsfield/client` 0.2.6 `uploadImage` ignores `upload_headers` and fails with S3 `SignatureDoesNotMatch` (403).
- No aspect-ratio field: output follows the first frame.
- Per-second price for Kling 3.0 not on the model page; third-party figure ~$0.11/s. Confirm in the Higgsfield console.

### Claude Agent SDK (TypeScript, `@anthropic-ai/claude-agent-sdk` 0.3.x)
- `query({prompt, options})`, `tool(name, description, zodShape, handler, extras)`, `createSdkMcpServer({name, tools})`; tools are addressed as `mcp__<server>__<tool>`.
- Options used: `model`, `effort`, `systemPrompt`, `mcpServers`, `allowedTools` (auto-approve, does not restrict), `disallowedTools` (removes tools), `settingSources: []`, `maxTurns`, `maxBudgetUsd`, `hooks`, `agents`, `resume`.
- Tool results are MCP `CallToolResult`; returning `{type:"image", data, mimeType}` is how Blender previews reach Claude (verified by spike 4).

## Spike results

| # | Spike | Status | Result |
|---|---|---|---|
| 0 | Blender headless: scene, base renders, passes, panoramas | **done, go** | Blender 5.3.1 builds the sample room from a script and writes two 1080p base renders, a multilayer EXR (depth, normal, material index), a 4096×2048 equirect panorama, six 1536 px cube faces and the `.blend`. See notes below. |
| 1 | Nano Banana 3 finishing + reference consistency + upscale | **done, go, with one change** | Geometry holds on a single base render (walls, windows, mullions, furniture outlines and sun patches line up with the Blender base in an overlay). ~22–33 s per 2K image (2720×1530), ~30 s for the 4K upscale (5440×3060). **A full-frame reference from another camera breaks fidelity**: the model copied the reference's framing. Material swatches instead of a full frame fix it. See notes below. |
| 2 | 360°: equirect vs cube faces | **done: equirect go, cube faces no-go** | Finishing the equirect image directly gives a coherent panorama: the wrap seam and the floor pole are clean, and the output keeps 2:1 (2880×1440 at `2K`). Six cube faces finished separately each look good but do not match at the edges (sofa shape, plank direction, rug weave differ from face to face). See notes below. |
| 3 | Higgsfield start/end-frame video | **done, go** | Auth, upload, submit, poll and download all work. Run twice: on Blender base frames and on the photoreal frames. 5 s clip in ~70 s, 1280×720, 24 fps, H.264, 1.5 MB. Camera push-in follows the start and end frames; walls, window mullions, sofa and table stay rigid in first / middle / last frames. See notes below. |
| 4 | Agent SDK → Blender → image back to Claude | **done, go** | `claude-opus-5-5` called the in-process `blender_preview` tool 7 times, saw each image (it reframed one view after judging that it cropped the sofa too tightly) and returned two camera proposals with eye / target / lens. 9 turns, $0.34. See notes below. |

### Spike 0 notes (Blender 5.3 on the M2)

- **Speed:** about 1 min per 1080p base render at 64 samples with denoising, about 4 min for the 4096×2048 panorama, 1.5–2 min per cube face. Whole script: ~16 min. Too slow for 16–20 views plus tour nodes if done naively; Phase 4 should use adaptive sampling / fewer samples (the image model finishes the picture anyway) and render in a persistent worker.
- **Multilayer EXR:** Blender 5.x needs `image_settings.media_type = "MULTI_LAYER_IMAGE"` before `file_format = "OPEN_EXR_MULTILAYER"`; switching back to PNG must also reset `color_depth` to 8, otherwise PNGs are written 16-bit (5× larger).
- **Glass:** Cycles glass blocks direct sunlight; window panes need `visible_shadow = False` (or a transparent-shadow material) or interiors render dark.
- **Errors:** Blender exits 0 when a script throws; always pass `--python-exit-code 1`.
- `Material.use_nodes` / `World.use_nodes` are deprecated (removal in Blender 6.0); the builder should not depend on them.

### Spike 3 notes (Higgsfield)

- **Output is 720p on the `std` endpoint** even with 1080p input frames. Final-quality clips need the `pro` or `4k` variant; check their price before choosing a default.
- **Cost not visible in the API response** (keys returned: `status`, `request_id`, `status_url`, `cancel_url`, `expires_at`, `video`). Read the real per-clip cost from the Higgsfield console usage page.
- Submit response also has `cancel_url` and `expires_after`; the app should expose cancel and download the file at once.
- Start and end frames from real geometry worked as intended: no morphing on the untextured base frames.
- **Photoreal frames (`video_living.mp4`):** walls, windows, mullions, floor, rug and table stay rigid through the push-in. What does change mid-clip is exactly what differed between the two input frames: the trees outside morph from one garden into another, and the proxy sofa's cushions reshape. The video model interpolates whatever the frames disagree on, so clip quality depends on frame-to-frame consistency (real exterior content and real furniture models, see spike 1 notes), not on the video model.
- Uploading two 7 MB PNG frames took a few minutes on this connection; send JPEG or 1080p frames (the `std` output is 720p anyway).

### Spike 4 notes (Agent SDK)

- Image tool results (`{type:"image", data, mimeType}`) reach the model; it judged composition from them.
- The SDK defers MCP tools behind `ToolSearch` by default, which cost one extra turn. For the product, load the project's tools up front (or keep the tool list short enough that deferral is off).
- Each preview spawns a fresh Blender process (~5–10 s). The persistent worker in Phase 1 removes that.
- Cost guide: about $0.05 per preview-and-judge step at `effort: "medium"`.
- Root scripts must call `corepack pnpm`, since `pnpm` is not on PATH on this machine.

### Spike 1 notes (Nano Banana 3 finishing)

- **Do not pass a full-frame render from another camera as a reference.** With the approved hero attached as "match its look", the second view came back as a near-copy of the hero (edge similarity to the hero 0.97, to its own base 0.62). Explicit roles ("image 1 is look reference only, image 2 is the base") gave a hybrid: foreground from the base, windows and walls from the reference.
- **What works: material swatches.** Crops of floor, fabric, rug, table top and outside view cut from the approved hero, each named in the prompt, plus the Scene Bible. The second view then follows its own base (edge similarity 0.72, same band as the hero's 0.77) with matching materials. This changes plan section 4.4: the approved hero feeds the batch as swatches, never as a whole image. `01b-reference-roles.ts` has both variants.
- **Automatic structure check is viable.** Edge-detect base and final, blur, SSIM: ~0.72–0.77 when the render follows its base, ~0.62 when it follows something else, on this scene. Good enough as the first gate of `render_qa`; thresholds need tuning per scene type.
- **The outside view is invented per render** when the base shows only a flat sky and ground: the two views have different trees. The Blender scene needs real exterior content (HDRI backdrop or site geometry) so the view through windows comes from geometry too.
- **Proxy furniture is redesigned** (the box sofa gained cushions and arms, differently in each view). Expected with proxies; real furniture models are what keeps shape fixed. To re-check in Phase 3 with real assets.
- **Cost:** the API returns token usage (1,680 image output tokens per 2K image, 1,120 input tokens per input image, plus 1.4–3.4k thinking tokens) but no price. Twelve images were generated in Phase 0; read the billed amount in the Google AI Studio / Cloud billing page to get the real per-image price.

### Spike 2 notes (panoramas)

- **Use the equirect path.** One image keeps one consistent set of materials and one outside view; the model respected the projection (curved lines stay curved, edges wrap).
- **Resolution:** `2K` gives 2880×1440, too low for a full-screen 360° view. The tour needs the 4K or 8K upscale step per node; that step is untested on equirect images.
- **Cube faces are out** as a finishing path. If tiles are needed for loading performance, cut them from the finished equirect.
- **Fallback stays** Cycles-only panoramas (no AI finish) for nodes that fail QA.

### Spike 5 notes (modelling-app screenshot straight to a render, with style references)

Run after Phase 1 on a real two-view project (SketchUp-style screenshots, 1477×729) with two style reference images of other buildings. Script: `spikes/05-snapshot-style.ts`.

- **Geometry holds without a Blender scene.** The screenshot as IMAGE 1 plus fidelity rules gave a photoreal 2852×1408 image with the building, openings, canopy, boundary wall, paving and parking bays in place. ~20–35 s per image; with no `aspect_ratio` the output follows the screenshot's ratio.
- **Style references of other buildings can be passed whole.** With an explicit "different buildings, look only" role the model took the light and mood and copied no architecture. This differs from Spike 1, where a second view of the *same* scene was copied; the swatch rule still applies there.
- **The failure mode is generalising from the scene text.** A second view rendered with a generic description ("café on the glazed ground floor") and a sample named "asphalt with bay line" came back with glazing along the whole ground floor and the foreground lawn turned into a car park. Fix: a per-view description of what is where (ground surfaces by area, solid versus glazed stretches, counts), and samples only for materials that the target view shows.
- **Edge similarity is view-dependent.** Good renders scored 0.70 on the mostly-building view and 0.52 on the aerial view with trees and a neighbour (after leaving blank background and planting out of the comparison); the wrong aerial render scored 0.43. Useful to rank attempts of one view and to point at regions, not as a fixed pass mark. A per-region colour-family check (green covered 69 % of this part in the source, 0 % in the render) caught the lawn error directly.

### Agent SDK cost reporting (found during the existing-design work)

- On a resumed session, the result message's `total_cost_usd` (and `modelUsage`) is the running total of the whole conversation, not the cost of the turn. Measured over three turns: 0.42, 0.66, 0.70 reported for a real spend of 0.42, 0.23, 0.04.
- The app therefore prices each turn from the `usage` of its own assistant messages (input $4, output $20, cache read $0.20, cache write $5 with the five-minute lifetime and $8 with the one-hour lifetime, per million tokens) and enforces the per-turn cap itself. `maxBudgetUsd` is no longer passed, since it would be measured against the running total.
- **Correction (same day):** that pricing still missed output tokens. With partial messages on, each assistant message the SDK yields carries the usage from the start of the reply (`output_tokens` of 1 or so); the real output count, thinking included, comes in the stream's `message_delta` event. A 20-step turn was recorded as $0.49 against a true $1.01. Usage is now merged per reply from `message_start`, `message_delta` and the assistant message, and on a new conversation the SDK total is used as a floor.

### Working size and upscale (measured 2026-12-12)

- `image_size: "1K"` with a 2:1 source gives 1426 × 704 in about 16 s; usage shows 1,120 image output tokens (1,680 at 2K).
- The upscale task takes a 1K image straight to `4K` (5704 × 2816, about 22 s, 3,780 image output tokens). Compared crop by crop, the 4K image has the same content with real added sharpness (brick courses, concrete formwork marks), no new objects.
- So the app renders at 1K while iterating and upscales once, on request.
- Reference crops of shared objects (a neighbour's wall, a tree, a car) cut from an accepted render of another view carry appearance across views without the framing copy that a whole second view causes (Spike 1).
