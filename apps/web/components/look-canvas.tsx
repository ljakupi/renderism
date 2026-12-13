"use client";

import { Sparkles } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { InputFile, Project } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { api, count, fileUrl, money, thumbUrl } from "@/lib/client";
import { FIRST_RENDERS_USD_PER_VIEW, lookSummary, rendersToJudge, type RenderedView } from "@/lib/look";
import type { Uploads } from "@/lib/uploads";
import { BriefDialog } from "./brief-dialog";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { ReferencePhotos, type ReferenceActions } from "./references";
import { webOf, type RenderGroup } from "./renders";
import { Button, ErrorNote } from "./ui";

type Props = {
  project: Project;
  views: InputFile[];
  references: InputFile[];
  groups: RenderGroup[];
  uploads: Uploads;
  actions: ReferenceActions;
  /** What went wrong with the last change to the reference photos, in one sentence. */
  error: string;
  agentRunning: boolean;
  hrefFor: (to: Destination) => string;
};

/**
 * Look: on the left what the user gives (the reference photos, the look in a line), on the right
 * what comes back (the renders to judge the look on, or the action that starts the first renders).
 * Choices, approving a look and the outside and inside looks are added to these columns by their issues.
 */
export const LookCanvas = memo(function LookCanvas({ project, views, references, groups, uploads, actions, error, agentRunning, hrefFor }: Props) {
  const hasBrief = Boolean(project.briefLook || project.briefScene || project.briefViews);
  // Every view that has a render; renders of a view that was removed or turned into a reference photo are left out.
  const rendered = useMemo(() => rendersToJudge(views, groups, Infinity), [views, groups]);
  return (
    <>
      <PhaseHeader title="Look" lead="How the renders look: the light, the materials and the mood, the same in every view." />
      {error && <div className="mb-4"><ErrorNote>{error}</ErrorNote></div>}
      <div className="@container">
        <div className="grid items-start gap-x-6 gap-y-8 @min-[540px]:grid-cols-2">
          <div className="min-w-0 space-y-8">
            <ReferencePhotos projectId={project.id} references={references} uploads={uploads} actions={actions} />
            {hasBrief && <LookInALine project={project} agentRunning={agentRunning} />}
          </div>
          <div className="min-w-0">
            {views.length === 0 ? (
              <EmptyPhase
                holds="Look will hold the look of your renders in a line, and the first renders to judge it on."
                next="Add the views of your design in Model first, then start the first renders here."
                action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views in Model</PhaseLink>}
              />
            ) : rendered.length === 0 ? (
              <StartRenders projectId={project.id} views={views.length} references={references.length} agentRunning={agentRunning} />
            ) : (
              <RendersToJudge projectId={project.id} rendered={rendered} hrefFor={hrefFor} />
            )}
          </div>
        </div>
      </div>
    </>
  );
});

/** The look in one or two sentences, and the whole brief in a dialog. */
function LookInALine({ project, agentRunning }: { project: Project; agentRunning: boolean }) {
  const [open, setOpen] = useState(false);
  // A saved brief is shown at once; the stored one takes over when its event arrives.
  const [saved, setSaved] = useState<Project | null>(null);
  const shown = saved && saved.updatedAt > project.updatedAt ? saved : project;
  const summary = lookSummary(shown.briefLook);
  return (
    <section>
      <h3 className="text-[15px] font-semibold">The look</h3>
      {summary && <p className="mt-1.5 max-w-[65ch] text-[14px] leading-relaxed text-ink">{summary}</p>}
      <button type="button" onClick={() => setOpen(true)} className="mt-1.5 rounded-lg text-[13px] font-medium text-accent hover:text-accent-deep">
        Read the brief
      </button>
      <BriefDialog project={shown} agentRunning={agentRunning} open={open} onClose={() => setOpen(false)} onSaved={setSaved} />
    </section>
  );
}

type StartProps = { projectId: string; views: number; references: number; agentRunning: boolean };

/** The action that starts the first renders: the page's one primary button, with what it costs. */
function StartRenders({ projectId, views, references, agentRunning }: StartProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setError("");
    setStarting(true);
    const text = `Make photoreal renders of ${views === 1 ? "my uploaded view" : `my ${views} uploaded views`}${references ? ", in the style of my reference images" : ""}.`;
    await api(`/api/projects/${projectId}/chat`, { method: "POST", json: { text } }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    setStarting(false);
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-surface px-4 py-3.5">
        <p className="text-[14px] text-ink">
          {count(views, "view", "views")}
          {references ? ` and ${count(references, "reference photo", "reference photos")}` : ""} ready.
        </p>
        <p className="mt-1 text-[13px] text-ink-soft">The assistant studies them, settles one look for all of them and renders each view.</p>
        <Button variant="primary" className="mt-3" busy={starting} disabled={agentRunning} onClick={start}>
          {!starting && <Sparkles className="size-4" aria-hidden />}
          <span>
            Create renders · about <span className="figures">{money(views * FIRST_RENDERS_USD_PER_VIEW)}</span>
          </span>
        </Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

/** How many renders the look is judged on. */
const TO_JUDGE = 2;

type JudgeProps = { projectId: string; rendered: RenderedView<InputFile, RenderGroup>[]; hrefFor: (to: Destination) => string };

/** The first two views that have a render, each with its chosen version; one opens that view in Render. */
function RendersToJudge({ projectId, rendered, hrefFor }: JudgeProps) {
  const picked = rendered.slice(0, TO_JUDGE);
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useImageWidth(list);
  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="look-renders-heading" className="text-[15px] font-semibold">Renders</h3>
        <p className="text-[13px] text-ink-soft">Judge the look on these</p>
      </div>
      <ul ref={list} aria-labelledby="look-renders-heading" className="space-y-3">
        {picked.map(({ view, group, version }) => (
          <li key={view.id}>
            <RenderCard projectId={projectId} group={group} version={version} href={hrefFor({ phase: "render", view: view.id })} imageWidth={imageWidth} />
          </li>
        ))}
      </ul>
      {rendered.length > picked.length && (
        <p className="mt-3">
          <PhaseLink href={hrefFor({ phase: "render" })}>All {count(rendered.length, "rendered view", "rendered views")} in Render</PhaseLink>
        </p>
      )}
    </section>
  );
}

/** The card's border and padding on each side, around its image. */
const CARD_INSET = 7;

/**
 * The width in CSS pixels of a card's image, measured before the first paint and again when the
 * column changes width, so the browser picks the smallest file that is sharp enough. Null until
 * then: the images load nothing yet, and their boxes already stand.
 */
function useImageWidth(list: RefObject<HTMLUListElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width) - 2 * CARD_INSET);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
  return width;
}

type CardProps = { projectId: string; group: RenderGroup; version: number; href: string; imageWidth: number | null };

function RenderCard({ projectId, group, version, href, imageWidth }: CardProps) {
  const { chosen } = group;
  const width = Number(chosen.meta.width) || 16;
  const height = Number(chosen.meta.height) || 9;
  // The two thumbnails, then the browser copy for a column wider than they serve.
  const sources = [
    `${thumbUrl(projectId, "tile", chosen.relPath)} 400w`,
    `${thumbUrl(projectId, "tile-large", chosen.relPath)} 600w`,
    ...(width > 600 ? [`${fileUrl(projectId, webOf(chosen))} ${width}w`] : []),
  ].join(", ");
  return (
    <a href={href} onClick={followInPlace} className="block rounded-2xl border border-line bg-surface p-1.5 transition-colors hover:border-line-strong">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        loading="eager"
        decoding="async"
        sizes={imageWidth === null ? undefined : `${imageWidth}px`}
        srcSet={imageWidth === null ? undefined : sources}
        src={imageWidth === null ? undefined : thumbUrl(projectId, "tile", chosen.relPath)}
        alt=""
        width={width}
        height={height}
        className="block h-auto w-full rounded-md bg-sunken"
        style={{ aspectRatio: `${width} / ${height}` }}
      />
      <span className="flex items-baseline gap-2 px-1.5 pb-0.5 pt-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink" title={group.title}>{group.title}</span>{" "}
        <span className="figures shrink-0 text-xs text-ink-faint">Version {version}</span>
      </span>
    </a>
  );
}
