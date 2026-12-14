"use client";

import { Sofa, Trees } from "lucide-react";
import type { ViewGroup } from "@renderism/core";
import { groupLabel } from "@/lib/shot-list";
import { cx } from "./ui";

const ICONS = { exterior: Trees, interior: Sofa } as const;

/** Outside or inside, for one view: two small choices, the current one marked in blueprint. */
export function GroupChoices({ name, group, onChoose, className }: { name: string; group: ViewGroup | null; onChoose: (group: ViewGroup) => void; className?: string }) {
  return (
    <div role="group" aria-label={`Outside or inside: ${name}`} className={cx("flex items-center gap-1", className)}>
      {(["exterior", "interior"] as const).map((choice) => {
        const Icon = ICONS[choice];
        const on = group === choice;
        return (
          <button
            key={choice}
            type="button"
            aria-pressed={on}
            onClick={() => onChoose(choice)}
            className={cx(
              "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs",
              on ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-ink-soft hover:text-ink",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {groupLabel(choice)}
          </button>
        );
      })}
    </div>
  );
}
