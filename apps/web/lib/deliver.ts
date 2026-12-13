// The decisions behind Deliver that need no browser (test/deliver.test.ts): the names its
// downloads are saved under, and its rows.
import type { Artifact, InputFile } from "@renderism/core";
import type { RenderGroup } from "@/components/renders";

/** Long enough for any view name worth keeping whole; file systems allow 255 bytes. */
const MAX_NAME = 80;
/** The name of a file whose view has no usable characters in its name. */
const FALLBACK = "view";

/**
 * A view's name as the start of a file name: lower case, letters and digits of any script joined
 * by single hyphens, accents dropped, never empty. Characters a file system refuses are not
 * letters or digits, so none survive.
 */
function fileWords(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  let name = "";
  for (const word of words) {
    const next = name ? `${name}-${word}` : word;
    if (next.length > MAX_NAME) break;
    name = next;
  }
  return name || words[0]?.slice(0, MAX_NAME) || FALLBACK;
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

/** One row of Deliver: a view's chosen render, its version number and the name it is downloaded under. */
export type DeliveryRow = { group: RenderGroup; view: InputFile | undefined; version: number; name: string };

/** The rows of Deliver, one per view with a render, in the order the views were first rendered. */
export function deliveryRows(groups: readonly RenderGroup[], views: readonly InputFile[]): DeliveryRow[] {
  const versions = groups.map((group) => group.versions.indexOf(group.chosen) + 1);
  const names = downloadNames(groups.map((group, i) => ({ title: group.title, version: versions[i] ?? 1 })));
  return groups.map((group, i) => ({
    group,
    view: views.find((view) => view.relPath === group.source),
    version: versions[i] ?? 1,
    name: names[i] ?? `${FALLBACK}.jpg`,
  }));
}
