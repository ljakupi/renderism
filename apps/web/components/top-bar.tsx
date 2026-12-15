"use client";

import { Settings2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { memo, useState } from "react";
import type { Project } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { money } from "@/lib/client";
import { useLive } from "@/lib/live";
import { PHASES, type PhaseKey } from "@/lib/phases";
import { Mark } from "./logo";
import { RunningIndicator } from "./running-indicator";
import { BudgetBar, cx } from "./ui";

// Loaded when it is first opened: most visits do not need it.
const SpendingDialog = dynamic(() => import("./spending-overview").then((module) => module.SpendingDialog));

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
  const running = useLive((state) => state.agent.running);
  /** Null until the overview is first opened. */
  const [spending, setSpending] = useState<"open" | "closed" | null>(null);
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
        <button
          type="button"
          onClick={() => setSpending("open")}
          aria-haspopup="dialog"
          title={running ? "The assistant is working: its cost so far is included. Open the spending overview" : "Spent so far, out of this project's budget. Open the spending overview"}
          className="shrink-0 rounded-lg px-2 py-1 text-right hover:bg-sunken"
        >
          <span className="figures block whitespace-nowrap text-[13px] text-ink">
            {money(cost.spentUsd)} <span className="text-ink-faint">{running && "so far "}of {money(cost.budgetUsd)}</span>
          </span>
          <BudgetBar spentUsd={cost.spentUsd} budgetUsd={cost.budgetUsd} className="mt-1" />
        </button>
        {spending && <SpendingDialog projectId={project.id} open={spending === "open"} onClose={() => setSpending("closed")} />}
        <button onClick={onOpenSettings} aria-label="Project settings" title="Project settings" className="shrink-0 rounded-lg p-1.5 text-ink-soft hover:bg-sunken hover:text-ink">
          <Settings2 className="size-4" aria-hidden />
        </button>
      </div>
    </header>
  );
});
