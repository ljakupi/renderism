"use client";

import { Settings2 } from "lucide-react";
import Link from "next/link";
import { memo } from "react";
import type { Project } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { money } from "@/lib/client";
import { useLive } from "@/lib/live";
import { PHASES, type PhaseKey } from "@/lib/phases";
import { Mark } from "./logo";
import { RunningIndicator } from "./running-indicator";
import { cx } from "./ui";

type Props = {
  project: Project;
  phase: PhaseKey;
  hrefFor: (to: Destination) => string;
  failuresSince: number;
  onClearFailures: () => void;
  onOpenSettings: () => void;
};

/** The bar across the top: the mark, the project's name, the phases, what is running, the spend and the settings. */
export const TopBar = memo(function TopBar({ project, phase, hrefFor, failuresSince, onClearFailures, onOpenSettings }: Props) {
  const cost = useLive((state) => state.cost);
  const connected = useLive((state) => state.connected);
  const spentShare = cost.budgetUsd > 0 ? Math.min(1, cost.spentUsd / cost.budgetUsd) : 1;
  return (
    <header className="grid h-14 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 border-b border-line bg-surface px-4">
      <div className="flex min-w-0 items-center gap-4">
        <Link href="/" aria-label="All projects" title="All projects" className="shrink-0 rounded-lg">
          <Mark size={28} />
        </Link>
        <span className="h-5 w-px shrink-0 bg-line" aria-hidden />
        <h1 className="truncate text-[13px] font-medium" title={project.title}>{project.title}</h1>
      </div>

      <nav aria-label="Phases" className="h-full">
        <ul className="flex h-full items-stretch gap-7">
          {PHASES.map(({ key, label }) => (
            <li key={key} className="relative flex items-center">
              <a
                href={hrefFor({ phase: key })}
                onClick={followInPlace}
                aria-current={key === phase ? "page" : undefined}
                className={cx("rounded-md text-[13px]", key === phase ? "font-semibold text-ink" : "text-ink-faint hover:text-ink")}
              >
                {label}
              </a>
              {key === phase && <span className="absolute inset-x-0 bottom-2 mx-auto size-1.5 rounded-full bg-accent" aria-hidden />}
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex min-w-0 items-center justify-end gap-3">
        {!connected && <span className="text-xs text-warn">Reconnecting…</span>}
        <RunningIndicator since={failuresSince} onClear={onClearFailures} />
        <div className="text-right" title="Spent so far on AI models and renders, out of this project's budget">
          <p className="figures whitespace-nowrap text-[13px] text-ink">
            {money(cost.spentUsd)} <span className="text-ink-faint">of {money(cost.budgetUsd)}</span>
          </p>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-sunken">
            <div className={cx("h-full rounded-full", spentShare > 0.9 ? "bg-bad" : spentShare > 0.7 ? "bg-warn" : "bg-accent")} style={{ width: `${spentShare * 100}%` }} />
          </div>
        </div>
        <button onClick={onOpenSettings} aria-label="Project settings" title="Project settings" className="shrink-0 rounded-lg p-1.5 text-ink-soft hover:bg-sunken hover:text-ink">
          <Settings2 className="size-4" aria-hidden />
        </button>
      </div>
    </header>
  );
});
