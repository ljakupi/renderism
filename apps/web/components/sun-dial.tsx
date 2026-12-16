"use client";

import { Sun as SunIcon } from "lucide-react";
import { useEffect, useRef, type CSSProperties, type PointerEvent } from "react";
import { turn, type BuildingSides } from "@renderism/core/sun";
import { at, directionForKey, directionOf, sideLabels, sentence, toStep, wallLines } from "@/lib/sun";
import { cx } from "./ui";

/** The drawing, in px: the circle the sun goes round on, the building in its middle, and where the names of its sides begin. */
const DISC = 160;
const TRACK = 66;
const WALLS = 30;
const NAMES = 87;

type Props = {
  building: BuildingSides;
  direction: number;
  /** Whether a sun is chosen; until then its place is only a proposal. */
  chosen: boolean;
  disabled: boolean;
  /** The sun in words, for screen readers. */
  words: string;
  onMove: (direction: number) => void;
};

/**
 * The building from above with the names of its sides, and the sun on a circle around it: dragged or
 * placed with the pointer, or moved with the arrow keys. It shows where the sun stands and no shadows,
 * which nothing here could work out. North is at the top when it is known, else the side that faces 0.
 */
export function SunDial({ building, direction, chosen, disabled, words, onMove }: Props) {
  const north = building.north ?? 0;
  const drawn = turn(direction - north);
  const sides = building.sides.map((side) => ({ ...side, faces: turn(side.faces - north) }));
  const labels = sideLabels(sides);
  const dial = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  /** The drag under way: where the sun is now, and the frame that will draw it. */
  const drag = useRef<{ angle: number; frame: number } | null>(null);
  useEffect(() => () => cancelAnimationFrame(drag.current?.frame ?? 0), []);

  const draw = (angle: number) => dial.current?.style.setProperty("--sun", `${angle}deg`);
  const angleAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return toStep(directionOf(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2));
  };
  // While it is dragged the sun is drawn without React; where it is let go is what is kept.
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    if (!current) return;
    current.angle = angleAt(event);
    cancelAnimationFrame(current.frame);
    current.frame = requestAnimationFrame(() => draw(current.angle));
  };
  const end = (keep: boolean) => {
    const { current } = drag;
    if (!current) return;
    cancelAnimationFrame(current.frame);
    drag.current = null;
    draw(keep ? current.angle : drawn);
    if (keep) onMove(turn(current.angle + north));
  };

  return (
    <div>
      <div ref={dial} className="relative mx-auto h-[164px] w-[160px] @min-[280px]:h-[236px] @min-[280px]:w-[280px]" style={{ "--sun": `${drawn}deg` } as CSSProperties}>
        {labels.map(({ faces, names }) => {
          const [x, y] = at(faces, NAMES);
          const [across, down] = at(faces, 50);
          return (
            <span
              key={names}
              title={names}
              className="absolute line-clamp-3 w-max @max-[280px]:hidden! max-w-[58px] text-center text-xs leading-[14px] break-words hyphens-auto text-ink-soft data-[wide=true]:line-clamp-2 data-[wide=true]:max-w-[200px]"
              data-wide={Math.abs(across) < 20}
              style={{ left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)`, transform: `translate(${across - 50}%, ${down - 50}%)` }}
            >
              {sentence(names)}
            </span>
          );
        })}
        <div
          onPointerDown={(event) => {
            if (disabled || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { angle: drawn, frame: 0 };
            knob.current?.focus({ preventScroll: true });
            event.preventDefault();
            follow(event);
          }}
          onPointerMove={follow}
          onPointerUp={() => end(true)}
          onPointerCancel={() => end(false)}
          className={cx("absolute top-1/2 left-1/2 -translate-1/2 touch-none rounded-full select-none", !disabled && "cursor-grab active:cursor-grabbing")}
          style={{ width: DISC, height: DISC }}
        >
          <svg viewBox={`${-DISC / 2} ${-DISC / 2} ${DISC} ${DISC}`} width={DISC} height={DISC} aria-hidden className="block">
            <circle r={TRACK} fill="none" className="stroke-concrete" strokeDasharray="3 4" />
            <path d={wallLines(sides, WALLS).map(({ from, to }) => `M${from.join(",")}L${to.join(",")}`).join("")} fill="none" className="stroke-ink" strokeWidth={2} strokeLinecap="round" />
            {/* Where the names have no room beside the drawing, a number at each side stands for its name in the list below. */}
            <g className="figures fill-ink-soft @min-[280px]:hidden" fontSize={12} textAnchor="middle">
              {labels.map(({ faces, names }, index) => {
                const [x, y] = at(faces, WALLS - 11);
                return <text key={names} x={x} y={y + 4}>{index + 1}</text>;
              })}
            </g>
            {building.north !== null && (
              <g className="fill-ink-soft">
                <path d={`M0,${-TRACK + 4}l4,7h-8z`} />
                <text y={-TRACK + 24} textAnchor="middle" fontSize={12}>N</text>
              </g>
            )}
            {/* From the sun towards the building. */}
            <path d={`M0,${-TRACK + 16}V${-WALLS - 13}m-3.5,-5l3.5,5l3.5,-5`} fill="none" className={chosen ? "stroke-accent" : "stroke-concrete"} strokeWidth={1.5} style={{ transform: "rotate(var(--sun))" }} />
          </svg>
          <div
            ref={knob}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="Direction of the sun"
            aria-valuemin={0}
            aria-valuemax={355}
            aria-valuenow={Math.round(drawn)}
            aria-valuetext={words}
            aria-disabled={disabled}
            onKeyDown={(event) => {
              const next = disabled || event.metaKey || event.ctrlKey || event.altKey ? null : directionForKey(event.key, drawn);
              if (next === null) return;
              event.preventDefault();
              onMove(turn(next + north));
            }}
            className={cx(
              "absolute top-1/2 left-1/2 -mt-[15px] -ml-[15px] flex size-[30px] items-center justify-center rounded-full! border bg-surface",
              chosen ? "border-accent text-accent" : "border-dashed border-ink-faint text-ink-faint",
              disabled && "border-line-strong text-ink-faint",
            )}
            style={{ transform: `rotate(var(--sun)) translateY(${-TRACK}px) rotate(calc(-1 * var(--sun)))` }}
          >
            <SunIcon className="size-4" aria-hidden />
          </div>
        </div>
      </div>
      <ol className="mt-1 text-xs text-ink-soft @min-[280px]:hidden">
        {labels.map(({ names }, index) => <li key={names} className="break-words"><span className="figures">{index + 1}</span> {sentence(names)}</li>)}
      </ol>
    </div>
  );
}
