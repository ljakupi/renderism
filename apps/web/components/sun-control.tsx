"use client";

import { memo, useMemo, useState } from "react";
import type { View } from "@renderism/core";
import { findSidesLimit, newSunEstimate } from "@renderism/core/estimates";
import { SUN_LIGHTS, sunName, type BuildingSides, type SunLight } from "@renderism/core/sun";
import { api, count, inWords, money } from "@/lib/client";
import { useLive } from "@/lib/live";
import { VIEW_TYPE_NAMES } from "@/lib/model-files";
import { estimateRange } from "@/lib/spending";
import { firstSun, HIGHEST_SUN, otherSunLine, sentence, SUN_STEP } from "@/lib/sun";
import { SunDial } from "./sun-dial";
import { Button, cx, ErrorNote, Range, Select } from "./ui";
import { useSun } from "./use-sun";

/**
 * The sun of the project, the same in every view: where it stands around the building, how high, and the
 * light. Setting it renders nothing; a button with the price starts the renders.
 */
export const SunControl = memo(function SunControl({ projectId }: { projectId: string }) {
  const sides = useLive((state) => state.project.sides, (a, b) => JSON.stringify(a) === JSON.stringify(b));
  const allViews = useLive((state) => state.views);
  const views = useMemo(() => allViews.filter((view) => view.included), [allViews]);
  return (
    // Below the renders where the canvas is too narrow to show both: the renders come first (`RenderCanvas`).
    <section id="sun" tabIndex={-1} aria-labelledby="sun-heading" className="@container order-last mt-6 rounded-2xl border border-line bg-surface px-5 py-3 @lg:order-none @lg:mt-0 @lg:mb-5">
      {sides ? <SetSun projectId={projectId} building={sides} views={views} /> : <FindSides projectId={projectId} views={views.length} />}
      {/* Always in sight: what the user has to know before paying for renders with another sun. */}
      <div className="mt-3 grid gap-x-8 gap-y-2 border-t border-line pt-2.5 text-xs leading-4 text-ink-soft @lg:grid-cols-2 [&>p]:max-w-[70ch]">
        <p>Shadows made from images are approximate and can differ between views. Every new sun position is a new paid render of each view.</p>
        <p>A 3D model file is the better choice for accurate shadows. That is coming, SketchUp first. For now only images work ({VIEW_TYPE_NAMES}).</p>
      </div>
    </section>
  );
});

/** Leads to the control where it stands below the renders. */
export function SunBelow() {
  return (
    <button
      type="button" className="mb-4 self-start text-left text-[13px] font-medium text-accent hover:text-accent-deep @lg:hidden"
      onClick={() => {
        const control = document.getElementById("sun");
        control?.scrollIntoView({ block: "start" });
        control?.focus({ preventScroll: true });
      }}
    >
      Set the sun, below the views
    </button>
  );
}

const Heading = () => <h3 id="sun-heading" className="text-[15px] font-semibold">Sun</h3>;

/** Asks the assistant for something about the sun; what it answers comes over the project's events. */
function useAsk(projectId: string) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  async function ask(json: { text: string; newSun?: { views: string[] }; findSides?: true }) {
    setError("");
    setAsking(true);
    await api(`/api/projects/${projectId}/chat`, { method: "POST", json }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    setAsking(false);
  }
  return { ask, asking, error };
}

/** Before the sides of the building are known there is nothing to set the sun against: why, and the way out. */
function FindSides({ projectId, views }: { projectId: string; views: number }) {
  const running = useLive((state) => state.agent.running);
  const history = useLive((state) => state.requestHistory);
  const { ask, asking, error } = useAsk(projectId);
  return (
    <div className="flex flex-col gap-x-8 gap-y-3 @2xl:flex-row @2xl:items-center">
      <div className="min-w-0 flex-1">
        <Heading />
        <p className="mt-1 max-w-[70ch] text-[13px] leading-snug text-ink-soft">
          The sun is set against the sides of the building, such as the street side or the side with the balcony, and which of them your views show is not known yet. The assistant can work that out from your views. Then you can set the sun here.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 @2xl:max-w-72">
        {views === 0 ? (
          <p className="text-[13px]">Every view is left out of the renders. Include a view in the list of views first.</p>
        ) : running ? (
          <p className="text-[13px]">The assistant is working. If it does not find the sides meanwhile, you can ask for them here once it has finished.</p>
        ) : (
          <Button className="h-auto! min-h-9 self-start py-1.5" busy={asking} onClick={() => void ask({ text: "Work out the sides of the building from my views, so that I can set the sun. Do not render anything.", findSides: true })}>
            <span className="whitespace-normal">Find the sides of the building · <span className="whitespace-nowrap">about <span className="figures">{money(findSidesLimit(history, views))}</span> at most</span></span>
          </Button>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </div>
  );
}

const LIGHTS: Record<SunLight, string> = { clear: "Clear", soft: "Soft", overcast: "Overcast" };

function SetSun({ projectId, building, views }: { projectId: string; building: BuildingSides; views: View[] }) {
  const running = useLive((state) => state.agent.running);
  const artifacts = useLive((state) => state.artifacts);
  const { sun, by, saved, error, move, retry, giveUp } = useSun(projectId);
  const shown = sun ?? firstSun(building.sides);
  const others = useMemo(() => otherSunLine(views, artifacts, sun), [views, artifacts, sun]);
  const words = sentence(sunName(shown, building));
  return (
    <div className="grid gap-x-6 gap-y-3 @lg:grid-cols-[auto_minmax(0,1fr)] @lg:grid-rows-[auto_1fr] @lg:gap-y-2 @4xl:grid-cols-[auto_minmax(0,1fr)_280px]">
      <SunDial building={building} direction={shown.direction} chosen={sun !== null} disabled={running} words={words} onMove={(direction) => move({ ...shown, direction })} />
      <div className="min-w-0 @lg:col-start-2 @lg:row-start-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <Heading />
          {/* Both lines keep their room, so that the controls below stay where they are when the assistant starts or ends. */}
          <p className="grid min-w-0 text-[13px] text-ink-soft *:col-start-1 *:row-start-1">
            <span className={cx(running && "invisible")}>Same in all views. Moving it is free.</span>
            <span className={cx(!running && "invisible")}>The assistant is working. Please wait.</span>
          </p>
        </div>
        {/* Room for the lines most suns take, so that the controls stay under the pointer while the words change. */}
        <p aria-live="polite" className="mt-1 min-h-10 max-w-[65ch] text-[14px] leading-5 break-words">
          {sun ? <>{words}.</> : "No sun is set yet. Until then the light is what the look says. Drag the sun to its place."}
          {by && <span className="text-ink-soft"> {by === "user" ? "Set by you." : "Chosen by the assistant."}</span>}
        </p>
        <div className="mt-1.5 grid grid-cols-1 gap-x-5 gap-y-2 @lg:grid-cols-[minmax(0,1fr)_auto]">
          <label className="block">
            <span className="flex items-baseline justify-between text-[13px] font-medium">Height <span className="figures font-normal text-ink-soft">{Math.round(shown.height)}°</span></span>
            <span className="mt-1 flex h-7 items-center gap-2 text-xs text-ink-faint">
              <span className="@lg:max-@2xl:hidden">Low</span>
              <Range
                min={0} max={HIGHEST_SUN} step={SUN_STEP} value={shown.height} disabled={running} className="min-w-0"
                aria-label="Height of the sun" aria-valuetext={`${Math.round(shown.height)} degrees above the horizon`}
                onChange={(event) => move({ ...shown, height: Number(event.target.value) })}
              />
              <span className="@lg:max-@2xl:hidden">High</span>
            </span>
          </label>
          <div>
            <span id="sun-light" className="block text-[13px] font-medium">Light</span>
            <div role="group" aria-labelledby="sun-light" className="mt-1 flex gap-1">
              {SUN_LIGHTS.map((light) => (
                <button
                  key={light}
                  type="button"
                  aria-pressed={sun?.light === light}
                  disabled={running}
                  onClick={() => move({ ...shown, light })}
                  className={cx(
                    "inline-flex h-7 flex-1 items-center justify-center rounded-lg border px-1 @lg:px-2 text-[13px] disabled:opacity-50",
                    sun?.light === light ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  {LIGHTS[light]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {sun && (
        <div className="min-w-0 @lg:col-start-2 @lg:row-start-2 @4xl:col-start-3 @4xl:row-start-1">
          <RenderWithSun projectId={projectId} views={views} ready={saved && !error && !running} others={others} />
        </div>
      )}
      {error && (
        <div role="alert" className="col-span-full flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">
          <span className="min-w-0 flex-1 basis-48">The sun is not saved. {error}</span>
          <span className="flex gap-1.5"><Button size="sm" onClick={giveUp}>Undo</Button><Button size="sm" onClick={retry}>Try again</Button></span>
        </div>
      )}
    </div>
  );
}

/** Which views to render with this sun, and the button that starts it, with its price. `ready`: the sun is stored and the assistant free; `others`: the views rendered with another sun. */
function RenderWithSun({ projectId, views, ready, others }: { projectId: string; views: View[]; ready: boolean; others: ReturnType<typeof otherSunLine> }) {
  const history = useLive((state) => state.requestHistory);
  const { ask, asking, error } = useAsk(projectId);
  const [chosenId, setChosenId] = useState("all");
  const one = views.find((view) => view.id === chosenId);
  const chosen = one ? [one] : views;
  if (!views.length) return <p className="text-[13px]">Every view is left out of the renders. Include the views to render in the list of views.</p>;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select aria-label="Views to render" className="w-auto! min-w-0 flex-1 basis-[92px] @lg:max-w-80" value={one?.id ?? "all"} onChange={(event) => setChosenId(event.target.value)}>
        <option value="all">All views</option>
        {views.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
      </Select>
      <Button
        variant="primary" className="h-auto! min-h-9 py-1.5" busy={asking} disabled={!ready}
        onClick={() => void ask({ text: `Render ${chosen.length === 1 ? "this view" : "these views"} with the sun as I set it: ${inWords(chosen.map((view) => view.name))}.`, newSun: { views: chosen.map((view) => view.id) } })}
      >
        <span className="whitespace-normal">Render {count(chosen.length, "view", "views")} · <span className="whitespace-nowrap">about <span className="figures">{estimateRange(newSunEstimate(history, chosen.length))}</span></span></span>
      </Button>
      {others && <p className="line-clamp-3 min-w-0 basis-full text-xs leading-4 break-words text-ink-soft" title={others.names || undefined}>{others.text}</p>}
      {error && <div className="basis-full"><ErrorNote>{error}</ErrorNote></div>}
    </div>
  );
}
