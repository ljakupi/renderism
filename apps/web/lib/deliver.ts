// The decisions behind Deliver that need no browser (test/deliver.test.ts): the names its
// downloads are saved under, and its rows.
import type { Artifact, Job, View } from "@renderism/core";
import { payloadText } from "./phases.ts";
import type { RenderGroup } from "@/components/renders";

/**
 * The most bytes (UTF-8) of a view's name kept in a file name. File systems allow 255 bytes; this
 * leaves room for a number and the version: 200 Latin letters, or 66 Japanese characters.
 */
const MAX_NAME_BYTES = 200;
/** The name of a file whose view has no usable characters in its name. */
const FALLBACK = "view";

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** As much of `word` as fits in `limit` bytes, cut between characters, never inside one. */
function cut(word: string, limit: number): string {
  let kept = "";
  for (const character of word) {
    if (bytes(kept + character) > limit) break;
    kept += character;
  }
  return kept;
}

/**
 * A view's name as the start of a file name: lower case, letters (with their marks) and digits of
 * any script joined by single hyphens, never empty. Accents are dropped from Latin letters only
 * ("Süd" gives "sud"); the marks of other scripts are part of their letters and stay. Characters a
 * file system refuses are not letters or digits, so none survive.
 */
function fileWords(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  let name = "";
  for (const word of words) {
    const next = name ? `${name}-${word}` : word;
    if (bytes(next) > MAX_NAME_BYTES) break;
    name = next;
  }
  return name || cut(words[0] ?? "", MAX_NAME_BYTES) || FALLBACK;
}

/**
 * The file name each row's working-size download is saved under, in the order of the rows:
 * "Street side", version 3, gives "street-side-v3.jpg". A name shared by several rows keeps its
 * plain form for the first and gets a number for the others ("street-side-2-v3.jpg"), skipping any
 * name another row has of its own, so no two rows are saved under one name.
 */
export function downloadNames(rows: readonly { title: string; version: number }[]): string[] {
  const plain = rows.map(({ title, version }) => {
    const words = fileWords(title);
    return { words, version, name: `${words}-v${version}` };
  });
  const taken = new Set(plain.map((row) => row.name));
  const given = new Set<string>();
  return plain.map(({ words, version, name }) => {
    let unique = name;
    let n = 1;
    if (given.has(unique)) {
      do unique = `${words}-${++n}-v${version}`;
      while (taken.has(unique));
    }
    given.add(unique);
    taken.add(unique);
    return `${unique}.jpg`;
  });
}

/** The name a row's 4K file is saved under: its working-size name with "-4k", and the 4K file's own extension. */
export function fourKName(name: string, fourKPath: string): string {
  const extension = /\.[a-z0-9]+$/i.exec(fourKPath)?.[0].toLowerCase() ?? ".png";
  return `${name.replace(/\.jpg$/, "")}-4k${extension}`;
}

/** A render's 4K file, once it has been made. */
export type FourK = { relPath: string; width: number; height: number };

const positive = (value: unknown): value is number => typeof value === "number" && value > 0;

/** The 4K file recorded on a render, or null when none has been made. */
export function fourKOf(render: Artifact): FourK | null {
  const hires = render.meta.hires;
  if (typeof hires !== "object" || hires === null) return null;
  const { relPath, width, height } = hires as Record<string, unknown>;
  return typeof relPath === "string" && positive(width) && positive(height) ? { relPath, width, height } : null;
}

/**
 * One row of Deliver: a view's chosen render, the name the row shows, its version number and the
 * name it is downloaded under. `view` is the view in the shot list; undefined when it is gone.
 */
export type DeliveryRow = { group: RenderGroup; view: View | undefined; title: string; version: number; name: string };

/**
 * The rows of Deliver, one per view with a render, in the order of the shot list, each named and
 * downloaded under the view's name in the list. Renders whose view is gone come last and keep the
 * render's own name.
 */
export function deliveryRows(groups: readonly RenderGroup[], views: readonly View[]): DeliveryRow[] {
  const bySource = new Map(groups.map((group) => [group.source, group]));
  const listed = views.flatMap((view) => {
    const group = bySource.get(view.relPath);
    return group ? [{ group, view, title: view.name }] : [];
  });
  const orphans = groups.filter((group) => !views.some((view) => view.relPath === group.source)).map((group) => ({ group, view: undefined, title: group.title }));
  const rows = [...listed, ...orphans].map((row) => ({ ...row, version: row.group.versions.indexOf(row.group.chosen) + 1 }));
  const names = downloadNames(rows);
  return rows.map((row, i) => ({ ...row, name: names[i] ?? `${FALLBACK}-v${row.version}.jpg` }));
}

/** The renders whose 4K file is being made or waits its turn, by path: from the project's jobs. */
export function fourKInProgress(jobs: readonly Job[]): string[] {
  return jobs
    .filter((job) => job.type === "render.upscale" && (job.status === "running" || job.status === "queued"))
    .map((job) => payloadText(job, "render"))
    .filter(Boolean)
    .sort();
}

/** Deliver's two parts: the approved views first, then the rest under "Not approved yet"; each keeps the rows' order. */
export function deliverySections(rows: readonly DeliveryRow[]): { approved: DeliveryRow[]; notApproved: DeliveryRow[] } {
  const approved = rows.filter((row) => row.view?.review === "approved");
  return { approved, notApproved: rows.filter((row) => row.view?.review !== "approved") };
}
