"use client";

import type { Artifact } from "@renderify/core";
import { fileUrl, timeAgo } from "@/lib/client";
import { Modal } from "./ui";

export function Previews({ projectId, artifacts, onOpen }: { projectId: string; artifacts: Artifact[]; onOpen: (relPath: string) => void }) {
  const images = artifacts.filter((a) => /\.(png|jpe?g|webp)$/i.test(a.relPath));
  return (
    <section aria-labelledby="previews-heading">
      <h2 id="previews-heading" className="mb-3 text-sm font-semibold">
        Scene previews {images.length > 0 && <span className="font-normal text-ink-faint">· {images.length}</span>}
      </h2>
      {images.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface px-4 py-6 text-[13px] text-ink-soft">
          Nothing yet. Previews appear here each time the agent looks at the 3D scene.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {images.map((artifact) => (
            <li key={artifact.id} className="rise">
              <button onClick={() => onOpen(artifact.relPath)} className="group block w-full overflow-hidden rounded-xl border border-line bg-surface text-left">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(projectId, artifact.relPath)} alt={artifact.label || "Scene preview"} loading="lazy" className="aspect-[16/9] w-full bg-sunken object-cover transition-opacity group-hover:opacity-90" />
                <span className="flex items-baseline justify-between gap-2 px-2.5 py-1.5">
                  <span className="truncate text-xs text-ink">{artifact.label || "Preview"}</span>
                  <span className="shrink-0 text-[11px] text-ink-faint">{timeAgo(artifact.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Lightbox({ projectId, relPath, onClose }: { projectId: string; relPath: string | null; onClose: () => void }) {
  return (
    <Modal open={relPath !== null} onClose={onClose} title={relPath?.startsWith("inputs/") ? "Uploaded image" : "Preview"} wide>
      {relPath && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fileUrl(projectId, relPath)} alt="Full size" className="mx-auto max-h-[75dvh] w-auto rounded-lg" />
      )}
    </Modal>
  );
}
