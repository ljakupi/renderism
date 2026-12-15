// The decisions behind Deliver that need no browser (test/deliver.test.ts): the names its
// downloads are saved under, and its rows.
import type { Artifact, Job, View } from "@renderism/core";
import { PRICE_4K_USD, PRICE_RENDER_USD } from "@renderism/core/estimates";
import { FALLBACK_FILE_WORDS, fileWords } from "@renderism/render/file-names";
import { failureReason, payloadText, UNREADABLE_IMAGE } from "./phases.ts";
import type { RenderGroup } from "@/components/renders";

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

/**
 * The price of `count` new 4K versions as the page states it, in dollars with two decimals ("$0.11"
 * for one): the same total the server's plan states. The ledger holds what each really cost.
 */
export const fourKPrice = (count: number): string => `$${(count * PRICE_4K_USD).toFixed(2)}`;

/**
 * About what `count` renders at working size cost, as the page states it, in dollars with two
 * decimals: the estimate without reference images. The ledger holds what each really cost.
 */
export const renderPrice = (count: number): string => `$${(count * PRICE_RENDER_USD).toFixed(2)}`;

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
  return rows.map((row, i) => ({ ...row, name: names[i] ?? `${FALLBACK_FILE_WORDS}-v${row.version}.jpg` }));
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

/** A 4K version is made from the render, not from the view, so an unreadable file means the render's. */
const UNREADABLE_RENDER = "The render's file could not be read. Make a new version of the view in Render, then try again.";

/** Why a 4K version could not be made, in plain words, from what the server or the job said. */
export function fourKFailureReason(message: string): string {
  const said = failureReason(message);
  return said === UNREADABLE_IMAGE ? UNREADABLE_RENDER : said;
}
