import { ArrowUp, Images, Loader2, MessageSquare, MousePointer2, PanelLeftClose, Settings2, SquareSplitHorizontal, Upload, type LucideIcon } from "lucide-react";
import { Mark, Wordmark } from "@/components/logo";
import { ElevationDrawing } from "./drawing";

const PHASES = ["Model", "Look", "Render", "Deliver"];
const TOOLS: Array<{ icon: LucideIcon; name: string; key: string }> = [
  { icon: MousePointer2, name: "Select", key: "V" },
  { icon: SquareSplitHorizontal, name: "Compare with the original", key: "C" },
];
const VIEWS = [
  { name: "Street side", state: "Version 2 of 3" },
  { name: "Garden side", state: "Rendering" },
  { name: "Entrance", state: "Version 1 of 1" },
  { name: "Roof terrace", state: "Not rendered" },
];

/**
 * A still picture of the layout every project screen follows: the phases across the top are what
 * you do, the views down the left are what you do it to. Nothing in it is wired up.
 */
export function ShellPicture() {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-paper shadow-float" role="img" aria-label="Picture of the layout of a project screen">
      <div className="grid h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 border-b border-line bg-surface px-4">
        <span className="flex items-center gap-4">
          <Mark size={28} />
          <span className="h-5 w-px bg-line" />
          <span className="text-[13px] font-medium">Hillside house</span>
        </span>
        <ol className="flex h-full items-stretch gap-7">
          {PHASES.map((phase) => (
            <li key={phase} className="relative flex items-center">
              <span className={phase === "Render" ? "text-[13px] font-semibold text-ink" : "text-[13px] text-ink-faint"}>{phase}</span>
              {phase === "Render" && <span className="absolute inset-x-0 bottom-2 mx-auto size-1.5 rounded-full bg-accent" />}
            </li>
          ))}
        </ol>
        <span className="flex items-center justify-end gap-3">
          <span className="flex h-7 items-center gap-2 rounded-full border border-line bg-paper pl-2 pr-2.5 text-xs text-ink-soft">
            <Loader2 className="size-3.5 text-accent" />
            <span className="figures">Rendering 1 of 2</span>
          </span>
          <span className="figures text-[13px] text-ink">$1.84 <span className="text-ink-faint">of $20.00</span></span>
          <Settings2 className="size-4 text-ink-soft" />
        </span>
      </div>

      <div className="flex min-h-[560px]">
        <div className="shrink-0 py-3 pl-3">
          <ul className="flex w-[50px] flex-col gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
            {TOOLS.map(({ icon: Icon, name, key }, index) => (
              <li key={name} title={`${name} (${key})`} className={index === 0 ? "flex size-9 items-center justify-center rounded-xl bg-accent text-white" : "flex size-9 items-center justify-center rounded-xl text-ink-soft"}>
                <Icon className="size-[18px]" />
              </li>
            ))}
            <li className="mx-1.5 my-0.5 h-px bg-line" />
            <li title="Assistant (A)" className="flex size-9 items-center justify-center rounded-xl bg-sunken text-ink"><MessageSquare className="size-[18px]" /></li>
          </ul>
        </div>

        <div className="w-[228px] shrink-0 py-3 pl-3">
          <div className="rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float">
            <div className="flex items-center justify-between pb-1 pl-1">
              <span className="text-[15px] font-semibold">Views <span className="figures font-normal text-ink-faint">{VIEWS.length}</span></span>
              <PanelLeftClose className="size-4 text-ink-soft" />
            </div>
            <ul className="space-y-0.5">
              {VIEWS.map((view, index) => (
                <li key={view.name} className={index === 0 ? "flex items-center gap-2.5 rounded-xl border border-accent bg-surface p-1.5" : "flex items-center gap-2.5 rounded-xl border border-transparent p-1.5"}>
                  <span className="flex h-9 w-[52px] shrink-0 items-center justify-center rounded-md bg-sunken text-ink-faint ring-1 ring-line">
                    <Images className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[13px] font-medium">{view.name}</span>
                    <span className="figures block truncate text-xs text-ink-faint">{view.state}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-1 flex items-center gap-1.5 border-t border-trace-line px-1.5 pt-2 text-[13px] text-ink-soft">
              <Upload className="size-4" /> Add views
            </p>
          </div>
        </div>

        <div className="drafting-grid relative min-w-0 flex-1">
          <div className="absolute left-6 top-6">
            <Wordmark className="block text-[54px]" />
            <p className="mt-4 max-w-[16ch] text-[22px] leading-tight text-ink">Photographs of buildings that are not built yet.</p>
          </div>
          <ElevationDrawing className="absolute bottom-5 left-6 right-6 top-[190px] h-[calc(100%-210px)] w-[calc(100%-48px)]" />
        </div>

        <div className="flex w-[300px] shrink-0 flex-col border-l border-line bg-surface">
          <p className="border-b border-line px-4 py-3 text-[15px] font-semibold">Assistant</p>
          <div className="flex flex-1 flex-col justify-end gap-3 p-4 text-[13px]">
            <p className="ml-8 rounded-2xl rounded-br-md bg-accent-soft px-3 py-2">Make the brick on the garden side a little darker.</p>
            <p>The garden side is rendering again with the darker brick. The other views keep theirs.</p>
          </div>
          <div className="border-t border-line p-3">
            <div className="flex items-center justify-between rounded-lg border border-line-strong px-3 py-2 text-[13px] text-ink-faint">
              Ask for renders or changes
              <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-white"><ArrowUp className="size-4" /></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
