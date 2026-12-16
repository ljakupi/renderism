"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { View } from "@renderism/core";
import type { Mark, MarkInput } from "@renderism/core/drawn-changes";
import { api } from "@/lib/client";
import { useLive, useLiveProject } from "@/lib/live";
import { edit, inputOf, startEditing, undo, withViewMarks } from "@/lib/marks";
import { saveLatest } from "@/lib/save-latest";

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every((mark, index) => mark === b[index]);
const contentOf = (marks: readonly MarkInput[]) => JSON.stringify(marks.map(inputOf));

/**
 * The marks of one view while they are edited: every change is shown at once, saved by itself and
 * can be undone. Marks saved by another page of the project take their place when nothing here is
 * waiting to be saved.
 */
export function useViewMarks(view: Pick<View, "id" | "projectId">) {
  const { dispatch, state } = useLiveProject();
  const { id, projectId } = view;
  const stored = useLive((live) => live.marks.filter((mark) => mark.viewId === id), sameMarks);
  const [editing, setEditing] = useState(() => startEditing(stored.map(inputOf)));
  const [error, setError] = useState("");
  // The edits as they are now: two in one event (a note saved by leaving it, then a deletion) build on each other.
  const latest = useRef(editing);
  const [saver] = useState(() => saveLatest((marks: MarkInput[]) => api(`/api/views/${id}/marks`, { method: "PUT", json: { marks } }), setError));
  /** What was sent since everything was last saved: the server's echo of it is no news. */
  const sent = useRef(new Set<string>());

  const save = useCallback(
    (marks: MarkInput[]) => {
      if (!saver.unsaved()) sent.current.clear();
      sent.current.add(contentOf(marks));
      saver.save(marks);
    },
    [saver],
  );
  const set = useCallback(
    (next: typeof editing) => {
      latest.current = next;
      setEditing(next);
      // Put in the page's state at once; the event that follows says the same.
      const { marks, requestedChanges } = state();
      dispatch({ type: "marks.updated", marks: withViewMarks(marks, { id, projectId }, next.marks), requestedChanges });
      save(next.marks);
    },
    [dispatch, state, save, id, projectId],
  );
  const change = useCallback((marks: MarkInput[]) => set(edit(latest.current, marks)), [set]);
  const takeBack = useCallback(() => {
    const before = undo(latest.current);
    if (before !== latest.current) set(before);
  }, [set]);
  const retry = useCallback(() => save(latest.current.marks), [save]);

  useEffect(() => {
    const content = contentOf(stored);
    if (content === contentOf(latest.current.marks) || saver.unsaved() || sent.current.has(content)) return;
    latest.current = startEditing(stored.map(inputOf));
    setEditing(latest.current);
  }, [stored, saver]);

  return { marks: editing.marks, canUndo: editing.before.length > 0, latest, change, undo: takeBack, error, retry };
}
