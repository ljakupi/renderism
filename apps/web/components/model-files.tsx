"use client";

import { Box, Trash2 } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { ModelFile } from "@renderism/blender";
import type { InputFile } from "@renderism/core";
import { fileExtension } from "@renderism/core/files";
import type { ModelScene } from "@/app/api/projects/[id]/model-scenes/route";
import { api, fileSize } from "@/lib/client";
import { useLive } from "@/lib/live";
import { failures, versionName } from "@/lib/skp-contents";
import type { Uploads } from "@/lib/uploads";
import { ModelFileViews, useModelScenes } from "./model-file-views";
import { PendingTiles } from "./pending-tiles";
import { Materials, ScenesAndTags, SkpThumbnail } from "./skp-contents";
import { ErrorNote, IconButton, Spinner } from "./ui";

const FILE_TYPES: Record<string, string> = { ".skp": "SketchUp file", ".ifc": "IFC file", ".dwg": "CAD drawing", ".dxf": "CAD drawing", ".pdf": "PDF" };
const isSketchUp = ({ filename }: InputFile) => fileExtension(filename) === ".skp";

/** The jobs that read a SketchUp file: when one of them gets further, there is more to show. */
const READING_JOBS = ["skp.materials", "scene.import", "blender.import"];

/** What was read from the project's SketchUp files, by the file's id; read again when a file is added or a reading ends. */
function useModelFiles(projectId: string, files: InputFile[]): { contents: ReadonlyMap<string, ModelFile>; error: string } {
  const [contents, setContents] = useState<ReadonlyMap<string, ModelFile>>(new Map());
  const [error, setError] = useState("");
  const readings = useLive((state) => state.jobs.filter(({ type }) => READING_JOBS.includes(type)).map(({ id, status }) => `${id} ${status}`).join());
  const ids = files.filter(isSketchUp).map(({ id }) => id).join();
  useEffect(() => {
    if (!ids) return;
    const request = new AbortController();
    api<{ files: ModelFile[] }>(`/api/projects/${projectId}/model-files`, { signal: request.signal }).then(
      ({ files: read }) => {
        setContents(new Map(read.map((file) => [file.inputId, file])));
        setError("");
      },
      () => {
        if (!request.signal.aborted) setError("What is in the file could not be loaded. Reload the page to try again.");
      },
    );
    return () => request.abort();
  }, [projectId, ids, readings]);
  return { contents, error };
}

type ModelFilesProps = { projectId: string; files: InputFile[]; uploads: Uploads; onRemove: (file: InputFile) => Promise<boolean> };

/** The model files, one card each; the card of a SketchUp file shows what is in it. */
export function ModelFiles({ projectId, files, uploads, onRemove }: ModelFilesProps) {
  const { contents, error } = useModelFiles(projectId, files);
  const { scenes, error: scenesError } = useModelScenes(projectId);
  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="model-file-heading" className="text-[15px] font-semibold">Model file</h3>
        <p className="text-[13px] text-ink-soft">Optional. For now, renders are made from your images, not from this file</p>
      </div>
      {scenesError && <div className="mb-2.5"><ErrorNote>{scenesError}</ErrorNote></div>}
      <div className="space-y-2.5">
        {files.map((file) => (
          <ModelFileCard key={file.id} projectId={projectId} file={file} contents={contents.get(file.id)} scene={scenes.get(file.id)} error={error} onRemove={onRemove} />
        ))}
      </div>
      <ul aria-label="Model files being added" className="mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] items-start gap-3.5 empty:hidden">
        <PendingTiles uploads={uploads} section="model-file" />
      </ul>
    </div>
  );
}

type CardProps = { projectId: string; file: InputFile; contents: ModelFile | undefined; scene: ModelScene | undefined; error: string; onRemove: (file: InputFile) => Promise<boolean> };

const ModelFileCard = memo(function ModelFileCard({ projectId, file, contents, scene, error, onRemove }: CardProps) {
  const surfaces = contents?.surfaces;
  const type = FILE_TYPES[fileExtension(file.filename)] ?? "Model file";
  const version = surfaces?.status === "read" ? `, version ${versionName(surfaces.version)}` : "";
  const reading = reads(file, contents, error);
  // Both say it when a scene that was read cannot be used any more.
  const problems = new Set([...(contents ? failures(contents) : isSketchUp(file) && error ? [error] : []), ...(scene?.problem ? [scene.problem] : [])]);
  return (
    <article aria-label={file.filename} className="@container rounded-2xl border border-line bg-surface p-4">
      {/* On a narrow card the picture goes above the rest. */}
      <div className="flex flex-col gap-x-4 gap-y-3 @md:flex-row">
        {surfaces?.status === "read" && surfaces.thumbnail ? (
          <SkpThumbnail key={surfaces.thumbnail} projectId={projectId} relPath={surfaces.thumbnail} />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Box className="size-5" aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[15px] font-medium" title={file.filename}>{file.filename}</p>
              <p className="figures mt-1 text-xs text-ink-faint">{type}{version} · {fileSize(file.sizeBytes)}</p>
            </div>
            <IconButton label={`Remove ${file.filename}`} danger onClick={() => void onRemove(file)}>
              <Trash2 className="size-4" aria-hidden />
            </IconButton>
          </div>
          {reading && <p role="status" className="flex items-center gap-2 text-[13px] text-ink-soft"><Spinner />{reading}</p>}
          {[...problems].map((reason) => <ErrorNote key={reason}>{reason}</ErrorNote>)}
          {contents && <ScenesAndTags file={contents} scenesListed={scene !== undefined && !scene.problem} />}
        </div>
      </div>
      {scene && !scene.problem && <ModelFileViews projectId={projectId} scene={scene} />}
      {surfaces?.status === "read" && <Materials projectId={projectId} materials={surfaces.materials} />}
    </article>
  );
});

/** What is still being read from a file, in words; null when nothing is. */
function reads(file: InputFile, contents: ModelFile | undefined, error: string): string | null {
  if (!isSketchUp(file)) return null;
  if (!contents) return error ? null : "Looking at what is in the file";
  const surfaces = contents.surfaces.status === "reading";
  const geometry = contents.geometry.status === "reading";
  if (surfaces) return geometry ? "Reading the materials and the saved scenes" : "Reading the materials";
  return geometry ? "Reading the saved scenes" : null;
}
