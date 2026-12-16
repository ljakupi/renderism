"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";
import type { InputFile, View } from "@renderism/core";
import { estimateFrom } from "@renderism/core/estimates";
import { MAX_VIEW_MARKS, type MarkInput, type Point, type Shape } from "@renderism/core/drawn-changes";
import { navigate } from "@/lib/address";
import { api, count, fileUrl, isTypingOrInDialog } from "@/lib/client";
import { useLive } from "@/lib/live";
import { moveMark } from "@/lib/marks";
import { estimateRange } from "@/lib/spending";
import { DrawingSurface } from "./drawing-surface";
import { MarksPanel } from "./marks-panel";
import { Button, ErrorNote } from "./ui";
import { useViewMarks } from "./use-view-marks";

/** What the tool rail and its keys do while a view is drawn on. */
export type DrawControls = { undo: () => void };

type Props = {
  projectId: string;
  /** The view's upload, and its place in the shot list. */
  view: InputFile;
  place: View;
  /** The shape to draw; null to select. */
  tool: Shape | null;
  controls: Ref<DrawControls | null>;
  onCanUndo: (canUndo: boolean) => void;
  /** The assistant was asked to render views again: its answer comes in its column. */
  onAsked: () => void;
};

/** How far an arrow key moves the selected mark, as a share of the picture, and with Shift. */
const STEP = 0.005;
const LARGE_STEP = 0.05;
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Model, one view to draw on: what to add, remove or change, each mark with its note. Everything is saved by itself. */
export function DrawCanvas({ projectId, view, place, tool, controls, onCanUndo, onAsked }: Props) {
  const { marks, canUndo, latest, change, undo, error, retry } = useViewMarks(place);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [writeNoteOf, setWriteNoteOf] = useState<string | null>(null);
  const selected = marks.find((mark) => mark.id === selectedId) ?? null;
  const surface = useRef<HTMLDivElement>(null);
  const again = useRenderAgain(projectId, onAsked);
  // A view whose size is not known yet: any usual proportions, until the page is opened again.
  const { width, height } = view.width && view.height ? { width: view.width, height: view.height } : { width: 16, height: 9 };
  const full = marks.length >= MAX_VIEW_MARKS;

  useImperativeHandle(controls, () => ({ undo }), [undo]);
  useEffect(() => onCanUndo(canUndo), [canUndo, onCanUndo]);

  const draw = (shape: Shape, points: Point[], typing: boolean) => {
    if (latest.current.marks.length >= MAX_VIEW_MARKS) return;
    const mark: MarkInput = { id: crypto.randomUUID(), shape, kind: "add", points, note: "" };
    change([...latest.current.marks, mark]);
    setSelectedId(mark.id);
    setWriteNoteOf(typing ? mark.id : null);
  };
  const noteFocused = useCallback(() => setWriteNoteOf(null), []);
  const replace = useCallback(
    (mark: MarkInput) => {
      const now = latest.current.marks;
      // A note can be saved as its mark is being deleted: it is gone then.
      if (now.some(({ id }) => id === mark.id)) change(now.map((other) => (other.id === mark.id ? mark : other)));
    },
    [change, latest],
  );
  const remove = useCallback(
    (id: string) => {
      change(latest.current.marks.filter((mark) => mark.id !== id));
      setSelectedId(null);
      // The button that was pressed goes with the mark.
      surface.current?.focus({ preventScroll: true });
    },
    [change, latest],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isTypingOrInDialog(event.target)) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
        return;
      }
      if (event.metaKey || event.ctrlKey || !selected) return;
      const arrow = ARROWS[event.key];
      // The arrow keys keep their own meaning in the assistant's column (its transcript scrolls with them).
      if (arrow && event.target instanceof Element && event.target.closest("[data-own-arrow-keys]")) return;
      if (arrow) {
        const step = event.shiftKey ? LARGE_STEP : STEP;
        replace(moveMark(selected, [arrow[0] * step, arrow[1] * step]));
      } else if (event.key === "Delete" || event.key === "Backspace") remove(selected.id);
      else if (event.key === "Escape") setSelectedId(null);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, replace, remove, undo]);

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 @xl:grid-cols-[minmax(0,1fr)_auto_auto]">
        <h2 className="display col-span-full truncate pb-1 text-[30px]" title={place.name}>{place.name}</h2>
        {/* Two lines whatever it says, so the picture does not move under the pointer when a mark changes. */}
        <p className="mt-1 line-clamp-2 h-10 max-w-[90ch] text-[13px] leading-5 text-ink-soft" title={again.names.length ? inWords(again.names) : undefined}>
          {again.names.length
            ? <><span className="font-medium text-ink">{inWords(again.names)}</span> {again.names.length === 1 ? "was" : "were"} rendered before your last changes.{again.running && " The assistant is working; ask again when it has finished."}</>
            : "Draw what to add, remove or change, and write a note for each mark. Your image stays as it is. The assistant shows you the list before it renders anything."}
        </p>
        {/* Beside the text, or where that leaves no room, in a row of its own. The row is there without the button too, so the picture stays in its place. */}
        <div className="order-last col-span-full mt-2 flex h-11 @md:h-7 @xl:order-none @xl:col-span-1 @xl:mt-0">
          {again.names.length > 0 && !again.running && (
            <Button variant="primary" size="sm" busy={again.sending} className="min-h-full @xl:ml-2" title="The assistant shows you the list of changes first. The price is an estimate of its work and the images together." onClick={() => void again.ask()}>
              <span className="whitespace-normal @md:whitespace-nowrap">Render {again.names.length === 1 ? "this view" : count(again.names.length, "view", "views")} again · <span className="whitespace-nowrap">about <span className="figures">{again.price}</span></span></span>
            </Button>
          )}
        </div>
        <Button size="sm" onClick={() => navigate({ phase: "model", draw: false })}>Done</Button>
      </div>
      <ErrorNote>{again.error}</ErrorNote>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">
          <span>Your last change is not saved. {error}</span>
          <Button size="sm" onClick={retry}>Try again</Button>
        </div>
      )}
      {full && tool && <p role="status" className="text-[13px] text-ink-soft">This view has <span className="figures">{MAX_VIEW_MARKS}</span> marks, the most a view can have. Delete one to draw another.</p>}

      <div className="flex min-h-0 flex-1 flex-col gap-3 @4xl:flex-row">
        {/* Below one another, the picture takes the height of its own proportions, if there is as much. */}
        <div className="aspect-(--picture) min-h-0 min-w-0 shrink-0 @md:shrink @4xl:aspect-auto @4xl:flex-1" style={{ "--picture": `${width} / ${height}` } as CSSProperties}>
          <DrawingSurface
            ref={surface}
            picture={{ src: fileUrl(projectId, view.relPath), alt: `Your view: ${place.name}` }}
            width={width}
            height={height}
            marks={marks}
            selected={selected?.id ?? null}
            tool={full ? null : tool}
            onDraw={draw}
            onSelect={setSelectedId}
            onMove={replace}
          />
        </div>
        <MarksPanel marks={marks} selected={selected} writeNoteOf={writeNoteOf} onWriteNote={noteFocused} onSelect={setSelectedId} onChange={replace} onDelete={remove} />
      </div>
    </div>
  );
}

/** "Street side", "Street side and From above", "Street side, From above and Garden". */
const inWords = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

/**
 * After a mark changed: the views whose render was made without that change, and asking the
 * assistant to render those again. It shows the new list first, as before the first render.
 */
function useRenderAgain(projectId: string, onAsked: () => void) {
  const ids = useLive((state) => state.renderAgain);
  const views = useLive((state) => state.views);
  const running = useLive((state) => state.agent.running);
  const history = useLive((state) => state.requestHistory);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const names = views.filter((view) => ids.includes(view.id)).map((view) => view.name);

  async function ask() {
    setError("");
    setSending(true);
    try {
      await api(`/api/projects/${projectId}/chat`, {
        method: "POST",
        json: { text: `I changed what I drew on my views. Show me the new list of changes, then render ${names.length === 1 ? "this view" : "these views"} again, and no others: ${inWords(names)}.` },
      });
      onAsked();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }
  return { names, running, sending, error, ask, price: estimateRange(estimateFrom(history, names.length)) };
}
