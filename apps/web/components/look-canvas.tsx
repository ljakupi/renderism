"use client";

import { CircleAlert } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import type { InputFile, Project, View, ViewGroup } from "@renderism/core";
import { estimateFrom } from "@renderism/core/estimates";
import { followInPlace, type Destination } from "@/lib/address";
import { api, count, fileUrl, thumbUrl, webOf } from "@/lib/client";
import { useItemImageWidth } from "@/lib/image-width";
import { useLive } from "@/lib/live";
import { lookSummary, rendersToJudge, type RenderedView } from "@/lib/look";
import { renderCoverage, withoutRenderFilter, type RenderCoverage, type RenderStateKey, type WithoutRender } from "@/lib/render-states";
import { groupLabel, groupRun, hasBothGroups, viewName } from "@/lib/shot-list";
import { estimateBasis, estimateRange } from "@/lib/spending";
import type { Uploads } from "@/lib/uploads";
import { BriefDialog } from "./brief-dialog";
import { GroupChoices } from "./group-choice";
import { Coverage, EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { ReferencePhotos, type ReferenceActions } from "./references";
import type { RenderGroup } from "./renders";
import { Button, cx, ErrorNote } from "./ui";

type Props = {
  project: Project;
  /** The views of the design, in the order of the shot list, and each one's place in it by its upload. */
  views: InputFile[];
  listed: ReadonlyMap<string, View>;
  /** Where each view stands (the key of its `viewReviewState`), `states[i]` for `views[i]`. */
  states: readonly { key: RenderStateKey }[];
  /** Mark a view of the shot list (by its id there) as outside or inside. */
  onSortView: (listId: string, group: ViewGroup) => void;
  references: InputFile[];
  groups: RenderGroup[];
  uploads: Uploads;
  actions: ReferenceActions;
  /** What went wrong with the last change to the reference photos, in one sentence. */
  error: string;
  hrefFor: (to: Destination) => string;
};

/**
 * Look: on the left what the user gives (the reference photos, the look in a line), on the right
 * what comes back (the renders to judge the look on, or the action that starts the first renders).
 * Choices, approving a look and the outside and inside looks are added to these columns by their issues.
 */
export const LookCanvas = memo(function LookCanvas({ project, views: allViews, listed, states, onSortView, references, groups, uploads, actions, error, hrefFor }: Props) {
  const agentRunning = useLive((state) => state.agent.running);
  const hasBrief = Boolean(project.briefLook || project.briefScene || project.briefViews);
  // Each view with its place in the shot list; a view whose place has not arrived yet counts as included and not sorted.
  const places = useMemo(
    () => allViews.map((view) => {
      const place = listed.get(view.id);
      return { view, listId: place?.id ?? null, name: viewName(view, place), group: place?.group ?? null, included: place?.included ?? true };
    }),
    [allViews, listed],
  );
  // With outside and inside views, Look is about one group at a time; neither waits for the other.
  const both = hasBothGroups(places);
  const [chosenGroup, setChosenGroup] = useState<ViewGroup>("exterior");
  const group = both ? chosenGroup : null;
  const run = useMemo(() => groupRun(places, group), [places, group]);
  const views = useMemo(() => (group ? places.filter((place) => place.group === group).map((place) => place.view) : allViews), [places, allViews, group]);
  // Every view that has a render; renders of a view that was removed or turned into a reference photo are left out.
  const rendered = useMemo(() => rendersToJudge(views, groups, Infinity), [views, groups]);
  const coverage = useMemo(() => renderCoverage(views, groups.flatMap((entry) => entry.versions)), [views, groups]);
  // Where the views of the group without a render are listed in Render.
  const without = useMemo(() => {
    const shown = group ? states.filter((_, index) => places[index]?.group === group) : states;
    const filter = withoutRenderFilter(shown);
    return filter && { filter, href: hrefFor({ phase: "render", filter }) };
  }, [states, places, group, hrefFor]);
  return (
    <>
      <PhaseHeader
        title="Look"
        lead="How the renders look: the light, the materials and the mood, the same in every view."
        actions={both ? <GroupSwitch group={chosenGroup} onChange={setChosenGroup} /> : undefined}
      />
      {error && <div className="mb-4"><ErrorNote>{error}</ErrorNote></div>}
      <div className="@container">
        {/*
          Two columns: the look and the references on the left, what comes back on the right. Stacked
          on a narrow canvas, the look and what comes back come first, so a long list of reference
          photos never pushes them out of sight. Each part keeps its own space below it, so a part
          that is absent leaves no gap.
        */}
        <div className="grid items-start gap-x-6 [grid-template-areas:'look'_'back'_'references'] @min-[540px]:grid-cols-2 @min-[540px]:grid-rows-[auto_1fr] @min-[540px]:[grid-template-areas:'look_back'_'references_back']">
          {hasBrief && (
            <div className="mb-8 min-w-0 [grid-area:look]">
              <LookInALine project={project} agentRunning={agentRunning} />
            </div>
          )}
          <div className="min-w-0 [grid-area:references]">
            <ReferencePhotos projectId={project.id} references={references} uploads={uploads} actions={actions} />
          </div>
          <div className="mb-8 min-w-0 [grid-area:back] @min-[540px]:mb-0">
            {views.length === 0 ? (
              <EmptyPhase
                holds="Look will hold the look of your renders in a line, and the first renders to judge it on."
                next="Add images of your design in Model first, then start the first renders here. Views of the model cannot be rendered yet."
                action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views in Model</PhaseLink>}
              />
            ) : rendered.length === 0 && run.unsorted.length > 0 ? (
              <SortFirst unsorted={run.unsorted} onSortView={onSortView} />
            ) : rendered.length === 0 ? (
              <StartRenders projectId={project.id} views={run.views.length} group={group} references={references.length} agentRunning={agentRunning} />
            ) : (
              <RendersToJudge projectId={project.id} rendered={rendered} coverage={coverage} without={without} hrefFor={hrefFor} />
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
      {summary ? (
        <p className="mt-1.5 max-w-[65ch] text-[14px] leading-relaxed text-ink">{summary}</p>
      ) : (
        <p className="mt-1.5 text-[13px] text-ink-soft">No look is written yet. The brief holds the building and the views so far.</p>
      )}
      <button type="button" onClick={() => setOpen(true)} className="mt-1.5 rounded-lg text-[13px] font-medium text-accent hover:text-accent-deep">
        Read the brief
      </button>
      <BriefDialog project={shown} agentRunning={agentRunning} open={open} onClose={() => setOpen(false)} onSaved={setSaved} />
    </section>
  );
}

type Unsorted = { listId: string | null; name: string; group: ViewGroup | null };

/**
 * With outside and inside views, each group gets its own look and its own renders, so a view that
 * is neither yet must be marked before either group's renders can start.
 */
function SortFirst({ unsorted, onSortView }: { unsorted: Unsorted[]; onSortView: (listId: string, group: ViewGroup) => void }) {
  return (
    <section aria-labelledby="sort-first-heading" className="rounded-2xl border border-line bg-surface px-4 py-3.5">
      <h3 id="sort-first-heading" className="text-[14px] text-ink">
        {unsorted.length === 1 ? "Mark one view as outside or inside" : <>Mark <span className="figures">{unsorted.length}</span> views as outside or inside</>}
      </h3>
      <p className="mt-1 text-[13px] text-ink-soft">Outside and inside views each get their own look, so the renders start once every view is in one of them.</p>
      <ul className="mt-3 divide-y divide-line">
        {unsorted.map((view) => (
          <li key={view.listId ?? view.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2">
            <span className="min-w-0 truncate text-[13px] font-medium text-ink" title={view.name}>{view.name}</span>
            {view.listId && <GroupChoices name={view.name} group={view.group} onChoose={(group) => view.listId && onSortView(view.listId, group)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Outside or inside, in the heading of Look, for a project that has both. */
function GroupSwitch({ group, onChange }: { group: ViewGroup; onChange: (group: ViewGroup) => void }) {
  const option = "rounded-md px-3 py-1 text-[13px]";
  return (
    <div role="group" aria-label="Outside or inside views" className="inline-flex shrink-0 rounded-lg bg-sunken p-0.5">
      {(["exterior", "interior"] as const).map((candidate) => (
        <button
          key={candidate}
          type="button"
          aria-pressed={candidate === group}
          onClick={() => onChange(candidate)}
          className={cx(option, candidate === group ? "bg-surface font-medium text-ink ring-1 ring-line" : "text-ink-soft hover:text-ink")}
        >
          {groupLabel(candidate)}
        </button>
      ))}
    </div>
  );
}

type StartProps = { projectId: string; views: number; group: ViewGroup | null; references: number; agentRunning: boolean };

/** The action that starts the first renders: the page's one primary button, with what it costs. */
function StartRenders({ projectId, views, group, references, agentRunning }: StartProps) {
  const noun = group ? `${groupLabel(group).toLowerCase()} view` : "view";
  const estimate = estimateFrom(useLive((state) => state.requestHistory), views);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setError("");
    setStarting(true);
    const kind = group ? groupLabel(group).toLowerCase() : "uploaded";
    const text = `Make photoreal renders of ${views === 1 ? `my ${kind} view` : `my ${views} ${kind} views`}${references ? ", in the style of my reference images" : ""}.`;
    await api(`/api/projects/${projectId}/chat`, { method: "POST", json: { text } }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    setStarting(false);
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-surface px-4 py-3.5">
        <p className="text-[14px] text-ink">
          {count(views, noun, `${noun}s`)}
          {references ? ` and ${count(references, "reference photo", "reference photos")}` : ""} ready.
        </p>
        {views > 0 && (
          <p className="mt-1 text-[13px] text-ink-soft">
            {views === 1 ? "The assistant studies it, settles its look and renders it." : "The assistant studies them, settles one look for all of them and renders each view."}
          </p>
        )}
        {views === 0 ? (
          <p className="mt-3 text-[13px] text-ink">Every view is left out of the renders. Include the views to render in the list of views.</p>
        ) : agentRunning ? (
          <p className="mt-3 text-[13px] text-ink">The assistant is working. Once it has finished, the first renders can be started here.</p>
        ) : (
          <>
            <Button variant="primary" className="mt-3" busy={starting} onClick={start}>
              <span>
                Create renders · <span className="figures">{estimateRange(estimate)}</span>
              </span>
            </Button>
            <p className="mt-2 text-xs text-ink-soft">
              The price is an estimate of the assistant&apos;s work and the images together, {estimateBasis(estimate, views)}.
            </p>
          </>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

/** How many renders the look is judged on. */
const TO_JUDGE = 2;

type JudgeProps = {
  projectId: string;
  rendered: RenderedView<InputFile, RenderGroup>[];
  /** How many of the views have a render, and where in Render those without one are listed. */
  coverage: RenderCoverage;
  without: { filter: WithoutRender; href: string } | null;
  hrefFor: (to: Destination) => string;
};

/**
 * The first two views that have a render, each with its chosen version; one opens that view in
 * Render. While some views have no render, it says how many have one and leads to the others.
 */
function RendersToJudge({ projectId, rendered, coverage, without, hrefFor }: JudgeProps) {
  const picked = rendered.slice(0, TO_JUDGE);
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useItemImageWidth(list, CARD_INSET);
  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="look-renders-heading" className="text-[15px] font-semibold">Sample renders</h3>
        <p className="text-[13px] text-ink-soft">Judge the look on these</p>
      </div>
      <ul ref={list} aria-labelledby="look-renders-heading" className="space-y-3">
        {picked.map(({ view, group, version }) => (
          // Keyed by the version shown, so a new version starts again from a fresh attempt to load it.
          <li key={group.chosen.relPath}>
            <RenderCard projectId={projectId} group={group} version={version} href={hrefFor({ phase: "render", view: view.id })} imageWidth={imageWidth} />
          </li>
        ))}
      </ul>
      {coverage.rendered < coverage.total && (
        <p className="mt-3 text-[13px] text-ink-soft">
          <Coverage coverage={coverage} without={without} />
        </p>
      )}
      {rendered.length > picked.length && (
        <p className="mt-3">
          <PhaseLink href={hrefFor({ phase: "render", filter: null })}>All {count(rendered.length, "rendered view", "rendered views")} in Render</PhaseLink>
        </p>
      )}
    </section>
  );
}

/** The card's border and padding on each side, around its image. */
const CARD_INSET = 7;

type CardProps = { projectId: string; group: RenderGroup; version: number; href: string; imageWidth: number | null };

function RenderCard({ projectId, group, version, href, imageWidth }: CardProps) {
  const [failed, setFailed] = useState(false);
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
      {failed ? (
        <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken text-[13px] text-ink-faint" style={{ aspectRatio: `${width} / ${height}` }}>
          <CircleAlert className="size-4" aria-hidden />
          This render can&apos;t be shown
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          loading="eager"
          decoding="async"
          sizes={imageWidth === null ? undefined : `${imageWidth}px`}
          srcSet={imageWidth === null ? undefined : sources}
          src={imageWidth === null ? undefined : thumbUrl(projectId, "tile", chosen.relPath)}
          alt=""
          width={width}
          height={height}
          onError={() => setFailed(true)}
          className="block h-auto w-full rounded-md bg-sunken"
          style={{ aspectRatio: `${width} / ${height}` }}
        />
      )}
      <span className="flex items-baseline gap-2 px-1.5 pb-0.5 pt-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink" title={group.title}>{group.title}</span>{" "}
        <span className="figures shrink-0 text-xs text-ink-faint">Version {version}</span>
      </span>
    </a>
  );
}
