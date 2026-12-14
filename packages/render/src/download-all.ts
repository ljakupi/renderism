// "Download all" (issue #44): one zip of the chosen render of every included view, in shot-list
// order, at working size or in 4K, with a text file of each view's name and the agent's notes on
// its chosen render. 4K versions are made here only after the user said yes to their number and
// price, through deliveryVersion, which charges each once.
import { existsSync } from "node:fs";
import { checkBudget, listArtifactsOfKind, listViews, requireProject, resolveInProject, type Artifact, type View } from "@renderism/core";
import { fileWords } from "./file-names.ts";
import { deliveryVersion, storedDeliveryVersion } from "./jobs.ts";
import { DELIVERY_SIZE, ESTIMATED_PRICE_USD } from "./nano-banana.ts";
import { zipStream, type ZipSource } from "./zip.ts";

/** A request for the zip that was refused before anything was made or charged; the message says why in plain words. */
export class DownloadRefused extends Error {}

/**
 * Making the 4K version of one view failed. Those made before it are kept (and were charged once);
 * `view` is the view's name, `cause` what the job reported, in the program's words.
 */
export class FourKFailed extends Error {
  readonly view: string;
  constructor(view: string, cause: unknown) {
    super(`The 4K version of "${view}" could not be made.`, { cause });
    this.view = view;
  }
}

export type DownloadAllPlan = { files: number; new4k: number; priceUsd: number };
/** "4k-made" is the zip of the 4K versions already made, for a download that may make nothing. */
export type DownloadAllOptions = { size: "working" | "4k" | "4k-made"; views?: readonly string[]; confirmedNew4k?: number };

/** A view that goes in the zip: its chosen render, and that render's place among the view's versions. */
type Entry = { view: View; render: Artifact; version: number };

/**
 * The views in the zip, in shot-list order: every included view with a render, narrowed to
 * `viewIds` when given. The chosen render is the version marked final, or else the newest.
 */
function entriesOf(projectId: string, viewIds?: readonly string[]): Entry[] {
  requireProject(projectId);
  const views = listViews(projectId);
  let wanted: Set<string> | null = null;
  if (viewIds) {
    const known = new Set(views.map((view) => view.id));
    const unknown = viewIds.filter((id) => !known.has(id));
    if (unknown.length) throw new DownloadRefused(`${unknown.length === 1 ? "One of the chosen views is" : `${unknown.length} of the chosen views are`} not in this project. Reload the page and choose again.`);
    wanted = new Set(viewIds);
  }
  // Newest first, as listArtifactsOfKind gives them.
  const versionsBySource = new Map<string, Artifact[]>();
  for (const render of listArtifactsOfKind(projectId, "render")) {
    if (typeof render.meta.source !== "string") continue;
    const versions = versionsBySource.get(render.meta.source);
    if (versions) versions.push(render);
    else versionsBySource.set(render.meta.source, [render]);
  }
  return views.flatMap((view) => {
    if (!view.included || (wanted && !wanted.has(view.id))) return [];
    const versions = versionsBySource.get(view.relPath);
    const render = versions?.find((version) => version.meta.final) ?? versions?.[0];
    if (!versions || !render) return [];
    return [{ view, render, version: versions.length - versions.indexOf(render) }];
  });
}

/** The chosen views, refused when there is none. */
function chosenEntries(projectId: string, viewIds?: readonly string[]): Entry[] {
  const entries = entriesOf(projectId, viewIds);
  if (entries.length === 0) throw new DownloadRefused("None of the chosen views has a render to download. Make the renders in Render first.");
  return entries;
}

const missing4k = (projectId: string, entries: readonly Entry[]) => entries.filter((entry) => !storedDeliveryVersion(projectId, entry.render));

/** What "Download all in 4K" would make and charge, before anything is made or charged. */
export function downloadAllPlan(projectId: string, options: { views?: readonly string[] } = {}): DownloadAllPlan {
  const entries = entriesOf(projectId, options.views);
  const new4k = missing4k(projectId, entries).length;
  return { files: entries.length, new4k, priceUsd: new4k * ESTIMATED_PRICE_USD[DELIVERY_SIZE] };
}

/**
 * Make the 4K versions the chosen views still lack, after the user said yes to `confirmedNew4k` of
 * them. Refused before anything is made when the yes is missing or smaller than what is needed
 * now, or the total is more than the budget has left. They are made one after the other, each
 * charged as it is made; when one fails, those made before it are kept and FourKFailed names it.
 */
export async function makeMissing4k(projectId: string, options: { views?: readonly string[]; confirmedNew4k?: number }): Promise<{ made: number }> {
  const missing = missing4k(projectId, chosenEntries(projectId, options.views));
  const confirmed = options.confirmedNew4k;
  if (confirmed === undefined) throw new DownloadRefused("The 4K versions were not confirmed. Ask for the 4K download again and confirm the count and the price it states.");
  if (confirmed < missing.length) {
    throw new DownloadRefused(`${missing.length} new 4K ${missing.length === 1 ? "version is" : "versions are"} needed now, more than the ${confirmed} confirmed. Ask for the 4K download again to see the count and the price.`);
  }
  const budget = checkBudget(projectId, missing.length * ESTIMATED_PRICE_USD[DELIVERY_SIZE]);
  if (!budget.allowed) throw new DownloadRefused(budget.reason);
  let made = 0;
  for (const { view, render } of missing) {
    try {
      if ((await deliveryVersion(projectId, render.relPath)).created) made += 1;
    } catch (error) {
      throw new FourKFailed(view.name, error);
    }
  }
  return { made };
}

/**
 * The zip, as a stream. Everything that can refuse it is checked first, before the stream is
 * returned: a refusal never leaves half a file.
 * - "working": the stored working-size renders; makes and charges nothing.
 * - "4k": makes the missing 4K versions first (makeMissing4k), then zips them.
 * - "4k-made": the 4K versions already made; makes and charges nothing, and is refused when a
 *   chosen view has none.
 */
export async function downloadAll(projectId: string, options: DownloadAllOptions): Promise<AsyncIterable<Uint8Array>> {
  if (options.size === "4k") await makeMissing4k(projectId, options);
  const entries = chosenEntries(projectId, options.views);

  let files: string[];
  if (options.size === "working") {
    files = entries.map(({ render }) => render.relPath);
  } else {
    const lacking = missing4k(projectId, entries);
    if (lacking.length) {
      const names = lacking.map(({ view }) => `"${view.name}"`).join(", ");
      throw new DownloadRefused(`The 4K ${lacking.length === 1 ? "version" : "versions"} of ${names} ${lacking.length === 1 ? "is" : "are"} not made yet. Use "Download 4K" in Deliver to make ${lacking.length === 1 ? "it" : "them"} first.`);
    }
    files = entries.map(({ render }) => storedDeliveryVersion(projectId, render)?.relPath ?? render.relPath);
  }

  const width = Math.max(2, String(entries.length).length);
  const fourK = options.size !== "working";
  const sources: ZipSource[] = entries.map((entry, i) => {
    const relPath = files[i] ?? entry.render.relPath;
    const path = resolveInProject(projectId, relPath);
    if (!existsSync(path)) throw new DownloadRefused(`The file of "${entry.view.name}" is missing. Make a new version of it in Render, then try again.`);
    return { name: entryName(entry, i, width, relPath, fourK), path };
  });
  sources.push({ name: "notes.txt", data: Buffer.from(notesText(entries, sources.map((source) => source.name)), "utf8") });
  return zipStream(sources);
}

/** "03-street-side-v2.png": its place in the shot list first, so the files sort in that order. */
function entryName(entry: Entry, index: number, width: number, relPath: string, fourK: boolean): string {
  const extension = /\.[a-z0-9]+$/i.exec(relPath)?.[0].toLowerCase() ?? ".png";
  const place = String(index + 1).padStart(width, "0");
  return `${place}-${fileWords(entry.view.name)}-v${entry.version}${fourK ? "-4k" : ""}${extension}`;
}

/** The notes file: each view by its name, with its file and the agent's notes on its chosen render. */
function notesText(entries: readonly Entry[], names: readonly string[]): string {
  const lines = ["Notes on each render: what still differs from the design, as the assistant noted it.", ""];
  entries.forEach((entry, i) => {
    const caveats = typeof entry.render.meta.caveats === "string" ? entry.render.meta.caveats.trim() : "";
    lines.push(`${i + 1}. ${entry.view.name} (version ${entry.version}, ${names[i] ?? ""})`, caveats ? caveats.replace(/^/gm, "   ") : "   No notes.", "");
  });
  return lines.join("\n");
}
