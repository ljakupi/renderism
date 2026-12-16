"use client";

import type { ReactNode } from "react";
import type { Artifact } from "@renderism/core";
import { isRejected, renderNotes } from "@renderism/core/chosen-render";
import { cameraNote } from "@/lib/render-states";
import { DOUBTFUL, structureOf } from "./renders";
import { Button } from "./ui";

/** `texts`: one paragraph, or a list when there are several; then their number is put before the title. */
type Note = { title: string; texts: string[] };

/** The notes beside a render: a framing that changed, then the agent's notes; without either, a doubtful automatic check. */
function notesOf(render: Artifact): Note[] {
  const notes: Note[] = [];
  const camera = cameraNote(render);
  if (camera) {
    notes.push(isRejected(render)
      ? { title: "Rejected: the framing changed", texts: [`${camera} If that framing is fine for you, choose “Use this version”.`] }
      : { title: "The framing changed", texts: [`${camera} Compare before using this version.`] });
  }
  const written = renderNotes(render);
  if (written.length > 0) notes.push({ title: written.length === 1 ? "Note from the assistant" : "notes from the assistant", texts: written });
  const structure = structureOf(render);
  if (notes.length === 0 && structure !== undefined && structure < DOUBTFUL) {
    notes.push({ title: "Check the outlines", texts: ["The automatic check found outlines that differ from your original. Compare before using this version."] });
  }
  return notes;
}

/** The notes on the version shown; nothing when there are none. */
export function VersionNotes({ render }: { render: Artifact }) {
  const notes = notesOf(render);
  return notes.length > 0 ? <NotePanel key={render.id} label="Notes on this version" notes={notes} /> : null;
}

/** Beside the original of a view whose every attempt was rejected: that they exist, why they are not used, and the way to them. */
export function RejectedNote({ attempts, onShow }: { attempts: number; onShow: () => void }) {
  const one = attempts === 1;
  const note = one
    ? { title: "The only attempt was rejected", texts: ["Its framing changed compared with your original. It is kept, and you can look at it."] }
    : { title: `All ${attempts} attempts were rejected`, texts: ["Their framing changed compared with your original. They are kept, and you can look at them."] };
  return (
    <NotePanel label="Note on this view" notes={[note]}>
      <Button size="sm" className="self-start" onClick={onShow}>{one ? "Show the rejected attempt" : "Show the rejected attempts"}</Button>
    </NotePanel>
  );
}

/**
 * The panel takes its place from the render, so its height is limited and longer notes scroll in it.
 * It can be focused for that, and then the arrow keys scroll it instead of changing the view.
 */
function NotePanel({ label, notes, children }: { label: string; notes: readonly Note[]; children?: ReactNode }) {
  return (
    <aside
      aria-label={label}
      tabIndex={0}
      data-own-arrow-keys
      className="flex max-h-1/3 shrink-0 flex-col gap-3 self-start overflow-y-auto rounded-2xl! border border-trace-line bg-trace-soft p-3 shadow-float @4xl:max-h-full @4xl:w-60"
    >
      {notes.map(({ title, texts }) => (
        <div key={title}>
          <p className="text-[13px] font-semibold">
            {texts.length > 1 && <><span className="figures">{texts.length}</span>{" "}</>}{title}
          </p>
          {texts.length === 1 ? (
            <p className="mt-1 max-w-[70ch] text-[13px] leading-snug text-ink-soft">{texts[0]}</p>
          ) : (
            <ul className="mt-1 max-w-[70ch] list-disc space-y-1.5 pl-4 text-[13px] leading-snug text-ink-soft">
              {texts.map((text, index) => <li key={index}>{text}</li>)}
            </ul>
          )}
        </div>
      ))}
      {children}
    </aside>
  );
}
