import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  addArtifact, addCost, checkBudget, chosenRender, clearViewReview, ensureProjectDirs, FailureWithReason, getArtifactByPath, imageUsageCost, listArtifacts, listArtifactsOfKind, newId, now, reasonOf,
  registerJobHandler, requireProject, resolveInProject, runJob, showsBilledTokens, updateArtifactMeta, type Artifact, type FindingNote, type Job,
} from "@renderism/core";
import { renderEstimateUsd } from "@renderism/core/estimates";
import { z } from "zod";
import { checkCamera } from "./camera.ts";
import { chainLength } from "./correction-chain.ts";
import { framingChange, type CameraReport } from "./framing.ts";
import { boxSize, compareStructure, encodeImage, imageSize, writeWebCopy, type Box, type StructureReport } from "./images.ts";
import { DELIVERY_SIZE, ESTIMATED_PRICE_USD, IMAGE_MODEL, NoImageReturned, WORKING_SIZE, generateImage, upscaleImage, type Generated, type ImageSize, type Part } from "./nano-banana.ts";
import { buildRenderText, recordRequest } from "./prompt.ts";
import { checkRenderSource } from "./render-source.ts";
import { confirmedChanges, drawGuide } from "./requested-changes.ts";
import { checkSameLight, includesOtherPicture, sunOfView } from "./sun.ts";

const box = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export const renderViewPayload = z.object({
  source: z.string().min(1),
  viewNotes: z.string().max(4000).default(""),
  styleReferences: z.array(z.string()).max(4).default([]),
  samples: z.array(z.object({ from: z.string(), box, what: z.string().min(1).max(300) })).max(10).default([]),
  fix: z.object({ render: z.string(), problems: z.string().min(1).max(3000) }).optional(),
  label: z.string().max(120).default(""),
  /** The request the render is charged to: the id of the user's message that started the turn. None outside a turn. */
  turnId: z.string().min(1).optional(),
});
export const renderUpscalePayload = z.object({ render: z.string().min(1) });

export type RenderResult = {
  relPath: string; webPath: string; artifactId: string; width: number; height: number; seconds: number;
  attempt: number; structure: StructureReport; aspectChanged: boolean;
  /** Whether the camera moved in this render, and how. */
  camera: CameraReport;
  /** The attempt before this one, when its camera moved and this one was made in its place. */
  rejectedAttempt?: { relPath: string; camera: CameraReport };
  /** Why a render whose camera moved was not made once more: the budget, or the user's Stop. */
  retryNotMade?: "budget" | "stopped";
};
/** The delivery version of a render, recorded on the render it was made from. */
export type Hires = { relPath: string; size: string; width: number; height: number };
export type UpscaleResult = Hires & { seconds: number };

/** A reference crop smaller than this on either side is refused: it is a smudge of colour, not a reference. */
const MIN_CROP_PX = 100;

/** Images the agent may read: uploads, things the app generated, and the images that were in a SketchUp file. */
export const IMAGE_DIRS = /^(inputs|renders|previews|panoramas|materials)\//;
export const IMAGE_FILE = /\.(png|jpe?g|webp|avif|heic)$/i;

/** Absolute path of a project image, or an error the agent can act on. */
export function imagePath(projectId: string, relPath: string): string {
  if (!IMAGE_DIRS.test(relPath) || !IMAGE_FILE.test(relPath)) {
    throw new FailureWithReason(`${relPath} is not an image in inputs/, renders/, previews/, panoramas/ or materials/`,
      "A file this needed is not one of the project's images. Ask the assistant to try again.");
  }
  const full = resolveInProject(projectId, relPath);
  if (!existsSync(full)) {
    throw new FailureWithReason(`${relPath} does not exist in this project`,
      "An image this needed is no longer in the project. Add the view again in Model, then try again.");
  }
  return full;
}

/** What the architect is told when an image file of the project cannot be decoded. */
const UNREADABLE_IMAGE = "The image could not be read. Export the view again as JPEG or PNG, add it in Model and try again.";

/**
 * Reading an image of the project; a file that cannot be decoded fails with a reason the architect
 * can act on. Errors that already say what went wrong (a missing file, a box the assistant got wrong)
 * keep their own sentence.
 */
async function readable<T>(reading: Promise<T>): Promise<T> {
  try {
    return await reading;
  } catch (error) {
    if (reasonOf(error)) throw error;
    throw new FailureWithReason(error instanceof Error ? error.message : String(error), UNREADABLE_IMAGE, { cause: error });
  }
}

/** A job's payload, checked; a payload that does not fit was put together wrongly by its caller (the assistant). */
function parsePayload<T>(schema: z.ZodType<T>, payload: unknown): T {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return parsed.data;
  throw new FailureWithReason(parsed.error.message, "The assistant asked for this in a way the app could not use. Ask the assistant to try again.");
}

/** The browser-sized JPEG that is written next to every full-size render. */
export const webCopyPath = (relPath: string) => relPath.replace(/\.png$/, ".web.jpg");
/** The text of the request a render was made from, written next to it. */
export const requestFilePath = (relPath: string) => relPath.replace(/\.png$/, ".request.txt");

type ImageCall = { kind: "render" | "upscale"; size: ImageSize; estimateUsd: number; view?: string; turnId?: string };

/**
 * Record what a billed call to the image model cost, from its token counts; when they give no cost,
 * the estimate, marked as such. A billed call is never free: a cost of zero is no cost.
 */
function chargeImage(projectId: string, { kind, size, estimateUsd, view, turnId }: ImageCall, usage: unknown): void {
  const usd = imageUsageCost(IMAGE_MODEL, usage) || null;
  addCost(projectId, {
    provider: "gemini", kind, view, turnId, amountUsd: usd ?? estimateUsd, meta: { ...(usd === null ? { estimated: true } : {}), model: IMAGE_MODEL, size, usage },
  });
}

/**
 * Wait for an image and charge it as soon as the call returns: it is billed whatever happens to the
 * file afterwards. What the model's stand-in made was not paid for; an answer without a picture is
 * charged when its token counts show that it was billed.
 */
async function charged(projectId: string, call: ImageCall, answer: Promise<Generated>): Promise<Generated> {
  try {
    const generated = await answer;
    if (!generated.standIn) chargeImage(projectId, call, generated.usage);
    return generated;
  } catch (error) {
    if (error instanceof NoImageReturned && showsBilledTokens(error.usage)) chargeImage(projectId, call, error.usage);
    throw error;
  }
}

/** The image model call a render job makes: `generateImage`, or a stand-in where no paid call may be made. */
export type GenerateImage = typeof generateImage;

/**
 * Register the render job types. Safe to call more than once; the last call's options hold.
 * `generate` replaces the image model client (the benchmark's tests pass a stub).
 */
export function registerRenderJobs(options: { generate?: GenerateImage } = {}) {
  const generate = options.generate ?? generateImage;
  registerJobHandler("render.view", async (job: Job, ctx): Promise<RenderResult> => {
    const payload = parsePayload(renderViewPayload, job.payload);
    const projectId = job.projectId;
    const project = requireProject(projectId);
    // Checked here, where every render is made, so no caller can render a view the user left out.
    checkRenderSource(projectId, payload.source);
    const changes = confirmedChanges(projectId, payload.source);
    checkSameLight(projectId, payload);
    const corrections = chainLength(projectId, payload);
    // Read once: the second attempt and the record state this sun, also when its light is changed meanwhile.
    const sun = sunOfView(project, payload.source);
    ensureProjectDirs(projectId);
    const sourcePath = imagePath(projectId, payload.source);

    ctx.progress(0.05, "Preparing images");
    const request = {
      scene: project.briefScene, look: project.briefLook, viewNotes: payload.viewNotes,
      styleReferences: payload.styleReferences.length, samples: payload.samples.map((s) => s.what), changes, fixProblems: payload.fix?.problems,
      sun: sun?.inView, samplesInOtherLight: sun && includesOtherPicture(projectId, payload.samples.map(({ from }) => from)),
    };
    const text = buildRenderText(request);
    const view = await readable(encodeImage(sourcePath, { maxEdge: 1920, quality: 95 }));
    const parts: Part[] = [{ text: text.main }, { image: view }];
    if (text.guide) parts.push({ text: text.guide }, { image: await drawGuide(view, changes) });
    if (text.style) {
      parts.push({ text: text.style });
      for (const ref of payload.styleReferences) parts.push({ image: await readable(encodeImage(imagePath(projectId, ref), { maxEdge: 1280, quality: 88 })) });
    }
    if (text.samples) {
      parts.push({ text: text.samples });
      for (const sample of payload.samples) {
        const from = imagePath(projectId, sample.from);
        const crop = await readable(boxSize(from, sample.box as Box));
        if (Math.min(crop.width, crop.height) < MIN_CROP_PX) {
          throw new FailureWithReason(
            `The reference crop "${sample.what.slice(0, 60)}" is only ${crop.width}x${crop.height} px, too small to carry a material or an object. Choose a larger box (at least ${MIN_CROP_PX} px on each side; the render is ${(await readable(imageSize(from))).width} px wide).`,
            "One of the samples the assistant picked from another render was too small to use. Ask the assistant to try again.",
          );
        }
        parts.push({ image: await readable(encodeImage(from, { maxEdge: 1024, minEdge: 512, quality: 92, box: sample.box as Box })) });
      }
    }
    if (text.fix && payload.fix) {
      parts.push({ text: text.fix }, { image: await readable(encodeImage(imagePath(projectId, payload.fix.render), { maxEdge: 1568, quality: 90 })) });
    }

    const referenceImages = parts.filter((part) => "image" in part).length - 1; // all but the source view
    const call: ImageCall = { kind: "render", size: WORKING_SIZE, estimateUsd: renderEstimateUsd(referenceImages), view: payload.source, turnId: payload.turnId };
    /** Makes the render and stores it. An attempt whose camera moved is rejected when `rejectIfMoved` says another can be made. */
    const attempt = async (sent: typeof text, sentParts: Part[], rejectIfMoved: () => boolean): Promise<{ result: RenderResult; rejected: boolean }> => {
      const generated = await charged(projectId, call, generate(sentParts, { size: WORKING_SIZE, signal: ctx.signal }));

      ctx.progress(0.85, "Checking the result against the source");
      const relPath = `renders/${newId().slice(0, 8)}.png`;
      const full = resolveInProject(projectId, relPath);
      writeFileSync(full, generated.png);
      const webPath = webCopyPath(relPath);
      await writeWebCopy(full, resolveInProject(projectId, webPath));
      // The request as sent, kept beside the render (the brief may change afterwards); a file, so the artifact list stays light.
      const requestFile = requestFilePath(relPath);
      writeFileSync(resolveInProject(projectId, requestFile), recordRequest(sent, {
        source: payload.source, styleReferences: payload.styleReferences, crops: payload.samples, fixOf: payload.fix?.render,
      }));
      const [size, sourceSize, structure, camera] = await Promise.all([
        imageSize(full), imageSize(sourcePath), compareStructure(sourcePath, full), checkCamera(sourcePath, full),
      ]);
      const aspectChanged = Math.abs(size.width / size.height - sourceSize.width / sourceSize.height) / (sourceSize.width / sourceSize.height) > 0.03;
      const number = listArtifacts(projectId, 1000).filter((a) => a.kind === "render" && a.meta.source === payload.source).length + 1;
      const rejected = camera.moved && rejectIfMoved();

      const artifact = addArtifact({
        projectId, kind: "render", relPath, jobId: job.id, label: payload.label,
        meta: {
          source: payload.source, attempt: number, size: WORKING_SIZE, width: size.width, height: size.height, web: webPath,
          structure: structure.score, regions: structure.regions, aspectChanged, camera, viewNotes: payload.viewNotes,
          fixOf: payload.fix?.render, corrections, seconds: generated.seconds, final: false,
          requestFile, ...(changes.length ? { changes } : {}), ...(sun ? { sun: sun.recorded } : {}), ...(rejected ? { rejected } : {}),
        },
      });
      // The decision on the view was about an earlier render: the new one is to review. A rejected one takes no one's place.
      if (!rejected) clearViewReview(projectId, payload.source);
      return {
        result: { relPath, webPath, artifactId: artifact.id, ...size, seconds: generated.seconds, attempt: number, structure, aspectChanged, camera },
        rejected,
      };
    };

    ctx.progress(0.15, "Rendering (about 20 seconds)");
    // The retry is a paid call of its own: after Stop, or without the budget for it, the first attempt stands.
    let retryNotMade: RenderResult["retryNotMade"];
    const first = await attempt(text, parts, () => {
      retryNotMade = ctx.stop?.aborted ? "stopped" : checkBudget(projectId, call.estimateUsd).allowed ? undefined : "budget";
      return retryNotMade === undefined;
    });
    if (!first.rejected) return { ...first.result, ...(retryNotMade ? { retryNotMade } : {}) };

    ctx.signal.throwIfAborted();
    const { relPath, camera } = first.result;
    ctx.progress(0.5, "The framing changed, so rendering once more (about 20 seconds)");
    const retryText = buildRenderText({ ...request, cameraMoved: framingChange(camera) });
    const second = await attempt(retryText, [{ text: retryText.main }, ...parts.slice(1)], () => false);
    return { ...second.result, rejectedAttempt: { relPath, camera } };
  });

  registerJobHandler("render.upscale", async (job: Job, ctx): Promise<UpscaleResult> => {
    const payload = parsePayload(renderUpscalePayload, job.payload);
    const projectId = job.projectId;
    const artifact = getArtifactByPath(projectId, payload.render);
    if (!artifact || artifact.kind !== "render") {
      throw new FailureWithReason(`${payload.render} is not a render of this project`,
        "The picture to enlarge is not one of the project's renders. Choose a render in Render, then try again.");
    }
    const full = imagePath(projectId, payload.render);

    ctx.progress(0.1, `Making the ${DELIVERY_SIZE} version (about half a minute)`);
    const image = { data: readFileSync(full).toString("base64"), mimeType: "image/png", ...(await readable(imageSize(full))) };
    const view = typeof artifact.meta.source === "string" ? artifact.meta.source : undefined;
    const generated = await charged(
      projectId, { kind: "upscale", size: DELIVERY_SIZE, estimateUsd: ESTIMATED_PRICE_USD[DELIVERY_SIZE], view },
      upscaleImage(image, { size: DELIVERY_SIZE, signal: ctx.signal }),
    );

    const relPath = payload.render.replace(/\.png$/, `.${DELIVERY_SIZE.toLowerCase()}.png`);
    const out = resolveInProject(projectId, relPath);
    writeFileSync(out, generated.png);
    const size = await imageSize(out);
    const hires: Hires = { relPath, size: DELIVERY_SIZE, ...size };
    updateArtifactMeta(artifact.id, { hires });
    return { ...hires, seconds: generated.seconds };
  });
}

/**
 * Render one view. A source that may not be rendered, a project whose marks are not in a confirmed list, and a source,
 * a crop, a style reference or a correction that is a render made in another light, and a correction of a render that was corrected as often as it
 * may be, are refused before a job is recorded, so no failed render shows.
 * Once `stop` is aborted no further paid call is started; one in flight runs to its end, is charged and its picture kept.
 */
export async function renderView(projectId: string, payload: z.input<typeof renderViewPayload>, stop?: AbortSignal): Promise<RenderResult> {
  checkRenderSource(projectId, payload.source);
  confirmedChanges(projectId, payload.source);
  checkSameLight(projectId, payload);
  chainLength(projectId, payload);
  return (await runJob<RenderResult>({ projectId, type: "render.view", payload, stop })).result;
}

/**
 * The 4K version of a render for download. Made once, on the user's request, and kept:
 * asking again returns the stored file without a second charge.
 */
export function deliveryVersion(projectId: string, relPath: string): Promise<Hires & { created: boolean }> {
  // Two clicks on the same render share one job (and one charge).
  const key = `${projectId}/${relPath}`;
  const running = pending.get(key);
  if (running) return running;
  const made = makeDeliveryVersion(projectId, relPath).finally(() => pending.delete(key));
  pending.set(key, made);
  return made;
}
const pending: Map<string, Promise<Hires & { created: boolean }>> = ((globalThis as any).__renderismDelivery ??= new Map());

/** The 4K version recorded on a render, when its file is still on the disk; null when it has to be made. */
export function storedDeliveryVersion(projectId: string, render: Artifact): Hires | null {
  const hires = hiresMeta.safeParse(render.meta.hires);
  return hires.success && existsSync(resolveInProject(projectId, hires.data.relPath)) ? hires.data : null;
}
const hiresMeta = z.object({ relPath: z.string().min(1), size: z.string(), width: z.number(), height: z.number() });

async function makeDeliveryVersion(projectId: string, relPath: string): Promise<Hires & { created: boolean }> {
  const artifact = getArtifactByPath(projectId, relPath);
  if (!artifact || artifact.kind !== "render") throw new Error(`${relPath} is not a render of this project`);
  const existing = storedDeliveryVersion(projectId, artifact);
  if (existing) return { ...existing, created: false };
  const budget = checkBudget(projectId, ESTIMATED_PRICE_USD[DELIVERY_SIZE]);
  if (!budget.allowed) throw new Error(budget.reason);
  const { result } = await runJob<UpscaleResult>({ projectId, type: "render.upscale", payload: { render: relPath } });
  const { seconds: _seconds, ...hires } = result;
  return { ...hires, created: true };
}

/**
 * Mark one render as the chosen version of its view (and unmark the others of that view).
 * `caveats`, when given, records what still differs from the source, in words the user can read, and `notes`
 * what the assistant says on single findings of its check. Without them, what was recorded before stays.
 * `standsSince` is kept also when the render was the chosen one already: see standsForView in packages/agent.
 */
export function setFinalRender(projectId: string, relPath: string, caveats?: string, notes?: readonly FindingNote[]) {
  const chosen = getArtifactByPath(projectId, relPath);
  if (!chosen || chosen.kind !== "render") throw new Error(`${relPath} is not a render of this project`);
  const versions = listArtifactsOfKind(projectId, "render").filter((other) => other.meta.source === chosen.meta.source);
  const before = chosenRender(versions);
  for (const other of versions) {
    if (other.meta.final && other.id !== chosen.id) updateArtifactMeta(other.id, { final: false });
  }
  const updated = updateArtifactMeta(chosen.id, { final: true, standsSince: now(), ...(caveats === undefined ? {} : { caveats: caveats.trim() }), ...(notes === undefined ? {} : { notes }) });
  // The user's decision was about the version chosen before; another one is to review again.
  if (before?.id !== chosen.id && typeof chosen.meta.source === "string") clearViewReview(projectId, chosen.meta.source);
  return updated;
}
