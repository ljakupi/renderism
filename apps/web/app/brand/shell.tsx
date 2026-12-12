import { Check, ChevronDown, Download, Eye, EyeOff, MessageSquare, MousePointer2, Settings2, SquareDashedMousePointer, SquareSplitHorizontal, ZoomIn, type LucideIcon } from "lucide-react";
import { Logo, Wordmark } from "@/components/logo";
import { ElevationDrawing } from "./drawing";

const PHASES = ["Model", "Look", "Render", "Deliver"];
const TOOLS: Array<{ icon: LucideIcon; name: string }> = [
  { icon: MousePointer2, name: "Select" },
  { icon: SquareSplitHorizontal, name: "Compare with the original" },
  { icon: SquareDashedMousePointer, name: "Mark a region" },
  { icon: ZoomIn, name: "Zoom" },
  { icon: Check, name: "Approve" },
  { icon: Download, name: "Download" },
];
const VIEWS = [
  { name: "Street front", note: "Approved", shown: true },
  { name: "Garden side", note: "2 versions", shown: true },
  { name: "Entrance", note: "Needs changes", shown: true },
  { name: "Roof terrace", note: "Left out", shown: false },
];

/** A still picture of the layout every project screen follows. Nothing in it is wired up. */
export function ShellPicture() {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-paper shadow-float" aria-label="Picture of the app's layout">
      <div className="flex h-14 items-center gap-4 border-b border-line bg-surface px-4">
        <Logo />
        <span className="h-5 w-px bg-line" aria-hidden />
        <span className="flex items-center gap-1 text-[13px] font-medium">Hillside house <ChevronDown className="size-3.5 text-ink-faint" /></span>
        <ol className="mx-auto flex h-full items-stretch gap-7">
          {PHASES.map((phase) => (
            <li key={phase} className="relative flex items-center">
              <span className={phase === "Render" ? "text-[13px] font-semibold text-ink" : "text-[13px] text-ink-faint"}>{phase}</span>
              {phase === "Render" && <span className="absolute inset-x-0 bottom-2 mx-auto size-1.5 rounded-full bg-accent" aria-hidden />}
            </li>
          ))}
        </ol>
        <span className="figures text-[13px] text-ink">$1.84 <span className="text-ink-faint">of $20.00</span></span>
        <Settings2 className="size-4 text-ink-soft" />
      </div>

      <div className="drafting-grid relative grid grid-cols-[72px_1fr]">
        <div className="p-4">
          <ul className="flex flex-col gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
            {TOOLS.map(({ icon: Icon, name }, index) => (
              <li key={name} title={name} className={index === 0 ? "flex size-9 items-center justify-center rounded-xl bg-accent text-white" : "flex size-9 items-center justify-center rounded-xl text-ink-soft"}>
                <Icon className="size-[18px]" aria-label={name} />
              </li>
            ))}
            <li className="mx-1.5 my-1 h-px bg-line" aria-hidden />
            <li title="Assistant" className="flex size-9 items-center justify-center rounded-xl text-ink-soft"><MessageSquare className="size-[18px]" aria-label="Assistant" /></li>
          </ul>
        </div>

        <div className="relative min-h-[560px]">
          <div className="absolute left-4 top-10">
            <Wordmark className="block text-[54px]" />
            <p className="mt-4 max-w-[16ch] text-[22px] leading-tight text-ink">Photographs of buildings that are not built yet.</p>
          </div>
          <ElevationDrawing className="absolute bottom-5 left-[290px] right-[270px] top-[140px] h-[calc(100%-160px)] w-[calc(100%-560px)]" />

          <div className="absolute right-5 top-5 w-64 rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float">
            <p className="px-1 pb-2 text-[15px] font-semibold">Views</p>
            <ul className="space-y-1.5">
              {VIEWS.map((view, index) => (
                <li key={view.name} className={index === 0 ? "flex items-center gap-3 rounded-xl border border-accent bg-surface p-1.5" : "flex items-center gap-3 rounded-xl p-1.5"}>
                  <span className="h-9 w-12 shrink-0 rounded-md border border-line bg-sunken" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={view.shown ? "block truncate text-[13px] font-medium" : "block truncate text-[13px] font-medium text-ink-faint"}>{view.name}</span>
                    <span className="block truncate text-xs text-ink-faint">{view.note}</span>
                  </span>
                  {view.shown ? <Eye className="size-4 text-ink-soft" aria-label="Included" /> : <EyeOff className="size-4 text-ink-faint" aria-label="Left out" />}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
