import type { Artifact } from "@renderism/core";

/** Call the app's own API. Throws an Error carrying the server's message. */
export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const response = await fetch(path, {
    ...rest,
    ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { "Content-Type": "application/json", ...rest.headers } }),
  });
  const body = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return {}; // no body, or not JSON
    throw error; // the answer did not arrive whole: the caller aborted, or the connection broke
  });
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body as T;
}

const encodePath = (relPath: string) => relPath.split("/").map(encodeURIComponent).join("/");

export const fileUrl = (projectId: string, relPath: string) => `/api/projects/${projectId}/files/${encodePath(relPath)}`;

/** One render as a download, saved under its view's name and version; in 4K once its 4K file is made. */
export const downloadUrl = (projectId: string, relPath: string, size: "working" | "4k" = "working") =>
  `/api/projects/${projectId}/renders?render=${encodeURIComponent(relPath)}${size === "4k" ? "&size=4k" : ""}`;

/** A small JPEG of a view, a render or a texture, in one of the sizes of THUMBNAIL_SIZES (packages/render). */
export type ThumbnailSize = "panel" | "tile" | "tile-large" | "reference" | "reference-large" | "swatch";
export const thumbUrl = (projectId: string, size: ThumbnailSize, relPath: string) => `/api/projects/${projectId}/thumbs/${size}/${encodePath(relPath)}`;

/** Have the browser save a file of the app, as a click on a download link would, under `name` when given. */
export function saveFile(href: string, name = "") {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

/** Full-size renders are large PNGs; each has a browser-sized JPEG next to it. */
export const displayPath = (relPath: string) => (/^renders\/[\w.\-]+\.png$/.test(relPath) ? relPath.replace(/\.png$/, ".web.jpg") : relPath);
/** The browser copy of a render, which its thumbnails are made from too. */
export const webOf = (render: Artifact) => String(render.meta.web ?? displayPath(render.relPath));
export const isImageName = (name: string) => /\.(png|jpe?g|webp|avif|gif)$/i.test(name);

/** A number with its noun: "1 view", "3 views". */
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Street side", "Street side and From above", "Street side, From above and Garden". */
export const inWords = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

export const money = (usd: number) => (usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`);

export function fileSize(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

export function timeAgo(ms: number, nowMs = Date.now()) {
  const s = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Keys typed into a field, or pressed while a dialog is open, are not shortcuts. */
export function isTypingOrInDialog(target: EventTarget | null) {
  if (document.querySelector("dialog[open]")) return true;
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable]") !== null);
}
