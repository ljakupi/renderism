"use client";

import { memo, useMemo, useState } from "react";
import type { View } from "@renderism/core";
import { estimateFrom, newSunEstimate, TURN_CAP_USD } from "@renderism/core/estimates";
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
    <section aria-labelledby="sun-heading" className="@container mb-6 rounded-2xl border border-line bg-surface px-5 py-4">
      {sides ? <SetSun projectId={projectId} building={sides} views={views} /> : <FindSides projectId={projectId} views={views.length} />}
      {/* Always in sight: what the user has to know before paying for renders with another sun. */}
      <div className="mt-4 grid gap-x-8 gap-y-2 border-t border-line pt-3 text-[13px] leading-snug text-ink-soft @xl:grid-cols-2 [&>p]:max-w-[70ch]">
        <p>Shadows made from images are realistic but approximate, and can differ between views. For accurate shadows, a 3D model file is the better choice. Every new sun position is a new paid render of each view.</p>
        <p>Today this works with images only ({VIEW_TYPE_NAMES}). Using a 3D model file for the sun is coming, SketchUp first; adding one now does not change the shadows.</p>
      </div>
    </section>
  );
});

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
  // Not measured on its own: it is a part of what rendering the views takes, and one request never costs more than its cap.
  const most = Math.min(estimateFrom(history, views).highUsd, TURN_CAP_USD);
  return (
    <>
      <Heading />
      <p className="mt-1 max-w-[70ch] text-[13px] leading-snug text-ink-soft">
        The sun cannot be set yet. It is set against the sides of the building, such as the street side, the garden side or the side with the balcony, and it is not known yet which sides your views show. The assistant can work that out from your views. This renders nothing.
      </p>
      {views === 0 ? (
        <p className="mt-3 text-[13px]">Every view is left out of the renders. Include a view in the list of views first.</p>
      ) : running ? (
        <p className="mt-3 text-[13px]">The assistant is working. If it does not find the sides meanwhile, you can ask for them here once it has finished.</p>
      ) : (
        <Button className="mt-3 h-auto! min-h-9 py-1.5" busy={asking} onClick={() => void ask({ text: "Work out the sides of the building from my views, so that I can set the sun. Do not render anything.", findSides: true })}>
          <span className="whitespace-normal">Find the sides of the building · <span className="whitespace-nowrap">about <span className="figures">{money(most)}</span> at most</span></span>
        </Button>
      )}
      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
    </>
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
    <div className="grid gap-x-6 gap-y-3 @lg:grid-cols-[280px_minmax(0,1fr)] @lg:grid-rows-[auto_1fr] @lg:gap-y-0 @lg:[&>:nth-child(2)]:row-span-2 @lg:[&>:nth-child(2)]:row-start-1">
      <div className="@lg:col-start-2"><Heading /></div>
      <SunDial building={building} direction={shown.direction} chosen={sun !== null} disabled={running} words={words} onMove={(direction) => move({ ...shown, direction })} />
      <div className="min-w-0">
        {/* Room for the lines most suns take, so that the controls stay under the pointer while the words change. */}
        <p aria-live="polite" className="mt-1 min-h-10 @lg:min-h-15 @2xl:min-h-10 max-w-[65ch] break-words text-[14px] leading-5">
          {sun ? <>{words}.</> : "No sun is set yet. Until then the light is what the look says. Drag the sun to its place."}
          {by && <span className="text-ink-soft"> {by === "user" ? "Set by you." : "Chosen by the assistant."}</span>}
        </p>
        <p className="mt-1 text-[13px] text-ink-soft">
          {running ? "The assistant is working. You can move the sun again once it has finished." : "The same in all views. Moving it renders nothing and is free."}
        </p>
        <div className="mt-3 grid gap-x-6 gap-y-3 @2xl:grid-cols-2">
          <label className="block">
            <span className="flex items-baseline justify-between text-[13px] font-medium">Height <span className="figures font-normal text-ink-soft">{Math.round(shown.height)}°</span></span>
            <Range
              min={0} max={HIGHEST_SUN} step={SUN_STEP} value={shown.height} disabled={running}
              aria-label="Height of the sun" aria-valuetext={`${Math.round(shown.height)} degrees above the horizon`}
              onChange={(event) => move({ ...shown, height: Number(event.target.value) })}
            />
            <span className="flex justify-between text-xs text-ink-faint"><span>Low</span><span>High</span></span>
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
                    "inline-flex h-7 flex-1 items-center justify-center rounded-lg border px-1.5 text-[13px] disabled:opacity-50",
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
      <div className="col-span-full flex flex-col gap-3 empty:hidden @lg:mt-3">
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">
            <span className="min-w-0 flex-1 basis-48">The sun is not saved. {error}</span>
            <span className="flex gap-1.5"><Button size="sm" onClick={giveUp}>Undo</Button><Button size="sm" onClick={retry}>Try again</Button></span>
          </div>
        )}
        {others && <p className="text-[13px] break-words text-ink" title={others.names || undefined}>{others.text}</p>}
        {sun && <RenderWithSun projectId={projectId} views={views} ready={saved && !error && !running} />}
      </div>
    </div>
  );
}

/** Which views to render with this sun, and the button that starts it, with its price. `ready`: the sun is stored and the assistant free. */
function RenderWithSun({ projectId, views, ready }: { projectId: string; views: View[]; ready: boolean }) {
  const history = useLive((state) => state.requestHistory);
  const { ask, asking, error } = useAsk(projectId);
  const [chosenId, setChosenId] = useState("all");
  const one = views.find((view) => view.id === chosenId);
  const chosen = one ? [one] : views;
  if (!views.length) return <p className="text-[13px]">Every view is left out of the renders. Include the views to render in the list of views.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-40 @lg:max-w-80">
          <span className="mb-1 block text-[13px] font-medium">Views to render</span>
          <Select value={one?.id ?? "all"} onChange={(event) => setChosenId(event.target.value)}>
            <option value="all">All views</option>
            {views.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
          </Select>
        </label>
        <Button
          variant="primary" className="h-auto! min-h-9 py-1.5" busy={asking} disabled={!ready}
          onClick={() => void ask({ text: `Render ${chosen.length === 1 ? "this view" : "these views"} with the sun as I set it: ${inWords(chosen.map((view) => view.name))}.`, newSun: { views: chosen.map((view) => view.id) } })}
        >
          <span className="whitespace-normal">Render {count(chosen.length, "view", "views")} · <span className="figures whitespace-nowrap">{estimateRange(newSunEstimate(history, chosen.length))}</span></span>
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-ink-soft">The price is an estimate of the assistant&apos;s work and the images together. Earlier versions stay.</p>
      {error && <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>}
    </div>
  );
}
