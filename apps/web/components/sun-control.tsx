"use client";

import { memo, useMemo, useState } from "react";
import type { Project, View } from "@renderism/core";
import { findSidesLimit, newSunEstimate } from "@renderism/core/estimates";
import { sameSun, SUN_LIGHTS, sunName, type BuildingSides, type StoredSun, type SunLight } from "@renderism/core/sun";
import { routeOf } from "@renderism/core/view-route";
import { api, count, inWords, money } from "@/lib/client";
import { useLive, useLiveProject } from "@/lib/live";
import { VIEW_TYPE_NAMES } from "@/lib/model-files";
import { saveLatest } from "@/lib/save-queue";
import { estimateRange } from "@/lib/spending";
import { otherSunLine, sentence } from "@/lib/sun";
import { SunDial } from "./sun-dial";
import { Button, cx, ErrorNote, Select } from "./ui";

/**
 * The sun of the project, the same in every view: where it stands around the building, as the assistant
 * read it from the views, and why. Only its light can be chosen, which renders nothing; a button with the
 * price starts the renders.
 */
export const SunControl = memo(function SunControl({ projectId }: { projectId: string }) {
  const sides = useLive((state) => state.project.sides, (a, b) => JSON.stringify(a) === JSON.stringify(b));
  const sun = useLive(
    (state) => state.project.sun,
    (a, b) => a === b || (a !== null && b !== null && sameSun(a, b) && a.why === b.why && a.lightBy === b.lightBy),
  );
  const allViews = useLive((state) => state.views);
  const views = useMemo(() => allViews.filter((view) => view.included && routeOf(view) === "image"), [allViews]);
  return (
    // Below the renders where the canvas is too narrow to show both: the renders come first (`RenderCanvas`).
    <section id="sun" tabIndex={-1} aria-labelledby="sun-heading" className="@container order-last mt-6 rounded-2xl border border-line bg-surface px-5 py-2.5 @lg:order-none @lg:mt-0 @lg:mb-5">
      {sides && sun ? <ShownSun projectId={projectId} building={sides} sun={sun} views={views} /> : <FindSun projectId={projectId} views={views.length} sidesKnown={sides !== null} />}
      {/* Always in sight: what the user has to know before paying for renders with another sun. */}
      <div className="mt-2 grid gap-x-5 gap-y-2 border-t border-line pt-2 text-xs leading-4 text-ink-soft @lg:grid-cols-[1.15fr_1fr] [&>p]:max-w-[70ch]">
        <p>Read from your images, the sun is approximate; shadows can differ between views. A new light is a new paid render of each view.</p>
        <p>For exact shadows, 3D model files are better. They are coming; today only images work ({VIEW_TYPE_NAMES}).</p>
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
      See the sun and choose its light, below the views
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

/** Without the sides of the building and the sun there is nothing to show: why, and the way out. */
function FindSun({ projectId, views, sidesKnown }: { projectId: string; views: number; sidesKnown: boolean }) {
  const running = useLive((state) => state.agent.running);
  const history = useLive((state) => state.requestHistory);
  const { ask, asking, error } = useAsk(projectId);
  return (
    <div className="flex flex-col gap-x-8 gap-y-3 @2xl:flex-row @2xl:items-center">
      <div className="min-w-0 flex-1">
        <Heading />
        <p className="mt-1 max-w-[70ch] text-[13px] leading-snug text-ink-soft">
          {sidesKnown
            ? "The sides of the building are known, but not yet where the sun stands in your views."
            : "It is not known yet where the sun stands in your views, and on which side of the building each of them is."}{" "}
          The assistant can work that out from your views, from the shadows drawn in them and from what is light and dark. Then you can choose the light here.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 @2xl:max-w-72">
        {views === 0 ? (
          <p className="text-[13px]">Every view is left out of the renders. Include a view in the list of views first.</p>
        ) : running ? (
          <p className="text-[13px]">The assistant is working. If it does not find the sun meanwhile, you can ask for it here once it has finished.</p>
        ) : (
          <Button className="h-auto! min-h-9 self-start py-1.5" busy={asking} onClick={() => void ask({ text: "Work out the sides of the building and where the sun stands from my views. Do not render anything.", findSides: true })}>
            <span className="whitespace-normal">Find the sides and the sun · <span className="whitespace-nowrap">about <span className="figures">{money(findSidesLimit(history, views))}</span> at most</span></span>
          </Button>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </div>
  );
}

const LIGHTS: Record<SunLight, string> = { clear: "Clear", soft: "Soft", overcast: "Overcast" };

/** The light of the sun: shown at once where the user chooses another, and saved by itself. When it cannot be saved, the stored one shows again. */
function useLight(projectId: string, stored: SunLight) {
  const { dispatch } = useLiveProject();
  const [chosen, setChosen] = useState<SunLight | null>(null);
  const [error, setError] = useState("");
  const [saver] = useState(() =>
    saveLatest(
      async (light: SunLight) => {
        const { project } = await api<{ project: Project }>(`/api/projects/${projectId}/sun`, { method: "PUT", json: { light } });
        dispatch({ type: "project.updated", project });
      },
      (message) => {
        setError(message);
        setChosen(null);
      },
    ),
  );
  const choose = (light: SunLight) => {
    setError("");
    setChosen(light);
    saver.save(light);
  };
  return { light: chosen ?? stored, saved: chosen === null, error, choose, clearError: () => setError("") };
}

/** The sun the assistant read from the views, with its explanation; only its light can be chosen. */
function ShownSun({ projectId, building, sun, views }: { projectId: string; building: BuildingSides; sun: StoredSun; views: View[] }) {
  const running = useLive((state) => state.agent.running);
  const artifacts = useLive((state) => state.artifacts);
  const { light, saved, error, choose, clearError } = useLight(projectId, sun.light);
  const shown = useMemo(() => ({ ...sun, light }), [sun, light]);
  const others = useMemo(() => otherSunLine(views, artifacts, shown), [views, artifacts, shown]);
  const words = sentence(sunName(shown, building));
  return (
    <div className="grid gap-x-6 gap-y-3 @lg:gap-y-2 @lg:grid-cols-[auto_minmax(0,1fr)] @lg:grid-rows-[auto_1fr] @4xl:grid-cols-[auto_minmax(0,1fr)_280px]">
      <SunDial building={building} direction={sun.direction} words={words} />
      <div className="min-w-0 @lg:col-start-2 @lg:row-start-1">
        {/* The heading and the sentence run on as one text, so that the card is no higher for saying why the sun stays where it is. */}
        <div className="max-w-[70ch] text-[13px] leading-[18px] [&>*]:inline">
          <Heading />{" "}
          <p className="ml-1.5 text-ink-soft">Direction and height are fixed: a render keeps the light of your images. A 3D model file can change that, but not yet.</p>
        </div>
        <p aria-live="polite" className="mt-1 max-w-[65ch] text-[14px] leading-5 break-words">{words}.</p>
        <p className="mt-1 max-w-[70ch] text-[13px] leading-[18px] break-words text-ink-soft">{sun.why}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 @lg:col-start-2 @lg:row-start-2 @4xl:col-start-3 @4xl:row-start-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span id="sun-light" className="text-[13px] font-medium">Light</span>
          <div role="group" aria-labelledby="sun-light" className="flex gap-1">
            {SUN_LIGHTS.map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={light === each}
                disabled={running}
                onClick={() => choose(each)}
                className={cx(
                  "inline-flex h-9 items-center justify-center rounded-lg border px-1 text-[13px] @lg:px-2 disabled:opacity-50",
                  light === each ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-ink-soft hover:text-ink",
                )}
              >
                {LIGHTS[each]}
              </button>
            ))}
          </div>
          <p className="line-clamp-3 min-w-0 flex-1 basis-36 text-xs leading-4 break-words text-ink-soft" title={running ? undefined : others?.names || undefined}>
            {running ? "The assistant is working. Please wait." : others?.text}
          </p>
        </div>
        {error && <ErrorNote>The light was not saved, so it is as it was before. {error}</ErrorNote>}
        <RenderWithSun projectId={projectId} views={views} ready={saved && !running} onStart={clearError} />
      </div>
    </div>
  );
}

/** Which views to render with this sun, and the button that starts it, with its price. `ready`: the light is stored and the assistant free. */
function RenderWithSun({ projectId, views, ready, onStart }: { projectId: string; views: View[]; ready: boolean; onStart: () => void }) {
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
        onClick={() => {
          onStart();
          void ask({ text: `Render ${chosen.length === 1 ? "this view" : "these views"} with the sun and the light as they are set: ${inWords(chosen.map((view) => view.name))}.`, newSun: { views: chosen.map((view) => view.id) } });
        }}
      >
        <span className="whitespace-normal">Render {count(chosen.length, "view", "views")} · <span className="whitespace-nowrap">about <span className="figures">{estimateRange(newSunEstimate(history, chosen.length))}</span></span></span>
      </Button>
      {error && <div className="basis-full"><ErrorNote>{error}</ErrorNote></div>}
    </div>
  );
}
