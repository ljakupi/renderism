"use client";

import { ArrowRight } from "lucide-react";
import { memo, type ReactNode } from "react";
import { followInPlace, type Destination } from "@/lib/address";
import { Renders, type RenderGroup } from "./renders";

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
