"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import type { Artifact, InputFile } from "@renderism/core";
import { fileUrl, timeAgo } from "@/lib/client";
import { cx, Modal } from "./ui";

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

/**
 * An image at full size: a view of the design (named, its box reserved from its stored size so
 * nothing grows when the file arrives) or a scene preview.
 */
export function Lightbox({ projectId, relPath, view, onClose }: { projectId: string; relPath: string | null; view?: InputFile; onClose: () => void }) {
  const sized = view?.width && view.height ? { width: view.width, height: view.height } : undefined;
  /** The image that could not be read, so a broken image is never shown. */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  return (
    <Modal open={relPath !== null} onClose={onClose} title={view?.filename ?? "Preview"} wide>
      {relPath && unreadable === relPath ? (
        <p className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg bg-sunken px-6 text-center text-[13px] text-ink-soft">
          <CircleAlert className="size-4 text-bad" aria-hidden />
          This image can&apos;t be shown: the file could not be read. Export the view again as JPEG or PNG and add it in Model.
        </p>
      ) : relPath && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={fileUrl(projectId, relPath)}
          alt={view?.filename ?? "Full size"}
          width={sized?.width}
          height={sized?.height}
          onError={() => setUnreadable(relPath)}
          className={cx("mx-auto rounded-lg bg-sunken", sized ? "h-auto" : "max-h-[75dvh] w-auto")}
          // The box is as wide as the dialog allows, no taller than 75 % of the screen, at the view's proportions.
          style={sized ? { width: `min(100%, ${sized.width}px, calc(75dvh * ${sized.width} / ${sized.height}))`, aspectRatio: `${sized.width} / ${sized.height}` } : undefined}
        />
      )}
    </Modal>
  );
}
