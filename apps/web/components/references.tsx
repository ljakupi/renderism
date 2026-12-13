"use client";

import { ArrowLeftRight, FileText, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import type { InputFile } from "@renderism/core";
import { api, fileSize, fileUrl, isImageName, uploadInputs } from "@/lib/client";
import { cx, ErrorNote, Spinner } from "./ui";

type Props = {
  projectId: string;
  references: InputFile[];
  onOpenImage: (relPath: string) => void;
};

/**
 * The reference photos of a project, as the first step of a project showed them before the Model
 * phase was redesigned. Kept here in Look until Look is redesigned (#58).
 */
export function ReferencePhotos({ projectId, references, onOpenImage }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");
  const call = (run: () => Promise<unknown>) => run().catch((e) => setError((e as Error).message));

  async function upload(list: File[]) {
    if (!list.length) return;
    setError("");
    setUploading(list.length);
    try {
      await uploadInputs(projectId, list, () => "reference", () => setUploading((n) => n - 1));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(0);
    }
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  };

  const images = references.filter((f) => isImageName(f.filename));
  const others = references.filter((f) => !isImageName(f.filename));

  return (
    <section aria-label="Style references" className="space-y-3">
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx("rounded-2xl border border-dashed bg-surface transition-colors", dragging ? "border-accent bg-accent-soft" : "border-line-strong")}
      >
        <button type="button" onClick={() => picker.current?.click()} className="flex w-full items-start gap-3 rounded-2xl px-4 py-3.5 text-left hover:bg-sunken/60">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-soft">
            {uploading ? <Spinner /> : <Upload className="size-4" aria-hidden />}
          </span>
          <span>
            <span className="block text-sm font-medium">{uploading ? `Uploading ${uploading} file${uploading > 1 ? "s" : ""}…` : "Style references (optional)"}</span>
            <span className="block text-[13px] leading-snug text-ink-soft">
              Renders or photos whose look you like, from any building. Only the look is taken from them: light, mood, colours and how materials feel. Drop files here or click.
            </span>
          </span>
        </button>
        <input ref={picker} type="file" multiple hidden accept="image/*" onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ""; }} />

        {images.length > 0 && (
          <ul className="grid grid-cols-2 gap-2.5 border-t border-line p-3 sm:grid-cols-3 xl:grid-cols-4">
            {images.map((input) => (
              <li key={input.id} className="group relative overflow-hidden rounded-xl border border-line bg-sunken">
                <button onClick={() => onOpenImage(input.relPath)} className="block w-full" aria-label={`Open ${input.filename}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(projectId, input.relPath)} alt={input.filename} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                </button>
                <div className="absolute right-1.5 top-1.5 flex gap-1">
                  <OverlayButton label={`Use as a view of the design instead: ${input.filename}`} onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "PATCH", json: { kind: "snapshot" } }))}>
                    <ArrowLeftRight className="size-3.5" />
                  </OverlayButton>
                  <OverlayButton label={`Remove ${input.filename}`} danger onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "DELETE" }))}>
                    <Trash2 className="size-3.5" />
                  </OverlayButton>
                </div>
                <p className="truncate px-2 py-1 text-[11px] text-ink-soft" title={input.filename}>{input.filename}</p>
              </li>
            ))}
          </ul>
        )}

        {others.length > 0 && (
          <ul className="divide-y divide-line border-t border-line">
            {others.map((input) => (
              <li key={input.id} className="flex items-center gap-3 px-4 py-2.5">
                <FileText className="size-4 shrink-0 text-ink-faint" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{input.filename}</p>
                  <p className="text-xs text-ink-faint">Style reference · {fileSize(input.sizeBytes)}</p>
                </div>
                <button aria-label={`Remove ${input.filename}`} onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "DELETE" }))} className="rounded-md p-1.5 text-ink-faint hover:bg-bad-soft hover:text-bad">
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

function OverlayButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx("flex size-6 items-center justify-center rounded-md bg-surface/90 text-ink-soft shadow-sm backdrop-blur hover:bg-surface", danger ? "hover:text-bad" : "hover:text-ink")}
    >
      {children}
    </button>
  );
}
