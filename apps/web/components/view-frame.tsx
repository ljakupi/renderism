"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from "react";

/** A picture in the frame: its address and its accessible name. */
export type Picture = { src: string; alt: string };

/** What the tool rail and its keys do to the frame. */
export type ZoomControls = { zoomIn: () => void; zoomOut: () => void; fit: () => void };

const STEP = 1.25;
const MOST = 8;
/** How far one press of an arrow key moves the divider, and Page Up or Page Down, in percent. */
const KEY_STEP = 2;
const PAGE_STEP = 10;
/** Room under the frame for the dimension line. */
const DIMENSION = 30;

type Props = {
  /** The stored size of the picture, which sets the frame's box before anything has loaded. */
  width: number;
  height: number;
  /** The width the figure under the frame gives: the file shown. */
  fileWidth: number;
  picture: Picture;
  /** The original, shown left of the divider while comparing. */
  original: Picture | null;
  compare: boolean;
  controls: Ref<ZoomControls | null>;
  /** Called once the picture is shown wider, in device pixels, than `sharpUpTo`. */
  sharpUpTo: number;
  onNeedSharper?: () => void;
};

/**
 * One picture at the size of the canvas, at its own proportions, with square corners, and the
 * dimension line under it. Zooming, panning and dragging the divider write CSS variables on the
 * frame inside an animation frame; React hears of the divider's place only when a drag ends.
 */
export function ViewFrame({ width, height, fileWidth, picture, original, compare, controls, sharpUpTo, onNeedSharper }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const zoom = useRef({ scale: 1, x: 0, y: 0 }); // x and y: the picture's offset, as a share of the frame
  const [split, setSplit] = useState(50);
  const gesture = useRef<Gesture | null>(null);
  const frameRequest = useRef(0);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  // An error that came before the page was hydrated never reached onError.
  useEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) setUnreadable(picture.src);
  }, [picture.src]);

  const apply = () => {
    const element = frame.current;
    if (!element) return;
    const { scale, x, y } = zoom.current;
    element.style.setProperty("--s", String(scale));
    element.style.setProperty("--tx", `${x * 100}%`);
    element.style.setProperty("--ty", `${y * 100}%`);
    element.dataset.zoomed = scale > 1 ? "true" : "false";
    if (scale > 1 && onNeedSharper && element.getBoundingClientRect().width * scale * window.devicePixelRatio > sharpUpTo) onNeedSharper();
  };
  /** Zoom to `scale`, keeping the middle of the frame where it is, and the picture covering the frame. */
  const zoomTo = (scale: number) => {
    const now = zoom.current;
    const next = Math.min(MOST, Math.max(1, scale));
    const keep = (offset: number) => clampOffset(0.5 - ((0.5 - offset) / now.scale) * next, next);
    zoom.current = { scale: next, x: keep(now.x), y: keep(now.y) };
    apply();
  };
  useImperativeHandle(controls, () => ({
    zoomIn: () => zoomTo(zoom.current.scale * STEP),
    zoomOut: () => zoomTo(zoom.current.scale / STEP),
    fit: () => zoomTo(1),
  }));

  // Another picture of another size (another view) starts fitted.
  useEffect(() => {
    zoom.current = { scale: 1, x: 0, y: 0 };
    apply();
  }, [width, height]);
  useEffect(() => () => cancelAnimationFrame(frameRequest.current), []);

  const showSplit = (percent: number) => {
    frame.current?.style.setProperty("--split", `${percent}%`);
    slider.current?.setAttribute("aria-valuenow", String(Math.round(percent)));
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const onDivider = compare && event.target instanceof Element && event.target.closest("[role=slider]") !== null;
    if (!onDivider && zoom.current.scale <= 1) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind: onDivider ? "divider" : "pan", startX: event.clientX, startY: event.clientY, x: zoom.current.x, y: zoom.current.y, at: split, pending: null };
    if (onDivider) slider.current?.focus({ preventScroll: true });
  };
  /** Move the divider or the picture to where the pointer is. */
  const follow = (now: Gesture, clientX: number, clientY: number) => {
    const element = frame.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    if (now.kind === "divider") {
      now.at = Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100));
      showSplit(now.at);
      return;
    }
    const { scale } = zoom.current;
    zoom.current = {
      scale,
      x: clampOffset(now.x + (clientX - now.startX) / box.width, scale),
      y: clampOffset(now.y + (clientY - now.startY) / box.height, scale),
    };
    apply();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const now = gesture.current;
    if (!now) return;
    now.pending = { x: event.clientX, y: event.clientY };
    cancelAnimationFrame(frameRequest.current);
    frameRequest.current = requestAnimationFrame(() => {
      if (!now.pending) return;
      follow(now, now.pending.x, now.pending.y);
      now.pending = null;
    });
  };
  const onPointerUp = () => {
    const ended = gesture.current;
    gesture.current = null;
    if (!ended) return;
    // The last move may still wait for its frame: apply it now, then tell React once.
    cancelAnimationFrame(frameRequest.current);
    if (ended.pending) follow(ended, ended.pending.x, ended.pending.y);
    if (ended.kind === "divider") setSplit(ended.at);
  };
  const onSliderKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, (value: number) => number> = {
      ArrowLeft: (value) => value - KEY_STEP, ArrowDown: (value) => value - KEY_STEP,
      ArrowRight: (value) => value + KEY_STEP, ArrowUp: (value) => value + KEY_STEP,
      PageDown: (value) => value - PAGE_STEP, PageUp: (value) => value + PAGE_STEP,
      Home: () => 0, End: () => 100,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setSplit((value) => Math.min(100, Math.max(0, move(value))));
  };

  const ratio = `${width} / ${height}`;
  const box: CSSProperties = { width: `min(100cqw, calc((100cqh - ${DIMENSION}px) * ${width} / ${height}))` };
  const stage: CSSProperties = { transform: "translate(var(--tx, 0%), var(--ty, 0%)) scale(var(--s, 1))", transformOrigin: "0 0" };
  const comparing = compare && original !== null;

  return (
    <div className="flex h-full w-full flex-col items-center">
      <div style={box}>
        <div
          ref={frame}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          // Square corners: in the full-size view an image has none (brand.md). Paper under it, nothing with a hue.
          className="relative w-full touch-none select-none overflow-hidden bg-sunken data-[zoomed=true]:cursor-grab data-[zoomed=true]:active:cursor-grabbing"
          style={{ aspectRatio: ratio, "--split": `${split}%` } as CSSProperties}
        >
          {unreadable === picture.src ? (
            <p className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-ink-soft">
              <CircleAlert className="size-4 text-bad" aria-hidden />
              This image can&apos;t be shown: its file could not be read.
            </p>
          ) : (
            <div className="absolute inset-0" style={stage}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img ref={image} src={picture.src} alt={picture.alt} width={width} height={height} draggable={false} onError={() => setUnreadable(picture.src)} className="block h-full w-full object-fill" />
            </div>
          )}
          {comparing && (
            <>
              <div className="absolute inset-0" style={{ clipPath: "inset(0 calc(100% - var(--split)) 0 0)" }}>
                <div className="absolute inset-0" style={stage}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={original.src} alt={original.alt} width={width} height={height} draggable={false} className="block h-full w-full object-fill" />
                </div>
              </div>
              <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full border border-line bg-surface px-2 py-px text-xs text-ink">Original</span>
              <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full border border-line bg-surface px-2 py-px text-xs text-ink">Render</span>
              <div
                ref={slider}
                role="slider"
                tabIndex={0}
                aria-label="Divider between the original and the render"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(split)}
                aria-valuetext={`${Math.round(split)} % of the original shown`}
                onKeyDown={onSliderKey}
                // The focus shows on the handle; the page's focus outline would draw two blue lines down the picture.
                style={{ outline: "none" }}
                className="group absolute inset-y-0 left-[var(--split)] flex w-6 -translate-x-1/2 cursor-ew-resize justify-center"
              >
                <span className="h-full w-0.5 bg-surface ring-1 ring-line-strong" />
                <span className="absolute top-1/2 h-8 w-2 -translate-y-1/2 rounded-full bg-surface ring-1 ring-line-strong group-focus-visible:ring-2 group-focus-visible:ring-accent" />
              </div>
            </>
          )}
        </div>
        <DimensionLine figure={`${fileWidth} px`} />
      </div>
    </div>
  );
}

/**
 * A drag under way: of the divider or of the zoomed picture, from where it started, with the
 * pointer's last place not yet drawn.
 */
type Gesture = { kind: "divider" | "pan"; startX: number; startY: number; x: number; y: number; at: number; pending: { x: number; y: number } | null };

/** Keep a picture `scale` times the frame's size covering the frame: its offset between 1 - scale and 0. */
const clampOffset = (offset: number, scale: number) => Math.min(0, Math.max(1 - scale, offset));

/** The brand's dimension line: a line with a tick at each end, the figure on it. */
function DimensionLine({ figure }: { figure: string }) {
  return (
    <div className="relative mt-1.5 h-[22px] border-x border-ink-soft">
      <span className="absolute inset-x-0 top-[11px] h-px bg-ink-soft" aria-hidden />
      <span className="figures absolute left-1/2 top-0.5 -translate-x-1/2 bg-paper px-2 text-xs text-ink-soft">{figure}</span>
    </div>
  );
}
