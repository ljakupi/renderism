"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type Ref } from "react";
import type { MarkInput, Point, Shape } from "@renderism/core/drawn-changes";
import { drawnShape, MIDDLE, moveMark, toFraction, toFrame } from "@/lib/marks";
import { cx } from "./ui";
import type { Picture } from "./view-frame";

type Props = {
  /** The element that is drawn on, to give it the focus. */
  ref?: Ref<HTMLDivElement>;
  picture: Picture;
  /** The stored size of the picture, which sets its box before it has loaded. */
  width: number;
  height: number;
  marks: readonly MarkInput[];
  selected: string | null;
  /** The shape the next drag draws; null selects and moves marks. */
  tool: Shape | null;
  /** `typing`: whether the user is likely to type next, so not after a finger, whose keyboard would cover the picture, or the keyboard. */
  onDraw: (shape: Shape, points: Point[], typing: boolean) => void;
  onSelect: (id: string | null) => void;
  onMove: (mark: MarkInput) => void;
};

/** A drag under way, from its pointer's first place: a new mark, or one that is moved. */
type Gesture = { pointer: number; box: DOMRect } & ({ kind: "draw"; shape: Shape; stroke: Point[] } | { kind: "move"; mark: MarkInput; element: HTMLElement; from: Point; by: Point });

/** A mark's outline in a picture of this size, as an SVG path. A point is a line without length, drawn as a dot by its round end. */
function pathOf(shape: Shape, points: readonly Point[], size: { width: number; height: number }): string {
  const places = points.map((point) => toFrame(point, size));
  const [first, last] = [places[0], places.at(-1)];
  if (!first || !last) return "";
  if (shape === "point") return `M${last.x},${last.y}h0`;
  if (shape === "box") return `M${first.x},${first.y}H${last.x}V${last.y}H${first.x}Z`;
  return `M${places.map(({ x, y }) => `${x},${y}`).join("L")}${shape === "loop" ? "Z" : ""}`;
}

/** The outline in the brand's device for a marked region: dashed graphite on canary, solid blueprint while selected. */
function Outline({ d, shape, selected }: { d: string; shape: Shape; selected: boolean }) {
  const line = { d, vectorEffect: "non-scaling-stroke", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  if (shape === "point") {
    return (
      <>
        <path {...line} strokeWidth={20} className={selected ? "stroke-accent" : "stroke-ink"} />
        <path {...line} strokeWidth={16} className="stroke-trace" />
        <path {...line} strokeWidth={5} className={selected ? "stroke-accent" : "stroke-ink"} />
      </>
    );
  }
  const closed = shape !== "line";
  return (
    <>
      <path {...line} strokeWidth={closed ? 5 : 9} className={cx("stroke-trace", closed ? "fill-trace/30" : "fill-none")} />
      <path {...line} strokeWidth={selected ? 2.5 : 1.5} strokeDasharray={selected ? undefined : "5 4"} className={cx("fill-none", selected ? "stroke-accent" : "stroke-ink")} />
    </>
  );
}

const LAYER = "pointer-events-none absolute inset-0";

/** One mark on the picture, with its number in the list beside it. Its layer is what a drag moves. */
function MarkLayer({ mark, number, selected, size, selectable }: { mark: MarkInput; number: number; selected: boolean; size: { width: number; height: number }; selectable: boolean }) {
  const d = pathOf(mark.shape, mark.points, size);
  const closed = mark.shape === "loop" || mark.shape === "box";
  // The number stands beside the mark's highest point: on its right, or on its left near the right edge, and inside the picture.
  const [x, y] = mark.points.reduce((highest, point) => (point[1] < highest[1] ? point : highest));
  return (
    <div data-mark={mark.id} className={LAYER}>
      <svg aria-hidden viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible fill-none">
        <Outline d={d} shape={mark.shape} selected={selected} />
        {/* What the pointer finds: wider than the line, so a finger finds it too. */}
        <path
          d={d} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeWidth={26}
          className={cx("stroke-transparent", closed && "fill-transparent", selectable && "cursor-grab")}
          style={{ pointerEvents: selectable ? (closed ? "all" : "stroke") : "none" }}
        />
      </svg>
      <span
        aria-hidden
        className={cx("figures absolute flex h-5 min-w-5 items-center justify-center rounded-full border px-1 text-xs", selected ? "border-accent bg-accent text-white" : "border-trace-line bg-trace-soft text-ink")}
        style={{ left: `clamp(0px, calc(${x * 100}% ${x > 0.94 ? "- 36px" : "+ 12px"}), calc(100% - 24px))`, top: `clamp(0px, calc(${y * 100}% - 26px), calc(100% - 20px))` }}
      >
        {number}
      </span>
    </div>
  );
}

/** Room for large areas under small marks: a lamp inside a loop can still be picked. */
const BENEATH: Record<Shape, number> = { box: 0, loop: 0, line: 1, point: 2 };

/**
 * A picture that is drawn on with a mouse, a pen or a finger: freehand lines and loops, boxes and
 * points, and marks that can be picked and moved. It knows only marks and a picture, so it serves a
 * view as well as a render. While a drag lasts it writes to the page directly, inside an animation
 * frame; React hears of it once, when it ends.
 */
export function DrawingSurface({ ref, picture, width, height, marks, selected, tool, onDraw, onSelect, onMove }: Props) {
  const preview = useRef<SVGGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const frameRequest = useRef(0);
  const image = useRef<HTMLImageElement>(null);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  // An error that came before the page was hydrated never reached onError.
  useEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) setUnreadable(picture.src);
  }, [picture.src]);
  useEffect(() => () => cancelAnimationFrame(frameRequest.current), []);

  const size = { width, height };
  const showStroke = (d: string) => {
    for (const path of preview.current?.querySelectorAll("path") ?? []) path.setAttribute("d", d);
  };
  const show = (now: Gesture) => {
    if (now.kind === "draw") showStroke(pathOf(now.shape, now.shape === "line" || now.shape === "loop" ? now.stroke : [now.stroke[0], now.stroke.at(-1)].filter((point) => point !== undefined), size));
    else now.element.style.transform = `translate(${now.by[0] * 100}%, ${now.by[1] * 100}%)`;
  };
  /** Ends the drag and takes its picture off the page. */
  const end = (): Gesture | null => {
    const ended = gesture.current;
    gesture.current = null;
    cancelAnimationFrame(frameRequest.current);
    if (ended?.kind === "move") ended.element.style.transform = "";
    if (ended?.kind === "draw") showStroke("");
    return ended;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // One pointer draws: a second finger, or the palm beside a pen, does nothing.
    if (gesture.current || !event.isPrimary || event.button !== 0 || unreadable === picture.src) return;
    const element = event.currentTarget;
    // Takes the focus from the note being written, which saves it, and gives the keys to the picture.
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    const box = element.getBoundingClientRect();
    const at = toFraction({ x: event.clientX, y: event.clientY }, box);
    if (tool) {
      gesture.current = { pointer: event.pointerId, box, kind: "draw", shape: tool, stroke: [at] };
      show(gesture.current);
      return;
    }
    const picked = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-mark]") : null;
    const mark = marks.find(({ id }) => id === picked?.dataset.mark);
    onSelect(mark?.id ?? null);
    if (mark && picked) gesture.current = { pointer: event.pointerId, box, kind: "move", mark, element: picked, from: at, by: [0, 0] };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const now = gesture.current;
    if (!now || now.pointer !== event.pointerId) return;
    if (now.kind === "draw") {
      // A browser hands over several places of a fast pen or finger in one event.
      const places = event.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const { clientX, clientY } of places.length ? places : [event]) now.stroke.push(toFraction({ x: clientX, y: clientY }, now.box));
    } else {
      const [x, y] = toFraction({ x: event.clientX, y: event.clientY }, now.box);
      const [start] = now.mark.points;
      const [moved] = moveMark(now.mark, [x - now.from[0], y - now.from[1]]).points;
      if (start && moved) now.by = [moved[0] - start[0], moved[1] - start[1]];
    }
    cancelAnimationFrame(frameRequest.current);
    frameRequest.current = requestAnimationFrame(() => show(now));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointer !== event.pointerId) return;
    const ended = end();
    if (ended?.kind === "draw") {
      const points = drawnShape(ended.shape, ended.stroke, ended.box);
      if (points) onDraw(ended.shape, points, event.pointerType !== "touch");
    } else if (ended && Math.hypot(ended.by[0] * ended.box.width, ended.by[1] * ended.box.height) >= 2) {
      // Less than two pixels was a press that picked the mark.
      onMove(moveMark(ended.mark, ended.by));
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && gesture.current) {
      event.preventDefault();
      end();
    } else if (event.key === "Enter" && tool && !event.repeat) {
      event.preventDefault();
      onDraw(tool, MIDDLE[tool], false);
    }
  };

  const layers = marks.map((mark, index) => ({ mark, number: index + 1 })).sort((a, b) => BENEATH[a.mark.shape] - BENEATH[b.mark.shape]);
  return (
    <div className="flex size-full justify-center" style={{ containerType: "size" }}>
      <div
        ref={ref}
        role="group"
        tabIndex={0}
        aria-label="Drawing"
        aria-description="With a drawing tool chosen, press Enter to put a mark in the middle of the picture. The arrow keys move the selected mark, with Shift in larger steps. Delete removes it."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => gesture.current?.pointer === event.pointerId && end()}
        onKeyDown={onKeyDown}
        // touch-none: a finger draws, and neither scrolls nor zooms the page. Square corners, as in the full-size view.
        className={cx("relative h-fit touch-none select-none bg-sunken [-webkit-touch-callout:none]", tool && "cursor-crosshair")}
        style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width} / ${height}))` }}
      >
        {unreadable === picture.src ? (
          <p className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-ink-soft">
            <CircleAlert className="size-4 text-bad" aria-hidden />
            This image can&apos;t be shown, so it cannot be drawn on. Export the view again as JPEG or PNG and add it in Model.
          </p>
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={image} src={picture.src} alt={picture.alt} width={width} height={height} draggable={false} onError={() => setUnreadable(picture.src)} className="pointer-events-none block size-full object-fill" />
            {layers.map(({ mark, number }) => (
              <MarkLayer key={mark.id} mark={mark} number={number} selected={mark.id === selected} size={size} selectable={tool === null} />
            ))}
            <svg aria-hidden viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={cx(LAYER, "size-full fill-none")}>
              <g ref={preview}>{tool && <Outline d="" shape={tool} selected />}</g>
            </svg>
          </>
        )}
      </div>
    </div>
  );
}
