"use client";

import { ArrowLeftRight, FileBox, FileText, ImageUp, PencilRuler, Sparkles, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import type { InputFile, Project } from "@renderism/core";
import { api, fileSize, fileUrl, isImageName, KIND_LABELS } from "@/lib/client";
import { Button, cx, ErrorNote, Spinner } from "./ui";

type Props = {
  project: Project;
  inputs: InputFile[];
  hasRenders: boolean;
  agentRunning: boolean;
  onOpenImage: (relPath: string) => void;
};

/** The first step: say how the project starts, then add the files for that path. */
export function UploadStep({ project, inputs, hasRenders, agentRunning, onOpenImage }: Props) {
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const call = (run: () => Promise<unknown>) => run().catch((e) => setError((e as Error).message));
  const setMode = (startMode: "existing" | "scratch" | null) => call(() => api(`/api/projects/${project.id}`, { method: "PATCH", json: { startMode } }));

  if (!project.startMode) {
    return (
      <section aria-labelledby="start-heading">
        <h2 id="start-heading" className="text-sm font-semibold">How do you want to start?</h2>
        <p className="mb-3 mt-0.5 text-[13px] text-ink-soft">You can change this later.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <ModeCard
            icon={<ImageUp className="size-5" aria-hidden />}
            title="I already have a design"
            text="Upload views or screenshots from ArchiCAD, SketchUp, Revit or AutoCAD. You get photoreal renders of exactly that design."
            onClick={() => setMode("existing")}
          />
          <ModeCard
            icon={<PencilRuler className="size-5" aria-hidden />}
            title="Start from scratch"
            text="Describe the building, or upload a floor plan or sketch. The agent builds a 3D model first, then renders it."
            onClick={() => setMode("scratch")}
          />
        </div>
        <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>
      </section>
    );
  }

  const existing = project.startMode === "existing";
  const design = inputs.filter((i) => i.kind !== "reference");
  const references = inputs.filter((i) => i.kind === "reference");
  const views = design.filter((i) => i.kind === "snapshot");

  async function startRenders() {
    setError("");
    setStarting(true);
    const text = `Make photoreal renders of ${views.length === 1 ? "my uploaded view" : `my ${views.length} uploaded views`}${references.length ? ", in the style of my reference images" : ""}.`;
    await call(() => api(`/api/projects/${project.id}/chat`, { method: "POST", json: { text } }));
    setStarting(false);
  }

  return (
    <section aria-labelledby="upload-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="upload-heading" className="text-sm font-semibold">{existing ? "Your design" : "Starting from scratch"}</h2>
        <button onClick={() => setMode(null)} className="text-xs text-ink-faint underline-offset-2 hover:text-ink hover:underline">
          {existing ? "Start from scratch instead" : "I already have a design"}
        </button>
      </div>

      <Zone
        projectId={project.id}
        title={existing ? "Views of your design" : "Plans and sketches (optional)"}
        hint={existing
          ? "Screenshots or exported images, one per view you want rendered. Each render keeps the exact camera and geometry of its view."
          : "A floor plan, a sketch or site photos. You can also just describe the building to the agent."}
        note={existing ? "Model files (IFC, FBX, SKP, DWG) can be stored here, but can't be opened yet: export views as images for now." : undefined}
        kind={existing ? undefined : "floor_plan"}
        files={design}
        moveTo={{ kind: "reference", label: "Use as a style reference instead" }}
        onOpenImage={onOpenImage}
        onError={setError}
      />
      <Zone
        projectId={project.id}
        title="Style references (optional)"
        hint="Renders or photos whose look you like, from any building. Only the look is taken from them: light, mood, colours and how materials feel."
        kind="reference"
        files={references}
        moveTo={{ kind: existing ? "snapshot" : "floor_plan", label: existing ? "Use as a view of the design instead" : "Use as a plan or sketch instead" }}
        onOpenImage={onOpenImage}
        onError={setError}
      />

      {existing && views.length > 0 && !hasRenders && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-accent/30 bg-accent-soft/60 px-4 py-3">
          <p className="min-w-0 flex-1 text-[13px] text-ink">
            {views.length === 1 ? "1 view" : `${views.length} views`}{references.length ? ` and ${references.length} style reference${references.length > 1 ? "s" : ""}` : ""} ready.
            The agent studies them, writes a render brief and renders each view.
          </p>
          <Button variant="primary" busy={starting} disabled={agentRunning} onClick={startRenders}>
            {!starting && <Sparkles className="size-4" aria-hidden />}
            Create renders
          </Button>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

function ModeCard({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-2xl border border-line-strong bg-surface p-4 text-left transition-colors hover:border-accent hover:bg-accent-soft/40">
      <span className="flex size-9 items-center justify-center rounded-full bg-accent-soft text-accent">{icon}</span>
      <span className="mt-3 block text-sm font-semibold">{title}</span>
      <span className="mt-1 block text-[13px] leading-snug text-ink-soft">{text}</span>
    </button>
  );
}

type ZoneProps = {
  projectId: string;
  title: string;
  hint: string;
  note?: string;
  /** Kind given to every file dropped here; without it the kind is guessed from the file type. */
  kind?: string;
  files: InputFile[];
  moveTo: { kind: string; label: string };
  onOpenImage: (relPath: string) => void;
  onError: (text: string) => void;
};

function Zone({ projectId, title, hint, note, kind, files, moveTo, onOpenImage, onError }: ZoneProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const call = (run: () => Promise<unknown>) => run().catch((e) => onError((e as Error).message));

  async function upload(list: File[]) {
    if (!list.length) return;
    onError("");
    setUploading(list.length);
    try {
      for (const file of list) {
        const form = new FormData();
        form.append("file", file);
        // In the scratch path only images and PDFs are plans; a dropped model file keeps its own kind.
        if (kind && (kind === "reference" || isImageName(file.name) || /\.pdf$/i.test(file.name))) form.append("kind", kind);
        await api(`/api/projects/${projectId}/inputs`, { method: "POST", body: form });
        setUploading((n) => n - 1);
      }
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setUploading(0);
    }
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  };

  const images = files.filter((f) => isImageName(f.filename));
  const others = files.filter((f) => !isImageName(f.filename));

  return (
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
          <span className="block text-sm font-medium">{uploading ? `Uploading ${uploading} file${uploading > 1 ? "s" : ""}…` : title}</span>
          <span className="block text-[13px] leading-snug text-ink-soft">{hint} Drop files here or click.</span>
          {note && <span className="mt-1 block text-xs text-ink-faint">{note}</span>}
        </span>
      </button>
      <input ref={picker} type="file" multiple hidden accept={kind === "reference" ? "image/*" : undefined} onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ""; }} />

      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-2.5 border-t border-line p-3 sm:grid-cols-3 xl:grid-cols-4">
          {images.map((input) => (
            <li key={input.id} className="group relative overflow-hidden rounded-xl border border-line bg-sunken">
              <button onClick={() => onOpenImage(input.relPath)} className="block w-full" aria-label={`Open ${input.filename}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(projectId, input.relPath)} alt={input.filename} loading="lazy" className="aspect-[4/3] w-full object-cover" />
              </button>
              <div className="absolute right-1.5 top-1.5 flex gap-1">
                <IconButton label={`${moveTo.label}: ${input.filename}`} onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "PATCH", json: { kind: moveTo.kind } }))}>
                  <ArrowLeftRight className="size-3.5" />
                </IconButton>
                <IconButton label={`Remove ${input.filename}`} danger onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "DELETE" }))}>
                  <Trash2 className="size-3.5" />
                </IconButton>
              </div>
              <p className="truncate px-2 py-1 text-[11px] text-ink-soft" title={input.filename}>{input.filename}</p>
            </li>
          ))}
        </ul>
      )}

      {others.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {others.map((input) => {
            const Icon = input.kind === "model_3d" ? FileBox : FileText;
            return (
              <li key={input.id} className="flex items-center gap-3 px-4 py-2.5">
                <Icon className="size-4 shrink-0 text-ink-faint" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{input.filename}</p>
                  <p className="text-xs text-ink-faint">{KIND_LABELS[input.kind] ?? input.kind} · {fileSize(input.sizeBytes)}</p>
                </div>
                <button aria-label={`Remove ${input.filename}`} onClick={() => call(() => api(`/api/inputs/${input.id}`, { method: "DELETE" }))} className="rounded-md p-1.5 text-ink-faint hover:bg-bad-soft hover:text-bad">
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IconButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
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
