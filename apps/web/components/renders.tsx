"use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import type { Artifact, InputFile } from "@renderify/core";
import { api, displayPath, fileUrl, timeAgo } from "@/lib/client";
import { Badge, Button, cx, ErrorNote, Modal, Spinner } from "./ui";

export type RenderGroup = { source: string; title: string; versions: Artifact[]; chosen: Artifact };

/** Renders grouped by the view they were made from; `chosen` is the final version, or else the newest. */
export function groupRenders(artifacts: Artifact[], inputs: InputFile[]): RenderGroup[] {
  const groups = new Map<string, Artifact[]>();
  for (const artifact of [...artifacts].reverse()) { // oldest first, so views keep the order they were first rendered in
    if (artifact.kind !== "render") continue;
    const source = String(artifact.meta.source ?? artifact.relPath);
    groups.set(source, [...(groups.get(source) ?? []), artifact]);
  }
  return [...groups].map(([source, versions]) => {
    const chosen = versions.find((v) => v.meta.final) ?? versions[versions.length - 1]!;
    const input = inputs.find((i) => i.relPath === source);
    return { source, versions, chosen, title: chosen.label || versions.find((v) => v.label)?.label || input?.filename || "View" };
  });
}

/** Below this, the outlines of a render differ enough from its source that it needs a human look. */
const DOUBTFUL = 0.45;
const structureOf = (artifact: Artifact) => (typeof artifact.meta.structure === "number" ? artifact.meta.structure : undefined);
const webOf = (artifact: Artifact) => String(artifact.meta.web ?? displayPath(artifact.relPath));

export function Renders({ projectId, groups, onOpen }: { projectId: string; groups: RenderGroup[]; onOpen: (relPath: string) => void }) {
  return (
    <section aria-labelledby="renders-heading">
      <h2 id="renders-heading" className="mb-3 text-sm font-semibold">
        Renders {groups.length > 0 && <span className="font-normal text-ink-faint">· {groups.length} {groups.length === 1 ? "view" : "views"}</span>}
      </h2>
      {groups.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface px-4 py-5 text-[13px] text-ink-soft">
          No renders yet. Each view gets one render here, with its earlier attempts kept as versions.
        </p>
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {groups.map((group) => {
            const structure = structureOf(group.chosen);
            return (
              <li key={group.source} className="rise">
                <button onClick={() => onOpen(group.chosen.relPath)} className="group block w-full overflow-hidden rounded-2xl border border-line bg-surface text-left transition-shadow hover:shadow-md">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={fileUrl(projectId, webOf(group.chosen))}
                    alt={`Render: ${group.title}`}
                    loading="lazy"
                    className="w-full bg-sunken object-cover"
                    style={{ aspectRatio: `${group.chosen.meta.width ?? 16} / ${group.chosen.meta.height ?? 9}` }}
                  />
                  <span className="flex items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{group.title}</span>
                    {(group.chosen.meta.caveats || (structure !== undefined && structure < DOUBTFUL)) && <Badge tone="warn">{group.chosen.meta.caveats ? "See notes" : "Check geometry"}</Badge>}
                    {Boolean(group.chosen.meta.hires) && <Badge tone="accent">4K ready</Badge>}
                    {group.versions.length > 1 && <Badge>{group.versions.length} versions</Badge>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

type Mode = "render" | "compare" | "original";
type Hires = { relPath: string; width: number; height: number };
/** Shown on the button; the server charges the project from the same estimate (ESTIMATED_PRICE_USD in packages/render). */
const PRICE_4K = "$0.11";
const linkButton = "inline-flex h-7 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[13px] font-medium hover:bg-sunken";

/** One view at full size: the render, the original it was made from, and a slider to compare them. */
export function RenderViewer({ projectId, group, initial, onClose }: { projectId: string; group: RenderGroup | null; initial: string | null; onClose: () => void }) {
  const [selected, setSelected] = useState<string | null>(initial);
  const [mode, setMode] = useState<Mode>("render");
  const [split, setSplit] = useState(50);
  const [error, setError] = useState("");
  const [making, setMaking] = useState<string | null>(null); // the render whose 4K version is being made
  useEffect(() => {
    setSelected(initial);
    setMode("render");
    setError("");
  }, [initial, group?.source]);

  const version = group?.versions.find((v) => v.relPath === selected) ?? group?.chosen;
  if (!group || !version) return <Modal open={false} onClose={onClose} title="Render">{null}</Modal>;

  const structure = structureOf(version);
  const hires = version.meta.hires as Hires | undefined;
  const sourceUrl = fileUrl(projectId, group.source);
  const renderUrl = fileUrl(projectId, webOf(version));

  /** The 4K version is only ever made here, when the user asks for it. It is kept, so a second download is free. */
  async function download4k(relPath: string) {
    setError("");
    setMaking(relPath);
    try {
      const { hires: made } = await api<{ hires: Hires }>(`/api/projects/${projectId}/renders`, { method: "POST", json: { render: relPath } });
      const link = document.createElement("a");
      link.href = fileUrl(projectId, made.relPath);
      link.download = "";
      document.body.append(link);
      link.click();
      link.remove();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMaking(null);
    }
  }
  const isChosen = version.id === group.chosen.id;
  const width = Number(version.meta.width) || 16;
  const height = Number(version.meta.height) || 9;

  return (
    <Modal open onClose={onClose} title={group.title} wide>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="What to show" className="inline-flex rounded-lg border border-line-strong p-0.5">
          {(["render", "compare", "original"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} className={cx("rounded-md px-3 py-1 text-[13px] font-medium capitalize", mode === m ? "bg-accent text-white" : "text-ink-soft hover:bg-sunken")}>
              {m}
            </button>
          ))}
        </div>
        <p className="min-w-0 flex-1 text-[13px] text-ink-soft">
          {version.meta.caveats
            ? <><span className="font-medium text-warn">Note:</span> {String(version.meta.caveats)}</>
            : structure !== undefined && structure < DOUBTFUL
              ? "The automatic check found outlines that differ from your original. Compare before using it."
              : ""}
        </p>
<div className="flex items-center gap-2">
          <a href={fileUrl(projectId, version.relPath)} download title={`Working size, ${version.meta.width} × ${version.meta.height} px`} className={linkButton}>
            <Download className="size-3.5" aria-hidden />
            Download
          </a>
          {hires ? (
            <a href={fileUrl(projectId, hires.relPath)} download title={`${hires.width} × ${hires.height} px`} className={cx(linkButton, "border-accent text-accent")}>
              <Download className="size-3.5" aria-hidden />
              Download 4K
            </a>
          ) : (
            <button
              onClick={() => download4k(version.relPath)}
              disabled={making !== null}
              title={`Makes the 4K version of this render (about half a minute, about ${PRICE_4K}, charged once) and downloads it`}
              className={cx(linkButton, "border-accent text-accent disabled:opacity-60")}
            >
              {making === version.relPath ? <Spinner className="size-3.5" /> : <Download className="size-3.5" aria-hidden />}
              {making === version.relPath ? "Making 4K, about half a minute" : `Download 4K · ${PRICE_4K}`}
            </button>
          )}
        </div>
      </div>

      <div
        className="relative mx-auto select-none overflow-hidden rounded-lg bg-sunken"
        // As wide as the dialog allows, but never taller than about two thirds of the window.
        style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(68dvh * ${width} / ${height}))` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mode === "original" ? sourceUrl : renderUrl} alt={mode === "original" ? "Your original view" : "Photoreal render"} className="absolute inset-0 h-full w-full object-fill" />
        {mode === "compare" && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={sourceUrl} alt="Your original view" className="absolute inset-0 h-full w-full object-fill" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
            <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" style={{ left: `${split}%` }} />
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-ink/70 px-1.5 py-0.5 text-[11px] text-white">Original</span>
            <span className="pointer-events-none absolute right-2 top-2 rounded bg-ink/70 px-1.5 py-0.5 text-[11px] text-white">Render</span>
            <input
              type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))}
              aria-label="Slide between your original and the render"
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          </>
        )}
      </div>

      {group.versions.length > 1 && (
        <div className="mt-3 flex items-center gap-3">
          <ul className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1" aria-label="Versions of this view">
            {group.versions.map((v, index) => (
              <li key={v.id} className="shrink-0">
                <button
                  onClick={() => setSelected(v.relPath)}
                  aria-pressed={v.id === version.id}
                  title={`Version ${index + 1}, ${timeAgo(v.createdAt)}`}
                  className={cx("relative block overflow-hidden rounded-lg border-2", v.id === version.id ? "border-accent" : "border-transparent opacity-70 hover:opacity-100")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(projectId, webOf(v))} alt={`Version ${index + 1}`} className="h-14 w-24 object-cover" />
                  {v.id === group.chosen.id && <span className="absolute bottom-0.5 left-0.5 rounded bg-accent px-1 text-[10px] font-medium text-white">Chosen</span>}
                </button>
              </li>
            ))}
          </ul>
          {!isChosen && (
            <Button size="sm" onClick={() => api(`/api/projects/${projectId}/renders`, { method: "PATCH", json: { render: version.relPath } }).catch((e) => setError((e as Error).message))}>
              Use this version
            </Button>
          )}
        </div>
      )}
      <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>
    </Modal>
  );
}
