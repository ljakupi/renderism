"use client";

import { Box, Crosshair, Download, ImagePlus, Lasso, Maximize, MessageSquare, MousePointer2, Spline, SquareDashedMousePointer, SquareSplitHorizontal, Undo2, Upload, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { ASSISTANT_TOOL, type Tool } from "@/lib/phases";
import { toolbarMove } from "@/lib/toolbar";
import { cx, Tooltip } from "./ui";

/** The icon of each tool, from the vocabulary on /brand. */
const ICONS: Record<string, LucideIcon> = {
  select: MousePointer2,
  "add-views": Upload,
  "add-reference": ImagePlus,
  "add-model-file": Box,
  line: Spline,
  loop: Lasso,
  box: SquareDashedMousePointer,
  point: Crosshair,
  undo: Undo2,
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

/** Moves the focus between the tools of the toolbar the key was pressed in. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const next = toolbarMove(event.key, buttons.findIndex((button) => button === document.activeElement), buttons.length);
  if (next === null) return;
  // Marks the key as used: outside the rail, Up and Down go to the previous and next view.
  event.preventDefault();
  buttons[next]?.focus();
}

/**
 * The floating rail on the left: the current phase's tools, and the assistant's button at its foot.
 * A toolbar is one tab stop, at the tool that last had the focus; the arrow keys, Home and End move inside it.
 */
export function ToolRail({ tools, mode, assistantOpen, on, unavailable, onUse }: Props) {
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  // Another phase may not have the tool that last had the focus: its first tool is then the way in.
  const tabStop = [...tools, ASSISTANT_TOOL].some((tool) => tool.id === lastFocused) ? lastFocused : (tools[0] ?? ASSISTANT_TOOL).id;
  const shared = (tool: Tool) => ({ tool, tabStop: tool.id === tabStop, onFocus: () => setLastFocused(tool.id), onUse });
  return (
    <div className="shrink-0 py-3 pl-3">
      <div role="toolbar" aria-label="Tools" aria-orientation="vertical" onKeyDown={moveFocus} className="flex w-[50px] flex-col gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
        {tools.map((tool) => (
          <RailButton key={tool.id} {...shared(tool)} pressed={tool.kind === "mode" ? tool.id === mode : on[tool.id]} unavailable={unavailable[tool.id]} />
        ))}
        <span className="mx-1.5 my-0.5 h-px bg-line" aria-hidden />
        <RailButton {...shared(ASSISTANT_TOOL)} pressed={assistantOpen} />
      </div>
    </div>
  );
}

type RailButtonProps = { tool: Tool; tabStop: boolean; pressed?: boolean; unavailable?: string; onFocus: () => void; onUse: (tool: Tool) => void };

function RailButton({ tool, tabStop, pressed, unavailable, onFocus, onUse }: RailButtonProps) {
  const Icon = ICONS[tool.id] ?? MousePointer2;
  const isMode = tool.kind === "mode";
  return (
    <Tooltip label={tool.name} shortcut={tool.shortcut} note={unavailable}>
      <button
        type="button"
        tabIndex={tabStop ? 0 : -1}
        onFocus={onFocus}
        onClick={() => !unavailable && onUse(tool)}
        aria-label={tool.name}
        aria-description={unavailable}
        aria-keyshortcuts={tool.shortcut}
        aria-pressed={pressed}
        aria-disabled={unavailable ? true : undefined}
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
    </Tooltip>
  );
}
