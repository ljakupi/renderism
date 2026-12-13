"use client";

import { ArrowRight, Sparkles } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import type { Artifact, InputFile, Project } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { api } from "@/lib/client";
import { Previews } from "./previews";
import { Renders, type RenderGroup } from "./renders";
import { Button, ErrorNote } from "./ui";
import { UploadStep } from "./upload";

/** The page title of a phase, with one line on what the phase is for. */
export function PhaseHeader({ title, lead, aside }: { title: string; lead: string; aside?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="display text-[30px]">{title}</h2>
        <p className="mt-2 text-[13px] text-ink-soft">{lead}</p>
      </div>
      {aside && <div className="figures shrink-0 text-[13px] text-ink-soft">{aside}</div>}
    </div>
  );
}

/** A link to another phase, followed in place. */
export function PhaseLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} onClick={followInPlace} className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-deep">
      {children}
      <ArrowRight className="size-4" aria-hidden />
    </a>
  );
}

/** What an empty phase says: what it will hold, and what to do next. */
export function EmptyPhase({ holds, next, action }: { holds: string; next: string; action?: ReactNode }) {
  return (
    <p className="max-w-[60ch] rounded-2xl border border-line bg-surface px-5 py-4 text-[14px] text-ink">
      {holds}{" "}
      <span className="mt-1 block text-[13px] text-ink-soft">
        {next}
        {action && <> {action}</>}
      </span>
    </p>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type ModelProps = { project: Project; inputs: InputFile[]; previews: Artifact[]; onOpenImage: (relPath: string) => void };

/** Model: what the user brings. */
export const ModelCanvas = memo(function ModelCanvas({ project, inputs, previews, onOpenImage }: ModelProps) {
  const views = inputs.filter((input) => input.kind === "snapshot").length;
  return (
    <>
      <PhaseHeader title="Model" lead="What you bring. Every render keeps the exact camera and shape of its view." aside={views > 0 ? count(views, "view", "views") : undefined} />
      <div className="space-y-8">
        <UploadStep project={project} inputs={inputs} onOpenImage={onOpenImage} />
        {(previews.length > 0 || project.startMode === "scratch") && <Previews projectId={project.id} artifacts={previews} onOpen={onOpenImage} />}
      </div>
    </>
  );
});

type LookProps = { project: Project; views: InputFile[]; references: number; hasRenders: boolean; agentRunning: boolean; hrefFor: (to: Destination) => string };

/** Look: how the renders look. For now, the action that starts the first renders. */
export const LookCanvas = memo(function LookCanvas({ project, views, references, hasRenders, agentRunning, hrefFor }: LookProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  async function startRenders() {
    setError("");
    setStarting(true);
    const text = `Make photoreal renders of ${views.length === 1 ? "my uploaded view" : `my ${views.length} uploaded views`}${references ? ", in the style of my reference images" : ""}.`;
    await api(`/api/projects/${project.id}/chat`, { method: "POST", json: { text } }).catch((e) => setError((e as Error).message));
    setStarting(false);
  }

  return (
    <>
      <PhaseHeader title="Look" lead="How the renders look: the light, the materials and the mood, the same in every view." />
      {views.length === 0 ? (
        <EmptyPhase
          holds="This is where the look of your renders is set, once for every view."
          next="Add the views of your design in Model first, then start the first renders here."
          action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views</PhaseLink>}
        />
      ) : hasRenders ? (
        <EmptyPhase
          holds="The first renders are made, all in one look."
          next="To change the look, tell the assistant what to change. The renders are in Render."
          action={<PhaseLink href={hrefFor({ phase: "render" })}>See the renders</PhaseLink>}
        />
      ) : (
        <div className="max-w-[60ch] space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
            <p className="min-w-0 flex-1 text-[13px] text-ink">
              {count(views.length, "view", "views")}{references ? ` and ${count(references, "style reference", "style references")}` : ""} ready.
              The assistant studies them, settles one look for all of them and renders each view.
            </p>
            <Button variant="primary" busy={starting} disabled={agentRunning} onClick={startRenders}>
              {!starting && <Sparkles className="size-4" aria-hidden />}
              Create renders
            </Button>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </>
  );
});

type RenderProps = { projectId: string; groups: RenderGroup[]; onOpen: (relPath: string) => void; hrefFor: (to: Destination) => string };

/** Render: every view's chosen render. */
export const RenderCanvas = memo(function RenderCanvas({ projectId, groups, onOpen, hrefFor }: RenderProps) {
  return (
    <>
      <PhaseHeader title="Render" lead="Every view's render, with its earlier attempts kept as versions." aside={groups.length > 0 ? count(groups.length, "view", "views") : undefined} />
      {groups.length === 0 ? (
        <EmptyPhase
          holds="No renders yet. Each view gets one render here, with its earlier attempts kept as versions."
          next="Start the first renders in Look."
          action={<PhaseLink href={hrefFor({ phase: "look" })}>Go to Look</PhaseLink>}
        />
      ) : (
        <Renders projectId={projectId} groups={groups} onOpen={onOpen} />
      )}
    </>
  );
});
