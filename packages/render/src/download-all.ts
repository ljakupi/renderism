// "Download all" (issue #44): one zip of the chosen render of every included view, in shot-list
// order, at working size or in 4K, with a text file of each view's name and the agent's notes on
// its chosen render. 4K versions are made here only after the user said yes to their number and
// price, through deliveryVersion, which charges each once.
import { existsSync } from "node:fs";
import { checkBudget, listArtifactsOfKind, listViews, requireProject, resolveInProject, type Artifact, type View } from "@renderism/core";
import { fileWords } from "./file-names.ts";
import { deliveryVersion } from "./jobs.ts";
import { DELIVERY_SIZE, ESTIMATED_PRICE_USD } from "./nano-banana.ts";
import { zipStream, type ZipSource } from "./zip.ts";

/** A request for the zip that was refused before anything was made or charged; the message says why in plain words. */
export class DownloadRefused extends Error {}

export type DownloadAllPlan = { files: number; new4k: number; priceUsd: number };
export type DownloadAllOptions = { size: "working" | "4k"; views?: readonly string[]; confirmedNew4k?: number };

/** A view that goes in the zip: its chosen render, and that render's place among the view's versions. */
type Entry = { view: View; render: Artifact; version: number };

/** Whether a render's 4K version has been made and its file is still there, as deliveryVersion decides. */
function has4k(projectId: string, render: Artifact): boolean {
  const hires: unknown = render.meta.hires;
  if (typeof hires !== "object" || hires === null || !("relPath" in hires) || typeof hires.relPath !== "string") return false;
  return existsSync(resolveInProject(projectId, hires.relPath));
}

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
    versionsBySource.set(render.meta.source, [...(versionsBySource.get(render.meta.source) ?? []), render]);
  }
  return views.flatMap((view) => {
    if (!view.included || (wanted && !wanted.has(view.id))) return [];
    const versions = versionsBySource.get(view.relPath);
    const render = versions?.find((version) => version.meta.final) ?? versions?.[0];
    if (!versions || !render) return [];
    return [{ view, render, version: versions.length - versions.indexOf(render) }];
  });
}

/** What "Download all in 4K" would do, before anything is made or charged. */
export function downloadAllPlan(projectId: string, options: { views?: readonly string[] } = {}): DownloadAllPlan {
  const entries = entriesOf(projectId, options.views);
  const new4k = entries.filter((entry) => !has4k(projectId, entry.render)).length;
  return { files: entries.length, new4k, priceUsd: new4k * ESTIMATED_PRICE_USD[DELIVERY_SIZE] };
}

/**
 * The zip, as a stream. Everything that can refuse it is checked first, and the 4K versions it
 * needs are made, before the stream is returned: a refusal never leaves half a file.
 */
export async function downloadAll(projectId: string, options: DownloadAllOptions): Promise<AsyncIterable<Uint8Array>> {
  const entries = entriesOf(projectId, options.views);
  if (entries.length === 0) throw new DownloadRefused("None of the chosen views has a render to download. Make the renders in Render first.");

  const files: string[] = [];
  if (options.size === "working") {
    for (const { render } of entries) files.push(render.relPath);
  } else {
    const missing = entries.filter((entry) => !has4k(projectId, entry.render));
    const confirmed = options.confirmedNew4k;
    if (confirmed === undefined) throw new DownloadRefused("The 4K versions were not confirmed. Ask for the 4K download again and confirm the count and the price it states.");
    if (confirmed < missing.length) {
      throw new DownloadRefused(`${missing.length} new 4K ${missing.length === 1 ? "version is" : "versions are"} needed now, more than the ${confirmed} confirmed. Ask for the 4K download again to see the count and the price.`);
    }
    const budget = checkBudget(projectId, missing.length * ESTIMATED_PRICE_USD[DELIVERY_SIZE]);
    if (!budget.allowed) throw new DownloadRefused(budget.reason);
    // One after the other: a missing one is made and charged once, one already made is only looked up.
    for (const { render } of entries) files.push((await deliveryVersion(projectId, render.relPath)).relPath);
  }

  const width = Math.max(2, String(entries.length).length);
  const sources: ZipSource[] = entries.map((entry, i) => {
    const relPath = files[i];
    if (!relPath) throw new Error(`No file for ${entry.view.name}`);
    const path = resolveInProject(projectId, relPath);
    if (!existsSync(path)) throw new DownloadRefused(`The file of ${entry.view.name} is missing. Make a new version of it in Render, then try again.`);
    return { name: entryName(entry, i, width, relPath, options.size), path };
  });
  sources.push({ name: "notes.txt", data: Buffer.from(notesText(entries, sources.map((source) => source.name)), "utf8") });
  return zipStream(sources);
}

/** "03-street-side-v2.png": its place in the shot list first, so the files sort in that order. */
function entryName(entry: Entry, index: number, width: number, relPath: string, size: DownloadAllOptions["size"]): string {
  const extension = /\.[a-z0-9]+$/i.exec(relPath)?.[0].toLowerCase() ?? ".png";
  const place = String(index + 1).padStart(width, "0");
  return `${place}-${fileWords(entry.view.name)}-v${entry.version}${size === "4k" ? "-4k" : ""}${extension}`;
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
