"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { CHANGE_KINDS, MAX_MARK_NOTE, type ChangeKind, type MarkInput, type Shape } from "@renderism/core/drawn-changes";
import { Button, cx, Textarea } from "./ui";

const KINDS: Record<ChangeKind, { label: string; example: string }> = {
  add: { label: "Add", example: "A light stone path, about 1.2 m wide" },
  remove: { label: "Remove", example: "The old shed" },
  change: { label: "Change", example: "Make the front door oak" },
};
const SHAPES: Record<Shape, string> = { line: "Line", loop: "Loop", box: "Box", point: "Point" };
const CHOICE = "inline-flex h-7 flex-1 items-center justify-center rounded-lg border px-2 text-[13px]";

type Props = {
  marks: readonly MarkInput[];
  selected: MarkInput | null;
  /** The mark just drawn, whose note the user writes next. */
  writeNoteOf: string | null;
  onSelect: (id: string) => void;
  onChange: (mark: MarkInput) => void;
  onDelete: (id: string) => void;
};

/**
 * The marks of a picture as a list, on canary paper as all notes are, with the selected one's meaning
 * and note: under the list beside the picture, or next to it where the panel stands below the
 * picture. There its height is fixed, so the picture keeps its place while marks are drawn.
 */
export function MarksPanel({ marks, selected, writeNoteOf, onSelect, onChange, onDelete }: Props) {
  return (
    <aside aria-label="Marks on this view" className="flex h-60 shrink-0 gap-4 overflow-hidden rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float @4xl:h-auto @4xl:max-h-full @4xl:w-64 @4xl:flex-col @4xl:gap-0 @4xl:self-start @4xl:overflow-y-auto">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @4xl:flex-none">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[15px] font-semibold">Marks</h3>
          <span className="figures text-xs text-ink-faint">{marks.length}</span>
        </div>
        {marks.length === 0 ? (
          <p className="mt-1 max-w-[60ch] text-[13px] leading-snug text-ink-soft">
            Choose Line, Loop, Box or Point in the tools on the left, then draw on the picture. Say for each mark what it is.
          </p>
        ) : (
          <ol className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto @4xl:max-h-64">
            {marks.map((mark, index) => {
              const current = mark.id === selected?.id;
              return (
                <li key={mark.id}>
                  <button
                    ref={current ? intoSight : undefined}
                    type="button"
                    aria-pressed={current}
                    onClick={() => onSelect(mark.id)}
                    className={cx("flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left", current ? "border-accent bg-surface" : "border-transparent hover:bg-surface")}
                  >
                    <span className="figures w-4 shrink-0 text-right text-xs text-ink-faint">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px]" title={mark.note}>{mark.note.trim() || <span className="text-ink-faint">No note yet</span>}</span>
                    <span className="shrink-0 text-xs text-ink-faint">{KINDS[mark.kind].label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {selected && <MarkForm key={selected.id} mark={selected} writeNote={writeNoteOf === selected.id} onChange={onChange} onDelete={onDelete} />}
    </aside>
  );
}

/** Scrolls the list to the mark selected, such as the one just drawn at its end. */
const intoSight = (row: HTMLElement | null) => row?.scrollIntoView({ block: "nearest" });

/** How long the user pauses before what they wrote is saved, in ms; leaving the field saves it at once. */
const PAUSE = 800;

function MarkForm({ mark, writeNote, onChange, onDelete }: { mark: MarkInput; writeNote: boolean; onChange: (mark: MarkInput) => void; onDelete: (id: string) => void }) {
  const [draft, setDraft] = useState(mark.note);
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const over = draft.length - MAX_MARK_NOTE;

  const save = () => {
    if (over <= 0 && draft !== mark.note) onChange({ ...mark, note: draft });
  };
  // Read when the form goes away (another view, another phase), which does not blur the field first.
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => () => latest.current(), []);
  useEffect(() => {
    const pause = setTimeout(() => latest.current(), PAUSE);
    return () => clearTimeout(pause);
  }, [draft]);
  // The note was changed elsewhere: undone, or on another page.
  useEffect(() => setDraft(mark.note), [mark.note]);
  useEffect(() => {
    if (writeNote) field.current?.focus({ preventScroll: true });
  }, [writeNote]);

  return (
    <div className="min-w-0 flex-1 overflow-y-auto border-l border-trace-line p-1 pl-4 @4xl:mt-3 @4xl:flex-none @4xl:overflow-visible @4xl:border-t @4xl:border-l-0 @4xl:px-0 @4xl:pt-3">
      <div role="group" aria-label="What this mark means" className="flex gap-1">
        {CHANGE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={mark.kind === kind}
            onClick={() => onChange({ ...mark, note: over <= 0 ? draft : mark.note, kind })}
            className={cx(CHOICE, mark.kind === kind ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-ink-soft hover:text-ink")}
          >
            {KINDS[kind].label}
          </button>
        ))}
      </div>
      <label className="mt-2.5 block">
        <span className="block text-[13px] font-medium text-ink">Note</span>
        <Textarea
          ref={field}
          rows={3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          aria-describedby={over > 0 ? hintId : undefined}
          placeholder={KINDS[mark.kind].example}
          className="mt-1 resize-none"
        />
      </label>
      {over > 0 && (
        <p id={hintId} role="alert" className="mt-1 text-xs text-bad">
          A note can be at most <span className="figures">{MAX_MARK_NOTE}</span> characters long. This one is <span className="figures">{over}</span> too long and is not saved.
        </p>
      )}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-xs text-ink-faint">{SHAPES[mark.shape]}</span>
        <Button size="sm" variant="danger" onClick={() => onDelete(mark.id)}>
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      </div>
    </div>
  );
}
