"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { InputFile } from "@renderism/core";
import { useAddress } from "@/lib/address";
import { api } from "@/lib/client";
import { rememberLayout, type ShellLayout } from "@/lib/layout-prefs";
import { payloadText, phaseTools, toolForKey, type PhaseKey, type Tool } from "@/lib/phases";
import type { ProjectState } from "@/lib/state";
import { reduce, type Action, type ViewState } from "@/lib/store";
import { createUploads } from "@/lib/uploads";
import { RenderCanvas } from "./canvas";
import { Chat } from "./chat";
import { DeliverCanvas } from "./deliver";
import { DropTarget } from "./drop-target";
import { FileChoosers, type FileChoosersHandle } from "./file-choosers";
import { LookCanvas } from "./look-canvas";
import { isModelFile, ModelCanvas, type ModelActions } from "./model-canvas";
import { Lightbox } from "./previews";
import { ProjectSettings } from "./project-form";
import type { ReferenceActions } from "./references";
import { groupRenders, RenderViewer, type ViewerMode } from "./renders";
import { ToolRail } from "./tool-rail";
import { TopBar } from "./top-bar";
import { cx } from "./ui";
import { viewRows, ViewsPanel } from "./views-panel";

const NO_RENDER_YET = "Available once a view has a render.";

/** Keys typed into a field, or pressed while a dialog is open, are not shortcuts. */
function isTypingOrInDialog(target: EventTarget | null) {
  if (document.querySelector("dialog[open]")) return true;
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable]") !== null);
}

/** Runs a change and shows its failure through `setError`. Resolves to whether it worked. */
function changer(setError: (message: string) => void) {
  return (run: () => Promise<void>) => {
    setError("");
    return run().then(
      () => true,
      (error: unknown) => {
        setError(error instanceof Error ? error.message : String(error));
        return false;
      },
    );
  };
}

type Props = { initial: ProjectState; fallbackPhase: PhaseKey; layout: ShellLayout };

/**
 * A project's screen: the top bar with the phases, the tool rail and the views panel on the left,
 * the phase's canvas and the assistant on the right. The phase and the selected view live in the
 * address; changing them, or opening and closing panels, keeps the one event stream and the state.
 */
export function Workspace({ initial, fallbackPhase, layout }: Props) {
  const [state, dispatch] = useReducer(reduce, { ...initial, streaming: {}, connected: true } satisfies ViewState);
  const { phase, viewId, hrefFor } = useAddress(fallbackPhase);
  const [viewsOpen, setViewsOpen] = useState(layout.viewsOpen);
  const [assistantOpen, setAssistantOpen] = useState(layout.assistantOpen);
  const [mode, setMode] = useState("select");
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The image shown at full size, by path. Renders open in the compare viewer. */
  const [opened, setOpened] = useState<{ relPath: string; mode: ViewerMode } | null>(null);
  /** Failures before this moment are not listed in the running indicator. */
  const [failuresSince, setFailuresSince] = useState(() => Date.now());
  const choosers = useRef<FileChoosersHandle>(null);
  const [modelError, setModelError] = useState("");
  const [lookError, setLookError] = useState("");
  const projectId = initial.project.id;

  useEffect(() => {
    let source: EventSource | undefined;
    // Opened a moment after mounting: React mounts twice in development, and a stream opened on
    // the first mount would be closed again at once, leaving the server a connection to drop.
    const opening = setTimeout(() => {
      source = new EventSource(`/api/projects/${projectId}/events`);
      // Events sent while the stream was down are gone, so every (re)connect reloads the full state.
      // Events that arrive while it loads may be newer than what it returns: they are held and
      // applied after it, so an older state never overwrites them (such as the assistant starting).
      let held: Action[] | null = null;
      source.onopen = () => {
        dispatch({ type: "connection", connected: true });
        const waiting: Action[] = [];
        held = waiting;
        api<ProjectState>(`/api/projects/${projectId}/state`)
          .then((fresh) => dispatch({ type: "reset", state: fresh }))
          .catch(() => {})
          .finally(() => {
            if (held === waiting) held = null;
            for (const action of waiting) dispatch(action);
          });
      };
      source.onerror = () => dispatch({ type: "connection", connected: false });
      source.onmessage = (event) => {
        const action = JSON.parse(event.data) as Action;
        if (held) held.push(action);
        else dispatch(action);
      };
    });
    return () => {
      clearTimeout(opening);
      source?.close();
    };
  }, [projectId]);

  const { project, inputs, artifacts, jobs } = state;

  // Adding files settles how a project that has not said so yet starts: from an existing design.
  const startMode = useRef(project.startMode);
  useEffect(() => {
    startMode.current = project.startMode;
  }, [project.startMode]);
  // Made once per screen: it holds the files on their way, which must outlive any re-render.
  const [uploads] = useState(() =>
    createUploads(projectId, {
      onAdded: (input) => dispatch({ type: "input.created", input }),
      beforeFirst: async () => {
        if (!startMode.current) await api(`/api/projects/${projectId}`, { method: "PATCH", json: { startMode: "existing" } });
      },
      onError: setModelError,
    }),
  );
  // Whether files are on their way (or refused and not yet dismissed): views and model files, and reference photos.
  const addingDesign = () => uploads.snapshot().some((file) => file.becomes !== "reference");
  const addingReferences = () => uploads.snapshot().some((file) => file.becomes === "reference");
  const adding = useSyncExternalStore(uploads.subscribe, addingDesign, () => false);
  const referencesAdding = useSyncExternalStore(uploads.subscribe, addingReferences, () => false);
  const addReferences = useCallback((files: File[]) => uploads.add(files, "reference"), [uploads]);
  const groups = useMemo(() => groupRenders(artifacts, inputs), [artifacts, inputs]);
  const views = useMemo(() => inputs.filter((input) => input.kind === "snapshot"), [inputs]);
  const references = useMemo(() => inputs.filter((input) => input.kind === "reference"), [inputs]);
  const previews = useMemo(() => artifacts.filter((artifact) => artifact.kind === "preview"), [artifacts]);
  // Job progress arrives many times a second; the panel only needs to know which views are rendering.
  const renderingKey = jobs
    .filter((job) => job.type === "render.view" && (job.status === "running" || job.status === "queued"))
    .map((job) => payloadText(job, "source"))
    .join("\n");
  const rows = useMemo(() => viewRows(views, groups, new Set(renderingKey.split("\n"))), [views, groups, renderingKey]);
  const selected = views.some((view) => view.id === viewId) ? viewId : null;

  const selectedGroup = groups.find((group) => group.source === views.find((view) => view.id === selected)?.relPath);
  const compareGroup = selectedGroup ?? groups[0];

  const openImage = useCallback((relPath: string) => setOpened({ relPath, mode: "render" }), []);
  const toggleViews = useCallback(() => {
    setViewsOpen((open) => {
      rememberLayout("viewsOpen", !open);
      return !open;
    });
  }, []);
  const clearFailures = useCallback(() => setFailuresSince(Date.now()), []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);

  const applyTool = useCallback(
    (tool: Tool) => {
      if (tool.kind === "mode") setMode(tool.id);
      else if (tool.id === "assistant") {
        setAssistantOpen((open) => {
          rememberLayout("assistantOpen", !open);
          return !open;
        });
      } else if (tool.id === "add-views") choosers.current?.chooseViews();
      else if (tool.id === "add-model-file") choosers.current?.chooseModelFile();
      else if (tool.id === "add-reference") choosers.current?.chooseReferences();
      else if (tool.id === "compare" && compareGroup) setOpened({ relPath: compareGroup.chosen.relPath, mode: "compare" });
    },
    [compareGroup],
  );
  const unavailable = useMemo((): Partial<Record<string, string>> => (compareGroup ? {} : { compare: NO_RENDER_YET }), [compareGroup]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTypingOrInDialog(event.target)) return;
      const tool = toolForKey(phase, event.key);
      if (!tool || unavailable[tool.id]) return;
      event.preventDefault();
      applyTool(tool);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, applyTool, unavailable]);

  const removeInput = useCallback(async (input: InputFile) => {
    await api(`/api/inputs/${input.id}`, { method: "DELETE" });
    dispatch({ type: "input.deleted", inputId: input.id });
  }, []);

  const modelActions = useMemo((): ModelActions => {
    const call = changer(setModelError);
    return {
      open: openImage,
      remove: (input: InputFile) => call(() => removeInput(input)),
      useAsReference: (input: InputFile) =>
        void call(async () => {
          const { input: changed } = await api<{ input: InputFile }>(`/api/inputs/${input.id}`, { method: "PATCH", json: { kind: "reference" } });
          dispatch({ type: "input.created", input: changed });
        }),
      choose: () => choosers.current?.chooseViews(),
      chooseModelFile: () => choosers.current?.chooseModelFile(),
    };
  }, [openImage, removeInput]);

  const lookActions = useMemo((): ReferenceActions => {
    const call = changer(setLookError);
    return { open: openImage, remove: (input: InputFile) => call(() => removeInput(input)), choose: () => choosers.current?.chooseReferences() };
  }, [openImage, removeInput]);

  const nothingBrought = !adding && !inputs.some((input) => input.kind === "snapshot" || isModelFile(input));
  // Look shows the reference photos whether or not there are views; the grid is never behind a photo.
  const empty = { model: nothingBrought, look: views.length === 0 && references.length === 0 && !referencesAdding, render: groups.length === 0, deliver: groups.length === 0 }[phase];
  const openedGroup = opened ? groups.find((group) => group.versions.some((version) => version.relPath === opened.relPath)) ?? null : null;

  return (
    <div className="flex h-dvh flex-col">
      <TopBar
        project={project}
        cost={state.cost}
        jobs={jobs}
        connected={state.connected}
        phase={phase}
        hrefFor={hrefFor}
        failuresSince={failuresSince}
        onClearFailures={clearFailures}
        onOpenSettings={openSettings}
      />

      <div className="flex min-h-0 flex-1">
        <ToolRail tools={phaseTools(phase)} mode={mode} assistantOpen={assistantOpen} unavailable={unavailable} onUse={applyTool} />
        <ViewsPanel projectId={projectId} rows={rows} selected={selected} open={viewsOpen} onToggle={toggleViews} hrefFor={hrefFor} />

        <div className="relative flex min-w-0 flex-1">
          <main className={cx("min-w-0 flex-1 overflow-y-auto px-6 py-5", empty && "drafting-grid")}>
            {phase === "model" && <ModelCanvas project={project} inputs={inputs} previews={previews} uploads={uploads} actions={modelActions} error={modelError} />}
            {phase === "look" && (
              <LookCanvas
                project={project}
                views={views}
                references={references}
                groups={groups}
                uploads={uploads}
                actions={lookActions}
                error={lookError}
                agentRunning={state.agent.running}
                hrefFor={hrefFor}
              />
            )}
            {phase === "render" && <RenderCanvas projectId={projectId} groups={groups} onOpen={openImage} hrefFor={hrefFor} />}
            {phase === "deliver" && <DeliverCanvas projectId={projectId} groups={groups} onOpen={openImage} hrefFor={hrefFor} />}
          </main>
          {phase === "model" && <DropTarget onFiles={uploads.add} label="Drop to add to your design" />}
          {phase === "look" && <DropTarget onFiles={addReferences} label="Drop to add as reference photos" />}
        </div>
        <FileChoosers onChosen={uploads.add} onReferencesChosen={addReferences} ref={choosers} />

        {/* Hidden rather than removed, so a message being typed survives closing the column. */}
        <aside aria-label="Assistant" hidden={!assistantOpen} className="flex w-[360px] shrink-0 flex-col border-l border-line bg-surface">
          <Chat state={state} onOpenImage={openImage} />
        </aside>
      </div>

      <ProjectSettings key={`${project.updatedAt}-${settingsOpen}`} project={project} open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Lightbox
        projectId={projectId}
        relPath={opened && !openedGroup ? opened.relPath : null}
        view={opened ? inputs.find((input) => input.relPath === opened.relPath) : undefined}
        onClose={() => setOpened(null)}
      />
      <RenderViewer
        projectId={projectId}
        group={openedGroup}
        initial={openedGroup && opened ? opened.relPath : null}
        initialMode={opened?.mode ?? "render"}
        onClose={() => setOpened(null)}
      />
    </div>
  );
}
