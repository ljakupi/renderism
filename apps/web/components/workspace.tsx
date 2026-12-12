"use client";

import { ArrowLeft, Settings2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useReducer, useState } from "react";
import { api, money } from "@/lib/client";
import type { ProjectState } from "@/lib/state";
import { reduce, type ViewState } from "@/lib/store";
import { Activity } from "./activity";
import { Brief } from "./brief";
import { Chat } from "./chat";
import { Lightbox, Previews } from "./previews";
import { ProjectSettings } from "./project-form";
import { groupRenders, Renders, RenderViewer } from "./renders";
import { UploadStep } from "./upload";
import { workflow } from "@/lib/workflow";
import { cx } from "./ui";

export function Workspace({ initial }: { initial: ProjectState }) {
  const [state, dispatch] = useReducer(reduce, { ...initial, streaming: {}, connected: true } satisfies ViewState);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The image shown at full size: any project image, by path. Renders open in the compare viewer. */
  const [opened, setOpened] = useState<string | null>(null);
  const projectId = initial.project.id;

  useEffect(() => {
    const source = new EventSource(`/api/projects/${projectId}/events`);
    // Events sent while the stream was down are gone, so every (re)connect reloads the full state.
    source.onopen = () => {
      dispatch({ type: "connection", connected: true });
      api<ProjectState>(`/api/projects/${projectId}/state`).then((fresh) => dispatch({ type: "reset", state: fresh })).catch(() => {});
    };
    source.onerror = () => dispatch({ type: "connection", connected: false });
    source.onmessage = (event) => dispatch(JSON.parse(event.data));
    return () => source.close();
  }, [projectId]);

  const { project, cost } = state;
  const { steps, current } = workflow(state);
  const renderGroups = groupRenders(state.artifacts, state.inputs);
  const openedGroup = opened ? renderGroups.find((g) => g.versions.some((v) => v.relPath === opened)) ?? null : null;
  const previews = state.artifacts.filter((a) => a.kind === "preview");
  const existing = project.startMode === "existing";
  const spentShare = cost.budgetUsd > 0 ? Math.min(1, cost.spentUsd / cost.budgetUsd) : 1;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line bg-surface px-4">
        <Link href="/" aria-label="All projects" className="rounded-md p-1.5 text-ink-soft hover:bg-sunken hover:text-ink">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-semibold leading-tight">{project.title}</h1>
          {project.buildingType && <p className="truncate text-xs leading-tight text-ink-faint">{project.buildingType}</p>}
        </div>

        <ol className="mx-auto hidden items-center gap-1 lg:flex" aria-label="Workflow stages">
          {steps.map((step, index) => (
            <li key={step.key} className="flex items-center gap-1">
              {index > 0 && <span className="h-px w-4 bg-line-strong" aria-hidden />}
              <span
                aria-current={index === current ? "step" : undefined}
                className={cx(
                  "rounded-full px-2.5 py-1 text-xs font-medium",
                  index === current ? "bg-accent text-white" : index < current ? "bg-accent-soft text-accent" : "text-ink-faint",
                )}
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>

        <div className="ml-auto flex items-center gap-3 lg:ml-0">
          {!state.connected && <span className="text-xs text-warn">Reconnecting…</span>}
          <div className="text-right" title="Spent so far on AI models, renders and video, out of this project's budget">
            <p className="font-mono text-xs tabular-nums text-ink">
              {money(cost.spentUsd)} <span className="text-ink-faint">of {money(cost.budgetUsd)}</span>
            </p>
            <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-sunken">
              <div className={cx("h-full rounded-full", spentShare > 0.9 ? "bg-bad" : spentShare > 0.7 ? "bg-warn" : "bg-accent")} style={{ width: `${spentShare * 100}%` }} />
            </div>
          </div>
          <button onClick={() => setSettingsOpen(true)} aria-label="Project settings" className="rounded-md p-1.5 text-ink-soft hover:bg-sunken hover:text-ink">
            <Settings2 className="size-4" />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="min-h-0 flex-1 space-y-8 overflow-y-auto p-6">
          <UploadStep project={project} inputs={state.inputs} hasRenders={renderGroups.length > 0} agentRunning={state.agent.running} onOpenImage={setOpened} />
          {(existing || renderGroups.length > 0 || project.briefScene || project.briefLook || project.briefViews) && (
            <>
              <Brief project={project} agentRunning={state.agent.running} />
              <Renders projectId={projectId} groups={renderGroups} onOpen={setOpened} />
            </>
          )}
          {(previews.length > 0 || project.startMode === "scratch") && <Previews projectId={projectId} artifacts={previews} onOpen={setOpened} />}
          <Activity jobs={state.jobs} />
        </main>
        <aside className="flex h-[55dvh] min-h-0 shrink-0 flex-col border-t border-line bg-surface lg:h-auto lg:w-[460px] lg:border-l lg:border-t-0">
          <Chat state={state} onOpenImage={setOpened} />
        </aside>
      </div>

      <ProjectSettings key={`${project.updatedAt}-${settingsOpen}`} project={project} open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Lightbox projectId={projectId} relPath={openedGroup ? null : opened} onClose={() => setOpened(null)} />
      <RenderViewer projectId={projectId} group={openedGroup} initial={openedGroup ? opened : null} onClose={() => setOpened(null)} />
    </div>
  );
}
