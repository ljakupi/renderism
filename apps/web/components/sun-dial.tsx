import { Sun as SunIcon } from "lucide-react";
import { turn, type BuildingSides } from "@renderism/core/sun";
import { at, sideLabels, sentence, wallLines } from "@/lib/sun";
import { cx } from "./ui";

/** The drawing, in px: how far from its middle the sun stands, the walls of the building, and where the names of its sides begin. */
const DISC = 134;
const SUN_AT = 57;
const SUN_SIZE = 18;
const WALLS = 25;
const NAMES = 72;
/** More sides than this, or a longer name, and the names would run into each other around the drawing. */
const MOST_NAMED = 4;
const LONGEST_NAME = 20;

/**
 * A drawing of the building from above with the names of its sides, and the sun where it stands, with the
 * way its light falls. It is only looked at, so it has the look of a drawing and none of a control, and it
 * shows no shadows, which nothing here could work out. North is at the top when it is known, else the side
 * that faces 0. `words`: the sun in words, for screen readers.
 */
export function SunDial({ building, direction, words }: { building: BuildingSides; direction: number; words: string }) {
  const north = building.north ?? 0;
  const drawn = turn(direction - north);
  const sides = building.sides.map((side) => ({ ...side, faces: turn(side.faces - north) }));
  const labels = sideLabels(sides);
  const numbered = sides.length > MOST_NAMED || labels.some(({ names }) => names.length > LONGEST_NAME);
  const [x, y] = at(drawn, SUN_AT);
  return (
    <div className={cx("flex flex-col gap-2 @lg:row-span-2 @lg:row-start-1", numbered && "@lg:@max-[680px]:contents @min-[680px]:w-75 @min-[680px]:flex-row @min-[680px]:items-center @min-[680px]:gap-3")}>
      <div className={cx("relative mx-auto h-[134px] w-[134px] shrink-0", numbered ? "@lg:row-span-2 @lg:row-start-1" : "@min-[680px]:h-[172px] @min-[680px]:w-[272px]")}>
        {!numbered && labels.map(({ faces, names }) => {
          const [nameX, nameY] = at(faces, NAMES);
          const [across, down] = at(faces, 50);
          return (
            <span
              key={names}
              title={names}
              className="absolute line-clamp-3 w-max max-w-[62px] @max-[680px]:hidden! text-center text-xs leading-[14px] break-words hyphens-auto text-ink-soft data-[wide=true]:line-clamp-2 data-[wide=true]:max-w-[200px]"
              data-wide={Math.abs(across) < 20}
              style={{ left: `calc(50% + ${nameX}px)`, top: `calc(50% + ${nameY}px)`, transform: `translate(${across - 50}%, ${down - 50}%)` }}
            >
              {sentence(names)}
            </span>
          );
        })}
        <svg
          role="img" aria-label={`The building from above: ${words}`}
          viewBox={`${-DISC / 2} ${-DISC / 2} ${DISC} ${DISC}`} width={DISC} height={DISC} className="absolute top-1/2 left-1/2 -translate-1/2"
        >
          <path d={wallLines(sides, WALLS).map(({ from, to }) => `M${from.join(",")}L${to.join(",")}`).join("")} fill="none" className="stroke-ink" strokeWidth={2} strokeLinecap="round" />
          {/* Where the names have no room around the drawing, a number at each side stands for its name in the list beside it. */}
          <g className={cx("figures fill-ink-soft", !numbered && "@min-[680px]:hidden")} fontSize={12} textAnchor="middle">
            {labels.map(({ faces, names }, index) => {
              const [numberX, numberY] = at(faces, WALLS - 9);
              return <text key={names} x={numberX} y={numberY + 4}>{index + 1}</text>;
            })}
          </g>
          {building.north !== null && (
            // In the middle of the building, where the sun never is.
            <g className="fill-ink-soft">
              <path d="M-5,-5l3,6h-6z" />
              <text x={4} y={4} textAnchor="middle" fontSize={11}>N</text>
            </g>
          )}
          {/* The way the light falls, from the sun towards the building. */}
          <path d={`M0,${-SUN_AT + SUN_SIZE / 2 + 1}v9m-3,-3.5l3,3.5l3,-3.5`} fill="none" className="stroke-ink-soft" strokeWidth={1.5} transform={`rotate(${drawn})`} />
          <SunIcon x={x - SUN_SIZE / 2} y={y - SUN_SIZE / 2} width={SUN_SIZE} height={SUN_SIZE} className="text-ink" aria-hidden />
        </svg>
      </div>
      <ol
        className={cx(
          "min-w-0 text-xs leading-4 text-ink-soft",
          numbered ? "@lg:@max-[680px]:col-span-full @lg:@max-[680px]:flex @lg:@max-[680px]:flex-wrap @lg:@max-[680px]:gap-x-4 @min-[680px]:flex-1" : "@min-[680px]:hidden",
        )}
      >
        {labels.map(({ names }, index) => (
          <li key={names} title={names} className={cx("flex min-w-0 gap-1.5", labels.length > MOST_NAMED ? "@lg:[&>span:last-child]:line-clamp-1" : "@lg:[&>span:last-child]:line-clamp-3")}>
            <span className="figures">{index + 1}</span><span className="min-w-0 break-words">{sentence(names)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
