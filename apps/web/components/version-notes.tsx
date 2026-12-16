"use client";

import type { ReactNode } from "react";
import type { Artifact } from "@renderism/core";
import { isRejected } from "@renderism/core/chosen-render";
import { cameraNote } from "@/lib/render-states";
import { DOUBTFUL, structureOf } from "./renders";
import { Button } from "./ui";

type Note = { title: string; text: string };

/** The notes beside a render: a framing that changed, then the agent's notes; without either, a doubtful automatic check. */
function notesOf(render: Artifact): Note[] {
  const notes: Note[] = [];
  const camera = cameraNote(render);
  if (camera) {
    notes.push(isRejected(render)
      ? { title: "Rejected: the framing changed", text: `${camera} If that framing is fine for you, choose “Use this version”.` }
      : { title: "The framing changed", text: `${camera} Compare before using this version.` });
  }
  if (render.meta.caveats) notes.push({ title: "Note from the assistant", text: String(render.meta.caveats) });
  const structure = structureOf(render);
  if (notes.length === 0 && structure !== undefined && structure < DOUBTFUL) {
    notes.push({ title: "Check the outlines", text: "The automatic check found outlines that differ from your original. Compare before using this version." });
  }
  return notes;
}

/** The notes on the version shown; nothing when there are none. */
export function VersionNotes({ render }: { render: Artifact }) {
  const notes = notesOf(render);
  return notes.length > 0 ? <NotePanel label="Note on this version" notes={notes} /> : null;
}

/** Beside the original of a view whose every attempt was rejected: that they exist, why they are not used, and the way to them. */
export function RejectedNote({ attempts, onShow }: { attempts: number; onShow: () => void }) {
  const one = attempts === 1;
  const note = one
    ? { title: "The only attempt was rejected", text: "Its framing changed compared with your original. It is kept, and you can look at it." }
    : { title: `All ${attempts} attempts were rejected`, text: "Their framing changed compared with your original. They are kept, and you can look at them." };
  return (
    <NotePanel label="Note on this view" notes={[note]}>
      <Button size="sm" className="self-start" onClick={onShow}>{one ? "Show the rejected attempt" : "Show the rejected attempts"}</Button>
    </NotePanel>
  );
}

function NotePanel({ label, notes, children }: { label: string; notes: readonly Note[]; children?: ReactNode }) {
  return (
    <aside aria-label={label} className="flex shrink-0 flex-col gap-3 self-start rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float @4xl:w-60">
      {notes.map((note) => (
        <div key={note.title}>
          <p className="text-[13px] font-semibold">{note.title}</p>
          <p className="mt-1 text-[13px] leading-snug text-ink-soft">{note.text}</p>
        </div>
      ))}
      {children}
    </aside>
  );
}
