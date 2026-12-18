"use client";

import { Box, Images } from "lucide-react";
import { memo, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { Artifact, InputFile, Project, View } from "@renderism/core";
import { routeOf } from "@renderism/core/view-route";
import { count } from "@/lib/client";
import { useLive } from "@/lib/live";
import type { FileSection } from "@/lib/model-files";
import type { Uploads } from "@/lib/uploads";
import { PhaseHeader } from "./canvas";
import { ContactSheet, type SheetActions } from "./contact-sheet";
import { ModelFiles } from "./model-files";
import { Previews } from "./previews";
import { Badge, Button, ErrorNote } from "./ui";

export type ModelActions = SheetActions & { chooseModelFile: () => void };

/** Views are the images of the design; model files are everything else the user brings, except reference photos (Look). */
export const isModelFile = (input: InputFile) => input.kind !== "snapshot" && input.kind !== "reference";

type Props = {
  project: Project;
  inputs: InputFile[];
  /** The views of the design, in the order of the shot list, and each one's place in it by its upload. */
  views: InputFile[];
  listed: ReadonlyMap<string, View>;
  previews: Artifact[];
  uploads: Uploads;
  actions: ModelActions;
  error: string;
};

/** Whether files are being added to a section. Changes only when the first arrives or the last leaves, not with progress. */
function useAdding(uploads: Uploads, section: FileSection): boolean {
  const adding = () => uploads.snapshot().some((file) => file.becomes === section);
  return useSyncExternalStore(uploads.subscribe, adding, adding);
}

/** Model: everything the user brings. The views as a contact sheet, and the model file as a card. */
export const ModelCanvas = memo(function ModelCanvas({ project, inputs, views, listed, previews, uploads, actions, error }: Props) {
  const addingViews = useAdding(uploads, "view");
  const addingModelFiles = useAdding(uploads, "model-file");
  const modelFiles = useMemo(() => inputs.filter(isModelFile), [inputs]);
  const modelViews = useLive((state) => state.views.filter((view) => routeOf(view) === "model").length);
  const allViews = views.length + modelViews;
  const empty = allViews === 0 && modelFiles.length === 0 && !addingViews && !addingModelFiles;
  const summary = allViews + modelFiles.length > 0
    ? [count(allViews, "view", "views"), modelFiles.length > 0 && count(modelFiles.length, "model file", "model files")].filter(Boolean).join(" · ")
    : undefined;

  return (
    <>
      <PhaseHeader title="Model" lead="What you bring. Every render keeps the exact camera and shape of its view." aside={summary} />
      {error && <div className="mb-4"><ErrorNote>{error}</ErrorNote></div>}
      {empty ? (
        <StartScreen scratchComesLater={project.startMode !== "scratch"} chooseViews={actions.choose} chooseModelFile={actions.chooseModelFile} />
      ) : (
        <div className="space-y-8">
          <ContactSheet projectId={project.id} views={views} listed={listed} uploads={uploads} actions={actions} />
          {(modelFiles.length > 0 || addingModelFiles) && <ModelFiles projectId={project.id} files={modelFiles} uploads={uploads} onRemove={actions.remove} />}
        </div>
      )}
      <Previews projectId={project.id} artifacts={previews} onOpen={actions.open} />
    </>
  );
});

type StartScreenProps = {
  /** Whether to say that starting from scratch comes later: not to a project that started so before it was put off. */
  scratchComesLater: boolean;
  chooseViews: () => void;
  chooseModelFile: () => void;
};

/** A new project: what to bring, the two ways in, and the one that comes later. */
function StartScreen({ scratchComesLater, chooseViews, chooseModelFile }: StartScreenProps) {
  return (
    <div className="@container mx-auto max-w-[640px] pt-6 text-center">
      <h3 className="text-xl font-semibold">Start with your design</h3>
      <p className="mt-2 text-[14px] text-ink-soft">Drop files anywhere on this page, or choose one of these.</p>
      <div className="mt-7 grid gap-3.5 text-left @lg:grid-cols-2">
        <WayIn
          icon={<Images className="size-5" aria-hidden />}
          title="Images of your design"
          text="Screenshots or exports from SketchUp, Revit, ArchiCAD or any modelling program. One JPEG, PNG or WebP image per view; each gets its own render from the same camera."
          action={<Button variant="primary" onClick={chooseViews}>Add views</Button>}
        />
        <WayIn
          icon={<Box className="size-5" aria-hidden />}
          title="A SketchUp file"
          text="Its materials and saved scenes are read and shown here. Renders are still made from images, so add images of the views too."
          action={<Button onClick={chooseModelFile}>Add a model file</Button>}
        />
      </div>
      {scratchComesLater && (
        <div className="mt-3.5 flex items-start justify-between gap-4 rounded-2xl border border-line bg-paper p-[18px] text-left">
          <div>
            <h4 className="text-[15px] font-semibold text-ink-soft">Start from scratch</h4>
            <p className="mt-1 text-[13px] text-ink-soft">For a building that is not designed yet. For now, a project starts from a design you already have.</p>
          </div>
          <Badge>Coming later</Badge>
        </div>
      )}
    </div>
  );
}

function WayIn({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-2xl border border-line bg-surface p-[18px]">
      <span className="text-accent">{icon}</span>
      <h4 className="mt-1 text-[15px] font-semibold">{title}</h4>
      <p className="mb-2 flex-1 text-[13px] text-ink-soft">{text}</p>
      {action}
    </div>
  );
}
