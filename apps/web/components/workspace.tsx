"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { Artifact, InputFile } from "@renderism/core";
import { selectView, useAddress } from "@/lib/address";
import { api, fileUrl, saveFile } from "@/lib/client";
import { rememberLayout, type ShellLayout } from "@/lib/layout-prefs";
import { phaseTools, toolForKey, type PhaseKey, type Tool } from "@/lib/phases";
import { viewRenderState } from "@/lib/render-states";
import type { ProjectState } from "@/lib/state";
import { reduce, type Action, type ViewState } from "@/lib/store";
import { createUploads } from "@/lib/uploads";
import { LookCanvas } from "./canvas";
import { Chat, RunningJobMessage, type ChatState } from "./chat";
import { DeliverCanvas } from "./deliver";
import { DropTarget } from "./drop-target";
import { FileChoosers, type FileChoosersHandle } from "./file-choosers";
import { isModelFile, ModelCanvas, type ModelActions } from "./model-canvas";
import { Lightbox } from "./previews";
import { ProjectSettings } from "./project-form";
import { RenderCanvas } from "./render-canvas";
import { groupRenders, RenderViewer, type ViewerMode } from "./renders";
import { ToolRail } from "./tool-rail";
import { TopBar } from "./top-bar";
import { cx } from "./ui";
import { stateLine, viewRows, ViewsPanel } from "./views-panel";

const NO_RENDER_YET = "Available once a view has a render.";
const NO_SELECTED_RENDER = "Select a view that has a render first.";

/** Keys typed into a field, or pressed while a dialog is open, are not shortcuts. */
function isTypingOrInDialog(target: EventTarget | null) {
  if (document.querySelector("dialog[open]")) return true;
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable]") !== null);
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
  const projectId = initial.project.id;

  useEffect(() => {
    let source: EventSource | undefined;
    // Opened a moment after mounting: React mounts twice in development, and a stream opened on
    // the first mount would be closed again at once, leaving the server a connection to drop.
    const opening = setTimeout(() => {
      source = new EventSource(`/api/projects/${projectId}/events`);
      /** Events that arrive while the full state is on its way; applied after it, so the older read cannot undo them. */
      let held: Action[] | null = null;
      const release = () => {
        for (const action of held ?? []) dispatch(action);
        held = null;
      };
      // Events sent while the stream was down are gone, so every (re)connect reloads the full state.
      source.onopen = () => {
        dispatch({ type: "connection", connected: true });
        held = [];
        api<ProjectState>(`/api/projects/${projectId}/state`)
          .then((fresh) => dispatch({ type: "reset", state: fresh }))
          .catch(() => {})
          .finally(release);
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
  const adding = useSyncExternalStore(uploads.subscribe, () => uploads.snapshot().length > 0, () => false);
  const groups = useMemo(() => groupRenders(artifacts, inputs), [artifacts, inputs]);
  const views = useMemo(() => inputs.filter((input) => input.kind === "snapshot"), [inputs]);
  const references = useMemo(() => inputs.filter((input) => input.kind === "reference"), [inputs]);
  const previews = useMemo(() => artifacts.filter((artifact) => artifact.kind === "preview"), [artifacts]);
  // Job progress arrives many times a second; the panel only changes when a view's line of state does.
  const states = useMemo(() => views.map((view) => viewRenderState(view, artifacts, jobs)), [views, artifacts, jobs]);
  const linesKey = useMemo(() => states.map(stateLine).join("\n"), [states]);
  const rows = useMemo(() => viewRows(views, groups, linesKey.split("\n")), [views, groups, linesKey]);
  const selected = views.some((view) => view.id === viewId) ? viewId : null;
  const { messages, approvals, streaming, agent, cost } = state;
  const jobMessage = agent.running ? (jobs.find((job) => job.status === "running")?.message ?? "") : "";
  const chatState = useMemo((): ChatState => ({ project, messages, approvals, streaming, agent, cost }), [project, messages, approvals, streaming, agent, cost]);

  const selectedView = views.find((view) => view.id === selected);
  const selectedGroup = groups.find((group) => group.source === selectedView?.relPath);
  const compareGroup = selectedGroup ?? groups[0];

  const openImage = useCallback((relPath: string) => setOpened({ relPath, mode: "render" }), []);
  /** Opens a view on its own and selects it: until "One view" exists (#60), in the viewer, or the original without a render. */
  const openView = useCallback((view: InputFile, render: Artifact | null) => {
    selectView(view.id);
    setOpened({ relPath: render?.relPath ?? view.relPath, mode: "render" });
  }, []);
  const chosenOf = useCallback((view: InputFile) => groups.find((group) => group.source === view.relPath)?.chosen ?? null, [groups]);
  const openOneView = useCallback(() => {
    const view = selectedView ?? views[0];
    if (view) openView(view, chosenOf(view));
  }, [selectedView, views, openView, chosenOf]);
  const chooseInPanel = useMemo(() => {
    if (phase !== "render") return undefined;
    return (viewId: string) => {
      const view = views.find((candidate) => candidate.id === viewId);
      if (view) openView(view, chosenOf(view));
    };
  }, [phase, views, openView, chosenOf]);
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
      else if (tool.id === "compare" && compareGroup) setOpened({ relPath: compareGroup.chosen.relPath, mode: "compare" });
      else if (tool.id === "download" && selectedGroup) saveFile(fileUrl(projectId, selectedGroup.chosen.relPath));
    },
    [compareGroup, selectedGroup, projectId],
  );
  const unavailable = useMemo((): Partial<Record<string, string>> => ({
    ...(compareGroup ? {} : { compare: NO_RENDER_YET }),
    ...(selectedGroup ? {} : { download: NO_SELECTED_RENDER }),
  }), [compareGroup, selectedGroup]);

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

  const modelActions = useMemo((): ModelActions => {
    /** Runs a change; a failure is shown above the canvas. Resolves to whether it worked. */
    const call = (run: () => Promise<void>) => {
      setModelError("");
      return run().then(
        () => true,
        (error: unknown) => {
          setModelError(error instanceof Error ? error.message : String(error));
          return false;
        },
      );
    };
    return {
      open: openImage,
      remove: (input: InputFile) =>
        call(async () => {
          await api(`/api/inputs/${input.id}`, { method: "DELETE" });
          dispatch({ type: "input.deleted", inputId: input.id });
        }),
      useAsReference: (input: InputFile) =>
        void call(async () => {
          const { input: changed } = await api<{ input: InputFile }>(`/api/inputs/${input.id}`, { method: "PATCH", json: { kind: "reference" } });
          dispatch({ type: "input.created", input: changed });
        }),
      choose: () => choosers.current?.chooseViews(),
      chooseModelFile: () => choosers.current?.chooseModelFile(),
    };
  }, [openImage]);

  const nothingBrought = !adding && !inputs.some((input) => input.kind === "snapshot" || isModelFile(input));
  const empty = { model: nothingBrought, look: views.length === 0, render: views.length === 0, deliver: groups.length === 0 }[phase];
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
        <ViewsPanel projectId={projectId} rows={rows} selected={selected} open={viewsOpen} onToggle={toggleViews} hrefFor={hrefFor} onChoose={chooseInPanel} />

        <div className="relative flex min-w-0 flex-1">
          <main className={cx("min-w-0 flex-1 overflow-y-auto px-6 py-5", empty && "drafting-grid")}>
            {phase === "model" && <ModelCanvas project={project} inputs={inputs} previews={previews} uploads={uploads} actions={modelActions} error={modelError} />}
            {phase === "look" && (
              <LookCanvas
                project={project}
                views={views}
                references={references}
                hasRenders={groups.length > 0}
                agentRunning={state.agent.running}
                hrefFor={hrefFor}
                onOpenImage={openImage}
              />
            )}
            {phase === "render" && (
              <RenderCanvas
                projectId={projectId}
                views={views}
                artifacts={artifacts}
                jobs={jobs}
                states={states}
                onOpen={openView}
                onOneView={openOneView}
                hrefFor={hrefFor}
              />
            )}
            {phase === "deliver" && <DeliverCanvas projectId={projectId} groups={groups} onOpen={openImage} hrefFor={hrefFor} />}
          </main>
          {phase === "model" && <DropTarget onFiles={uploads.add} />}
        </div>
        <FileChoosers onChosen={uploads.add} ref={choosers} />

        {/* Hidden rather than removed, so a message being typed survives closing the column. */}
        <aside aria-label="Assistant" hidden={!assistantOpen} className="flex w-[360px] shrink-0 flex-col border-l border-line bg-surface">
          <RunningJobMessage value={jobMessage}>
            <Chat state={chatState} onOpenImage={openImage} />
          </RunningJobMessage>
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
