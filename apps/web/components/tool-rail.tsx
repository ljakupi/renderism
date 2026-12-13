"use client";

import { Box, Download, ImagePlus, Maximize, MessageSquare, MousePointer2, SquareSplitHorizontal, Upload, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { ASSISTANT_TOOL, type Tool } from "@/lib/phases";
import { cx } from "./ui";

/** The icon of each tool, from the vocabulary on /brand. */
const ICONS: Record<string, LucideIcon> = {
  select: MousePointer2,
  "add-views": Upload,
  "add-reference": ImagePlus,
  "add-model-file": Box,
  compare: SquareSplitHorizontal,
  "zoom-in": ZoomIn,
  "zoom-out": ZoomOut,
  fit: Maximize,
  download: Download,
  assistant: MessageSquare,
};

type Props = {
  tools: readonly Tool[];
  /** The selected mode tool. */
  mode: string;
  assistantOpen: boolean;
  /** Action tools that switch something on, and are on now (compare). */
  on: Partial<Record<string, boolean>>;
  /** Tools that cannot work at the moment, with the reason their tooltip gives. */
  unavailable: Partial<Record<string, string>>;
  onUse: (tool: Tool) => void;
};

/** The floating rail on the left: the current phase's tools, and the assistant's button at its foot. */
export function ToolRail({ tools, mode, assistantOpen, on, unavailable, onUse }: Props) {
  return (
    <div className="shrink-0 py-3 pl-3">
      <div role="toolbar" aria-label="Tools" aria-orientation="vertical" className="flex w-[50px] flex-col gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
        {tools.map((tool) => (
          <RailButton key={tool.id} tool={tool} pressed={tool.kind === "mode" ? tool.id === mode : on[tool.id]} unavailable={unavailable[tool.id]} onUse={onUse} />
        ))}
        <span className="mx-1.5 my-0.5 h-px bg-line" aria-hidden />
        <RailButton tool={ASSISTANT_TOOL} pressed={assistantOpen} onUse={onUse} />
      </div>
    </div>
  );
}

function RailButton({ tool, pressed, unavailable, onUse }: { tool: Tool; pressed?: boolean; unavailable?: string; onUse: (tool: Tool) => void }) {
  const Icon = ICONS[tool.id] ?? MousePointer2;
  const isMode = tool.kind === "mode";
  return (
    <button
      type="button"
      onClick={() => !unavailable && onUse(tool)}
      aria-label={tool.name}
      aria-keyshortcuts={tool.shortcut}
      aria-pressed={pressed}
      aria-disabled={unavailable ? true : undefined}
      title={`${tool.name} (${tool.shortcut})${unavailable ? `. ${unavailable}` : ""}`}
      className={cx(
        "flex size-9 items-center justify-center rounded-xl",
        unavailable
          ? "cursor-default text-concrete"
          : pressed && isMode
            ? "bg-accent text-white"
            : pressed
              ? "bg-sunken text-ink"
              : "text-ink-soft hover:bg-sunken hover:text-ink",
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
    </button>
  );
}
