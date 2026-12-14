"use client";

import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { followInPlace } from "@/lib/address";
import { coverageLine, type RenderCoverage, type WithoutRender } from "@/lib/render-states";

/** The page title of a phase, with one line on what the phase is for; `aside` is a figure beside it, `actions` its controls. */
export function PhaseHeader({ title, lead, aside, actions }: { title: string; lead: ReactNode; aside?: ReactNode; actions?: ReactNode }) {
  return (
    // Wraps on a narrow canvas: the controls go under the title rather than squeezing its line.
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h2 className="display text-[30px]">{title}</h2>
        <p className="mt-2 text-[13px] text-ink-soft">{lead}</p>
      </div>
      {aside && <div className="figures shrink-0 text-[13px] text-ink-soft">{aside}</div>}
      {actions && <div className="shrink-0">{actions}</div>}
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

/** A sentence with its numbers set in the figures cut. */
function WithFigures({ text }: { text: string }) {
  return text.split(/(\d+)/).map((part, index) => (index % 2 === 1 ? <span key={index} className="figures">{part}</span> : part));
}

/** The link to Render's filter of views that still need a render, named for what that filter shows. */
const WITHOUT_LINKS: Record<WithoutRender, string> = {
  "not-rendered": "Show the views not rendered yet",
  failed: "Show the views whose render failed",
};

/**
 * How many views have a render out of how many there are ("8 of 20 views have a render."), and,
 * when `without` is given, the link to the filter of Render it names.
 */
export function Coverage({ coverage, without }: { coverage: RenderCoverage; without: { filter: WithoutRender; href: string } | null }) {
  return (
    <>
      <WithFigures text={coverageLine(coverage)} />
      {without && (
        <>
          {" "}
          <PhaseLink href={without.href}>{WITHOUT_LINKS[without.filter]}</PhaseLink>
        </>
      )}
    </>
  );
}
