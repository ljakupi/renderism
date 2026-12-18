"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Artifact, InputFile, View, ViewGroup } from "@renderism/core";
import { MARK_SHAPES } from "@renderism/core/drawn-changes";
import { routeOf } from "@renderism/core/view-route";
import { navigate, useAddress, type Destination } from "@/lib/address";
import { api, downloadUrl, fileUrl, isTypingOrInDialog, saveFile, webOf } from "@/lib/client";
import { deliveryRows, fourKInProgress } from "@/lib/deliver";
import { useFollowNewRender } from "@/lib/follow-new-render";
import { rememberLayout, type ShellLayout } from "@/lib/layout-prefs";
import { useLive, useLiveProject } from "@/lib/live";
import { phaseTools, toolForKey, type PhaseKey, type Tool } from "@/lib/phases";
import { approvalCount, rejectedOnlyCount, shownRender, viewRenders, viewReviewState, type ReviewState } from "@/lib/render-states";
import type { ProjectState } from "@/lib/state";
import { sameButProgress } from "@/lib/store";
import { movedOrder, orderedUploads } from "@/lib/shot-list";
import { createUploads } from "@/lib/uploads";
import { Chat, type ChatAbout } from "./chat";
import { DeliverCanvas } from "./deliver";
import { DropTarget } from "./drop-target";
import { FileChoosers, type FileChoosersHandle } from "./file-choosers";
import type { DrawControls } from "./draw-canvas";
import { LiveProject } from "./live-project";
import { LookCanvas } from "./look-canvas";
import { isModelFile, ModelCanvas, type ModelActions } from "./model-canvas";
import { Lightbox } from "./previews";
import { ProjectSettings } from "./project-form";
import type { OneViewEntry } from "./one-view";
import { OneViewOnDemand, useOneViewAhead } from "./one-view-on-demand";
import type { ReferenceActions } from "./references";
import { RenderCanvas } from "./render-canvas";
import { groupRenders } from "./renders";
import { ToolRail } from "./tool-rail";
import { TopBar } from "./top-bar";
import { cx } from "./ui";
import type { ZoomControls } from "./view-frame";
import { panelRows, stateLine, viewRows, ViewsPanel, type ShotListActions } from "./views-panel";

const NO_RENDER_YET = "Available once a view has a render.";
const NO_SELECTED_RENDER = "Select a view that has a render first.";
const NO_RENDER_HERE = "This view has no render yet.";
const REJECTED_ONLY = "Show a rejected attempt of this view first.";
const ONE_VIEW_ONLY = "Open a view on its own to zoom.";
const NOTHING_TO_UNDO = "Nothing to undo.";
const ZOOM_TOOLS = ["zoom-in", "zoom-out", "fit"] as const;

/**
 * The selected view as the address holds it at this moment. Choosing a row writes the address at
 * once and React's copy of it follows a render later, so a key pressed right after the click must
 * read the address itself.
 */
const selectedInAddress = () => new URLSearchParams(window.location.search).get("view");

/** The address of a view shown on its own in Render, at its chosen version. */
function oneViewOf(view: InputFile, artifacts: readonly Artifact[], render?: Artifact | null): Destination {
  const { renders, version } = viewRenders(view, artifacts);
  const number = render ? renders.findIndex((candidate) => candidate.id === render.id) + 1 : version;
  return { phase: "render", view: view.id, one: true, version: number > 0 ? number : null };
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

/** Drawing on a view: most visits do not need it, so its code is loaded when a view is first opened for it. */
const DrawCanvas = dynamic(() => import("./draw-canvas").then((module) => module.DrawCanvas));

type Props = { initial: ProjectState; fallbackPhase: PhaseKey; layout: ShellLayout };

/**
 * A project's screen: the top bar with the phases, the tool rail and the views panel on the left,
 * the phase's canvas and the assistant on the right. The phase and the selected view live in the
 * address; changing them, or opening and closing panels, keeps the one event stream and the state.
 */
export function Workspace({ initial, ...screen }: Props) {
  return (
    <LiveProject initial={initial}>
      <ProjectScreen projectId={initial.project.id} {...screen} />
    </LiveProject>
  );
}

function ProjectScreen({ projectId, fallbackPhase, layout }: Omit<Props, "initial"> & { projectId: string }) {
  const { phase, viewId, oneView, drawing, version: addressVersion, hrefFor } = useAddress(fallbackPhase);
  const [viewsOpen, setViewsOpen] = useState(layout.viewsOpen);
  const [assistantOpen, setAssistantOpen] = useState(layout.assistantOpen);
  const [mode, setMode] = useState("select");
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The image shown at full size in a dialog, by path: an original or a scene preview. Renders open in One view. */
  const [lightbox, setLightbox] = useState<string | null>(null);
  /** Whether One view compares the render with the original; like a tool, it stays on until turned off. */
  const [compare, setCompare] = useState(false);
  const zoom = useRef<ZoomControls | null>(null);
  const drawControls = useRef<DrawControls | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  /** Failures before this moment are not listed in the running indicator. */
  const [failuresSince, setFailuresSince] = useState(() => Date.now());
  const choosers = useRef<FileChoosersHandle>(null);
  const [modelError, setModelError] = useState("");
  const [lookError, setLookError] = useState("");
  const [listError, setListError] = useState("");

  const { dispatch } = useLiveProject();
  const project = useLive((state) => state.project);
  const inputs = useLive((state) => state.inputs);
  const artifacts = useLive((state) => state.artifacts);
  const shotList = useLive((state) => state.views);
  // What shows how far a job has come reads that itself (a tile, the running indicator, the assistant's status line).
  const jobs = useLive((state) => state.jobs, sameButProgress);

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
  // The views of the design, in the order of the shot list, and each one's place in it by its upload.
  const views = useMemo(() => orderedUploads(inputs, shotList), [inputs, shotList]);
  const listed = useMemo(() => new Map(shotList.flatMap((view): [string, View][] => (view.inputId ? [[view.inputId, view]] : []))), [shotList]);
  const references = useMemo(() => inputs.filter((input) => input.kind === "reference"), [inputs]);
  const previews = useMemo(() => artifacts.filter((artifact) => artifact.kind === "preview"), [artifacts]);
  // Job progress arrives many times a second; the panel only changes when a view's line of state does.
  const states = useMemo(
    () =>
      views.map((view) => {
        const place = listed.get(view.id);
        return viewReviewState({ relPath: view.relPath, review: place?.review ?? null, reviewNote: place?.reviewNote ?? "" }, artifacts, jobs);
      }),
    [views, listed, artifacts, jobs],
  );
  // Render shows the views of uploaded images only: a view of the model has nothing to approve there yet.
  const approval = useMemo(() => approvalCount(shotList.filter((view) => routeOf(view) === "image")), [shotList]);
  const rejectedOnly = useMemo(() => views.map((view) => rejectedOnlyCount(viewRenders(view, artifacts))), [views, artifacts]);
  const rejectedKept = rejectedOnly.some((count) => count > 0);
  const linesKey = useMemo(() => states.map((state, index) => stateLine(state, rejectedOnly[index] ?? 0)).join("\n"), [states, rejectedOnly]);
  // Look needs only where each view stands, not its progress.
  const keysKey = states.map((state) => state.key).join("\n");
  const stateKeys = useMemo(() => states.map(({ key }) => ({ key })), [keysKey]);
  const imageRows = useMemo(() => viewRows(views, groups, linesKey.split("\n"), listed), [views, groups, linesKey, listed]);
  const rows = useMemo(() => panelRows(shotList, imageRows), [shotList, imageRows]);
  const selected = views.some((view) => view.id === viewId) ? viewId : null;
  // A view of the model can be selected in the panel, but has no render to open yet.
  const modelViewIds = useMemo(() => new Set(shotList.filter((view) => routeOf(view) === "model").map((view) => view.id)), [shotList]);
  const selectedModelView = viewId !== null && modelViewIds.has(viewId) ? viewId : null;
  const delivery = useMemo(() => deliveryRows(groups, shotList), [groups, shotList]);
  // Job progress arrives many times a second; Deliver only changes when the set of 4K files being made does.
  const fourKKey = fourKInProgress(jobs).join("\n");
  const fourKMaking = useMemo(() => new Set(fourKKey ? fourKKey.split("\n") : []), [fourKKey]);
  const notRendered = useMemo(() => imageRows.filter((row) => !groups.some((group) => group.source === row.relPath)), [imageRows, groups]);

  const selectedView = views.find((view) => view.id === selected);
  // Drawing on the selected view, in Model; its tools then take the place of Model's.
  const drawOn = phase === "model" && drawing ? selectedView : undefined;
  const drawPlace = drawOn && listed.get(drawOn.id);
  const isDrawing = drawPlace !== undefined;
  const tools = phaseTools(phase, isDrawing);
  // A mode of other tools (a shape, after leaving the drawing) is not one here.
  const modeHere = tools.some((tool) => tool.id === mode) ? mode : "select";
  const selectedGroup = groups.find((group) => group.source === selectedView?.relPath);
  const compareGroup = selectedGroup ?? groups[0];

  // One view: the selected view, or else the first, on its own.
  const oneViewView = phase === "render" && oneView && !selectedModelView ? (selectedView ?? views[0]) : undefined;
  const oneViewIndex = oneViewView ? views.indexOf(oneViewView) : -1;
  // A render's progress gives every view a new state object; One view, its strip and the chat
  // change only when the state itself does, or the view's renders.
  const stateKey = JSON.stringify(states[oneViewIndex] ?? null);
  // Taken anew only when what it says changes; an object with the same content may stay in its place.
  const oneViewState = useMemo((): ReviewState | null => states[oneViewIndex] ?? null, [stateKey]);
  const oneViewPlace = oneViewView ? listed.get(oneViewView.id) : undefined;
  const oneViewName = oneViewPlace?.name;
  const oneViewListId = oneViewPlace?.id ?? null;
  const oneViewRenders = useMemo(() => (oneViewView ? viewRenders(oneViewView, artifacts) : null), [oneViewView, artifacts]);
  const oneViewEntry = useMemo((): OneViewEntry | null => {
    if (!oneViewView || !oneViewState || !oneViewRenders) return null;
    return { view: oneViewView, listId: oneViewListId, name: oneViewName ?? oneViewView.filename, state: oneViewState, ...oneViewRenders };
  }, [oneViewView, oneViewListId, oneViewName, oneViewState, oneViewRenders]);
  // A new render that becomes the chosen one takes the place of the chosen version the user was
  // looking at; a user looking at another version on purpose stays on it.
  const { version, followed } = useFollowNewRender(oneViewView?.id ?? null, oneViewRenders, addressVersion);
  const shown = oneViewEntry ? shownRender(oneViewEntry, version) : null;

  useOneViewAhead(phase === "render");

  // Read when a view is opened, so the handlers given to every tile stay the same while renders arrive.
  const latestArtifacts = useRef(artifacts);
  const latestViews = useRef(views);
  useEffect(() => {
    latestArtifacts.current = artifacts;
    latestViews.current = views;
  }, [artifacts, views]);
  /** Opens a view on its own (One view) and selects it, at the version given or else its chosen one. */
  const openView = useCallback((view: InputFile, render: Artifact | null) => navigate(oneViewOf(view, latestArtifacts.current, render)), []);
  /** An image chosen elsewhere (the transcript, Model): a render opens in One view, anything else in a dialog. */
  const openImage = useCallback(
    (relPath: string) => {
      const render = latestArtifacts.current.find((artifact) => artifact.kind === "render" && artifact.relPath === relPath);
      const view = render && latestViews.current.find((candidate) => candidate.relPath === render.meta.source);
      if (render && view) openView(view, render);
      else setLightbox(relPath);
    },
    [openView],
  );
  const openOneView = useCallback(() => {
    const view = selectedView ?? views[0];
    if (view) openView(view, null);
  }, [selectedView, views, openView]);
  const moveView = useCallback(
    (step: -1 | 1) => {
      const next = views[oneViewIndex + step];
      if (next) navigate(oneViewOf(next, latestArtifacts.current), { replace: true });
    },
    [views, oneViewIndex],
  );
  // In Render a view chosen in the panel opens on its own, at its chosen version; elsewhere it is selected.
  const viewHref = useCallback(
    (id: string) => hrefFor(phase === "render" ? { phase, view: id, one: !modelViewIds.has(id), version: null } : { view: id }),
    [phase, hrefFor, modelViewIds],
  );
  const aboutView = oneViewEntry?.name;
  const aboutVersion = oneViewEntry && shown ? oneViewEntry.renders.indexOf(shown) + 1 : 0;
  const aboutRender = shown?.relPath;
  const about = useMemo(
    (): ChatAbout | null => (aboutView && aboutRender ? { view: aboutView, version: aboutVersion, render: aboutRender } : null),
    [aboutView, aboutVersion, aboutRender],
  );
  const toggleViews = useCallback(() => {
    setViewsOpen((open) => {
      rememberLayout("viewsOpen", !open);
      return !open;
    });
  }, []);
  const openAssistant = useCallback(() => {
    rememberLayout("assistantOpen", true);
    setAssistantOpen(true);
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
      else if (tool.id === "compare" && oneViewEntry) setCompare((on) => !on);
      else if (tool.id === "compare" && compareGroup) {
        const view = views.find((candidate) => candidate.relPath === compareGroup.source);
        if (view) {
          setCompare(true);
          openView(view, compareGroup.chosen);
        }
      } else if (tool.id === "undo") drawControls.current?.undo();
      else if (tool.id === "zoom-in") zoom.current?.zoomIn();
      else if (tool.id === "zoom-out") zoom.current?.zoomOut();
      else if (tool.id === "fit") zoom.current?.fit();
      else if (tool.id === "download" && phase === "deliver") {
        // Deliver saves the selected row under its readable name; never its 4K file.
        const viewId = selectedInAddress();
        const row = delivery.find((candidate) => candidate.view?.inputId === viewId);
        if (row) saveFile(fileUrl(projectId, webOf(row.group.chosen)), row.name);
      } else if (tool.id === "download") {
        const render = oneViewEntry ? shown : selectedGroup?.chosen;
        if (render) saveFile(downloadUrl(projectId, render.relPath));
      }
    },
    [oneViewEntry, shown, compareGroup, selectedGroup, views, openView, projectId, phase, delivery],
  );
  const unavailable = useMemo((): Partial<Record<string, string>> => {
    if (isDrawing) return canUndo ? {} : { undo: NOTHING_TO_UNDO };
    if (oneViewEntry) {
      const why = rejectedOnlyCount(oneViewEntry) > 0 ? REJECTED_ONLY : NO_RENDER_HERE;
      return shown ? {} : { compare: why, download: why };
    }
    return {
      ...(compareGroup ? {} : { compare: NO_RENDER_YET }),
      ...(selectedGroup ? {} : { download: NO_SELECTED_RENDER }),
      ...Object.fromEntries(ZOOM_TOOLS.map((id) => [id, ONE_VIEW_ONLY])),
    };
  }, [oneViewEntry, shown, compareGroup, selectedGroup, isDrawing, canUndo]);
  // Compare is a switch only in One view; in All views it opens a view, comparing.
  const comparable = oneViewEntry !== null && shown !== null;
  const railOn = useMemo(() => (comparable ? { compare } : {}), [comparable, compare]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTypingOrInDialog(event.target)) return;
      const tool = toolForKey(phase, event.key, isDrawing);
      if (!tool) return;
      // Deliver's download depends on the selection only, which is read from the address (above).
      const deliverDownload = phase === "deliver" && tool.id === "download";
      if (deliverDownload ? !delivery.some((row) => row.view?.inputId === selectedInAddress()) : unavailable[tool.id]) return;
      event.preventDefault();
      applyTool(tool);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, isDrawing, applyTool, unavailable, delivery]);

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
      draw: (input: InputFile) => navigate({ phase: "model", view: input.id, draw: true }),
      choose: () => choosers.current?.chooseViews(),
      chooseModelFile: () => choosers.current?.chooseModelFile(),
    };
  }, [openImage, removeInput]);

  // Changes to the shot list: the answer is put in the page at once; the event that follows says the same.
  const latestList = useRef(shotList);
  useEffect(() => {
    latestList.current = shotList;
  }, [shotList]);
  // New orders are sent one after another: two requests in flight could arrive in the other order
  // and leave the first move stored last.
  const orderSent = useRef<Promise<unknown>>(Promise.resolve());
  const listActions = useMemo((): ShotListActions => {
    const call = changer(setListError);
    const patch = (listId: string, json: { name?: string; group?: ViewGroup; included?: boolean }) =>
      call(async () => {
        const { view } = await api<{ view: View }>(`/api/views/${listId}`, { method: "PATCH", json });
        dispatch({ type: "views.updated", views: latestList.current.map((candidate) => (candidate.id === view.id ? view : candidate)) });
      });
    return {
      rename: (listId, name) => patch(listId, { name }),
      setGroup: (listId, group) => void patch(listId, { group }),
      setIncluded: (listId, included) => void patch(listId, { included }),
      move: (listId, step) => {
        const before = latestList.current;
        const order = movedOrder(before, listId, step);
        if (!order) return;
        // Shown at once, and the next move starts from it, so quick clicks each move the view a place.
        const byId = new Map(before.map((view) => [view.id, view]));
        const moved = order.flatMap((id) => byId.get(id) ?? []);
        latestList.current = moved;
        dispatch({ type: "views.updated", views: moved });
        const sent = orderSent.current.then(() =>
          call(async () => {
            await api(`/api/projects/${projectId}/views`, { method: "PATCH", json: { order } });
          }),
        );
        orderSent.current = sent;
        void sent.then((stored) => {
          if (stored || latestList.current !== moved) return;
          latestList.current = before;
          dispatch({ type: "views.updated", views: before });
        });
      },
    };
  }, [projectId]);

  const lookActions = useMemo((): ReferenceActions => {
    const call = changer(setLookError);
    return { open: openImage, remove: (input: InputFile) => call(() => removeInput(input)), choose: () => choosers.current?.chooseReferences() };
  }, [openImage, removeInput]);

  const nothingBrought = !adding && modelViewIds.size === 0 && !inputs.some((input) => input.kind === "snapshot" || isModelFile(input));
  // Look shows the reference photos whether or not there are views, and Model the scene previews of a
  // project that started from scratch; the grid is never behind an image.
  const empty = { model: nothingBrought && previews.length === 0, look: views.length === 0 && references.length === 0 && !referencesAdding, render: views.length === 0, deliver: groups.length === 0 }[phase];

  return (
    <div className="flex h-dvh flex-col">
      <TopBar
        project={project}
        phase={phase}
        hrefFor={hrefFor}
        failuresSince={failuresSince}
        onClearFailures={clearFailures}
        onOpenSettings={openSettings}
      />

      <div className="flex min-h-0 flex-1">
        <ToolRail tools={tools} mode={modeHere} assistantOpen={assistantOpen} on={railOn} unavailable={unavailable} onUse={applyTool} />
        <ViewsPanel projectId={projectId} rows={rows} selected={oneViewView?.id ?? selected ?? selectedModelView} open={viewsOpen} onToggle={toggleViews} hrefFor={hrefFor} viewHref={viewHref} actions={listActions} error={listError} />

        <div className="relative flex min-w-0 flex-1">
          <main className={cx("min-w-0 flex-1 overflow-y-auto px-6 py-5", empty && "drafting-grid", (oneViewEntry || isDrawing) && "flex flex-col")}>
            {drawOn && drawPlace && (
              <DrawCanvas
                key={drawPlace.id}
                projectId={projectId}
                view={drawOn}
                place={drawPlace}
                tool={MARK_SHAPES.find((shape) => shape === modeHere) ?? null}
                controls={drawControls}
                onCanUndo={setCanUndo}
                onAsked={openAssistant}
              />
            )}
            {phase === "model" && !isDrawing && <ModelCanvas project={project} inputs={inputs} views={views} listed={listed} previews={previews} uploads={uploads} actions={modelActions} error={modelError} />}
            {phase === "look" && (
              <LookCanvas
                project={project}
                views={views}
                listed={listed}
                states={stateKeys}
                onSortView={listActions.setGroup}
                references={references}
                groups={groups}
                uploads={uploads}
                actions={lookActions}
                error={lookError}
                hrefFor={hrefFor}
              />
            )}
            {oneViewEntry && <OneViewOnDemand projectId={projectId} entry={oneViewEntry} version={version} followed={followed} compare={compare} controls={zoom} onMoveView={moveView} />}
            {phase === "render" && !oneViewEntry && (
              <RenderCanvas
                projectId={projectId}
                views={views}
                listed={listed}
                artifacts={artifacts}
                jobs={jobs}
                states={states}
                approval={approval}
                onOpen={openView}
                onOneView={openOneView}
                hrefFor={hrefFor}
              />
            )}
            {phase === "deliver" && <DeliverCanvas projectId={projectId} rows={delivery} notRendered={notRendered} rejectedKept={rejectedKept} selected={selected} inProgress={fourKMaking} hrefFor={hrefFor} />}
          </main>
          {phase === "model" && <DropTarget onFiles={uploads.add} label="Drop to add to your design" />}
          {phase === "look" && <DropTarget onFiles={addReferences} label="Drop to add as reference photos" />}
        </div>
        <FileChoosers onChosen={uploads.add} onReferencesChosen={addReferences} ref={choosers} />

        {/* Hidden rather than removed, so a message being typed survives closing the column. */}
        <aside aria-label="Assistant" data-own-arrow-keys hidden={!assistantOpen} className="flex w-[360px] shrink-0 flex-col border-l border-line bg-surface">
          <Chat about={about} onOpenImage={openImage} />
        </aside>
      </div>

      <ProjectSettings key={`${project.updatedAt}-${settingsOpen}`} project={project} open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Lightbox
        projectId={projectId}
        relPath={lightbox}
        view={lightbox ? inputs.find((input) => input.relPath === lightbox) : undefined}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
