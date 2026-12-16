import {
  ArrowLeftRight, Box, Camera, Check, ChevronDown, ChevronUp, CircleAlert, Crosshair, Download, Eye, EyeOff, Highlighter, ImagePlus, Images, Lasso, Layers, MessageSquare, MousePointer2, PanelLeftClose, Pencil, PencilRuler, Ruler, Settings2,
  Sofa, Spline, SquareDashedMousePointer, SquareSplitHorizontal, Sun, SwatchBook, Trash2, Trees, Undo2, Upload, X, ZoomIn, ZoomOut, Maximize, type LucideIcon,
} from "lucide-react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Logo, Mark, Wordmark } from "@/components/logo";
import { Badge, Button, Input, Range, Select } from "@/components/ui";
import { ShellPicture } from "./shell";

export const metadata: Metadata = { title: "Brand · Renderism" };

type Swatch = { name: string; token: string; use: string; dark?: boolean };

/** The value of each colour token, read from globals.css so this page never repeats it. */
function tokenValues(): Map<string, string> {
  const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");
  return new Map([...css.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map(([, token = "", value = ""]) => [token, value.trim().toUpperCase()]));
}
const GROUND: Swatch[] = [
  { name: "Paper", token: "paper", use: "The page behind everything" },
  { name: "Surface", token: "surface", use: "Bars, cards, fields" },
  { name: "Sunken", token: "sunken", use: "Wells, hover, image placeholders" },
  { name: "Line", token: "line", use: "Hairlines" },
  { name: "Concrete", token: "concrete", use: "Construction lines, disabled" },
  { name: "Graphite", token: "ink", use: "Text", dark: true },
];
const BRAND: Swatch[] = [
  { name: "Blueprint", token: "accent", use: "Actions, current phase, selected tool, links", dark: true },
  { name: "Blueprint deep", token: "accent-deep", use: "Hover and pressed", dark: true },
  { name: "Blueprint wash", token: "accent-soft", use: "Selected rows, quiet badges" },
  { name: "Canary", token: "trace", use: "Marked regions, text selection" },
  { name: "Canary paper", token: "trace-soft", use: "Notes and the floating list panel" },
];
const STATUS: Swatch[] = [
  { name: "Approved", token: "good", use: "Approved, done", dark: true },
  { name: "Attention", token: "warn", use: "Needs changes, close to budget", dark: true },
  { name: "Problem", token: "bad", use: "Failed, over budget, delete", dark: true },
];

const ICONS: Array<{ icon: LucideIcon; means: string }> = [
  { icon: MousePointer2, means: "Select" }, { icon: SquareSplitHorizontal, means: "Compare" },
  { icon: SquareDashedMousePointer, means: "Mark a region" }, { icon: ZoomIn, means: "Zoom in" },
  { icon: ZoomOut, means: "Zoom out" }, { icon: Maximize, means: "Fit to the canvas" },
  { icon: Check, means: "Approve" }, { icon: Download, means: "Download" },
  { icon: Upload, means: "Add files" }, { icon: ImagePlus, means: "Add a reference photo" },
  { icon: Images, means: "Views" }, { icon: Layers, means: "Versions" },
  { icon: SwatchBook, means: "Materials" }, { icon: Camera, means: "Camera and lens" },
  { icon: Sun, means: "Light" }, { icon: Trees, means: "Outside" },
  { icon: Sofa, means: "Inside" }, { icon: Ruler, means: "Size" },
  { icon: PencilRuler, means: "Look" }, { icon: Eye, means: "Included" },
  { icon: EyeOff, means: "Left out" }, { icon: MessageSquare, means: "Assistant" },
  { icon: Settings2, means: "Project settings" }, { icon: PanelLeftClose, means: "Hide a panel" },
  { icon: CircleAlert, means: "Failed" }, { icon: Box, means: "Model file" },
  { icon: Trash2, means: "Remove" }, { icon: X, means: "Close, dismiss" },
  { icon: ArrowLeftRight, means: "Use a file as something else" }, { icon: Pencil, means: "Rename" },
  { icon: ChevronUp, means: "Move earlier in the list" }, { icon: ChevronDown, means: "Move later in the list" },
  { icon: Highlighter, means: "Draw on a view" }, { icon: Spline, means: "Draw a line" },
  { icon: Lasso, means: "Draw a loop" }, { icon: Crosshair, means: "Place a point" },
  { icon: Undo2, means: "Undo" },
];

function Section({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-5 border-t border-line py-12 lg:grid-cols-[240px_1fr]">
      <div>
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">{lead}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Swatches({ items, values }: { items: Swatch[]; values: Map<string, string> }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {items.map((swatch) => (
        <li key={swatch.token} className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex h-20 items-end p-2.5" style={{ background: `var(--color-${swatch.token})` }}>
            <span className={swatch.dark ? "figures text-xs text-white" : "figures text-xs text-ink"}>{values.get(swatch.token)}</span>
          </div>
          <div className="p-2.5">
            <p className="text-[13px] font-semibold">{swatch.name}</p>
            <p className="mt-0.5 text-xs leading-snug text-ink-soft">{swatch.use}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function BrandPage() {
  const values = tokenValues();
  return (
    <main className="mx-auto max-w-[1280px] px-6 pb-24 pt-8">
      <header className="mb-8 flex items-baseline justify-between gap-6">
        <h1 className="display text-3xl">How Renderism looks</h1>
        <p className="max-w-[52ch] text-[13px] text-ink-soft">
          The picture below is the layout every project screen follows. The sections after it are the colours, type, icons and controls it is built from.
        </p>
      </header>

      <ShellPicture />

      <Section title="Logo" lead="The name in capitals, in the widest, heaviest cut. The mark is an R made of a ruler stroke, a compass stroke and a set-square stroke.">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex h-32 items-center justify-center rounded-xl border border-line bg-surface"><Logo size={32} /></div>
          <div className="flex h-32 items-center justify-center rounded-xl border border-line bg-surface"><Wordmark className="text-4xl" /></div>
          <div className="flex h-32 items-center justify-center gap-5 rounded-xl border border-line bg-surface">
            <Mark size={64} /><Mark size={32} /><Mark size={16} />
          </div>
        </div>
      </Section>

      <Section title="Colour" lead="Mostly paper and graphite. Blueprint is for what the user can act on or where they are. Canary is for what has been marked or noted. Nothing with a hue sits behind or around a render.">
        <div className="space-y-3">
          <Swatches items={GROUND} values={values} />
          <Swatches items={BRAND} values={values} />
          <Swatches items={STATUS} values={values} />
        </div>
      </Section>

      <Section title="Type" lead="One family, Archivo, at three widths: wide for the name and page titles, normal for text, narrow for figures, the way one lettering style serves a whole drawing set.">
        <div className="divide-y divide-line rounded-xl border border-line bg-surface">
          <div className="p-5"><p className="display text-5xl">Garden side, evening</p><p className="mt-2 text-xs text-ink-faint">Page title: wide, extra bold</p></div>
          <div className="p-5"><p className="text-xl font-semibold">Approve the look before the rest is rendered</p><p className="mt-2 text-xs text-ink-faint">Section title: 20 px, semibold</p></div>
          <div className="p-5">
            <p className="max-w-[64ch]">The street front and the garden side now show the same timber cladding, the same neighbour and the same trees. The entrance still has a cooler wall colour than the other two views.</p>
            <p className="mt-2 text-xs text-ink-faint">Text: 14 px, regular; 13 px for secondary lines</p>
          </div>
          <div className="p-5"><p className="figures text-xl">1400 × 933 px &nbsp; $0.11 &nbsp; version 3 of 5 &nbsp; 12 400 mm &nbsp; 24 mm f/8</p><p className="mt-2 text-xs text-ink-faint">Figures: narrow, every digit the same width</p></div>
        </div>
      </Section>

      <Section title="Icons" lead="One set (Lucide), drawn with a 1.5 px line, 16 or 18 px. An icon alone always has a name for screen readers and a tooltip.">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-5">
          {ICONS.map(({ icon: Icon, means }) => (
            <li key={means} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
              <Icon className="size-[18px] shrink-0 text-ink" aria-hidden />
              <span className="truncate text-[13px] text-ink-soft">{means}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Controls" lead="Corners follow rank: images 6, controls 10, tool buttons 14, panels 20. Only things that float over the canvas cast a shadow.">
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary">Render 6 views · about $0.24</Button>
              <Button>Compare</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger">Delete version</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>Draft</Badge><Badge tone="accent">Rendering</Badge><Badge tone="good">Approved</Badge><Badge tone="warn">Needs changes</Badge><Badge tone="bad">Failed</Badge>
            </div>
            <Input placeholder="Name this view" aria-label="Name this view" />
            <div className="grid grid-cols-2 items-center gap-4">
              <Select aria-label="Views to render"><option>All views</option></Select>
              <Range aria-label="Height of the sun" defaultValue={30} />
            </div>
          </div>
          <div className="drafting-grid flex items-start gap-4 rounded-xl border border-line p-5">
            <ul className="flex flex-col gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
              <li className="flex size-9 items-center justify-center rounded-xl bg-accent text-white"><MousePointer2 className="size-[18px]" aria-label="Selected tool" /></li>
              <li className="flex size-9 items-center justify-center rounded-xl bg-sunken text-ink"><ZoomIn className="size-[18px]" aria-label="Tool under the pointer" /></li>
              <li className="flex size-9 items-center justify-center rounded-xl text-ink-soft"><Check className="size-[18px]" aria-label="Tool at rest" /></li>
            </ul>
            <div className="w-56 rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float">
              <p className="text-[13px] font-semibold">Note on this view</p>
              <p className="mt-1 text-[13px] leading-snug text-ink-soft">The wall reads cooler here than in the street front.</p>
            </div>
          </div>
        </div>
      </Section>
    </main>
  );
}
