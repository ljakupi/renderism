"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { View } from "@renderism/core";
import type { Mark, MarkInput } from "@renderism/core/drawn-changes";
import { api } from "@/lib/client";
import { useLive, useLiveProject } from "@/lib/live";
import { edit, inputOf, startEditing, undo, withViewMarks } from "@/lib/marks";
import { saveLatest } from "@/lib/save-queue";
import { followStored } from "@/lib/stored-marks";

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every((mark, index) => mark === b[index]);

/**
 * The marks of one view while they are edited: every change is shown at once, saved by itself and
 * can be undone. Marks saved by another page of the project take their place when nothing here is
 * waiting to be saved (`followStored` decides).
 */
export function useViewMarks(view: Pick<View, "id" | "projectId">) {
  const { dispatch, state } = useLiveProject();
  const { id, projectId } = view;
  const stored = useLive((live) => live.marks.filter((mark) => mark.viewId === id), sameMarks);
  const [editing, setEditing] = useState(() => startEditing(stored.map(inputOf)));
  const revision = useLive((live) => live.marksRevision ?? 0);
  const [follow] = useState(() => followStored(revision));
  /** How the last save ended. Another object each time: what was told of meanwhile is then looked at again. */
  const [outcome, setOutcome] = useState({ error: "" });
  // The edits as they are now: two in one event (a note saved by leaving it, then a deletion) build on each other.
  const latest = useRef(editing);
  const [saver] = useState(() =>
    saveLatest(
      async (marks: MarkInput[]) => follow.saved((await api<{ revision: number }>(`/api/views/${id}/marks`, { method: "PUT", json: { marks } })).revision),
      (error) => setOutcome({ error }),
    ),
  );

  const set = useCallback(
    (next: typeof editing) => {
      latest.current = next;
      setEditing(next);
      // Put in the page's state at once, under the number it has: the server has not stored it yet.
      const { marks, requestedChanges } = state();
      dispatch({ type: "marks.updated", marks: withViewMarks(marks, { id, projectId }, next.marks), requestedChanges });
      saver.save(next.marks);
    },
    [dispatch, state, saver, id, projectId],
  );
  const change = useCallback((marks: MarkInput[]) => set(edit(latest.current, marks)), [set]);
  const takeBack = useCallback(() => {
    const before = undo(latest.current);
    if (before !== latest.current) set(before);
  }, [set]);
  const retry = useCallback(() => saver.save(latest.current.marks), [saver]);

  useEffect(() => {
    const marks = follow.takeOver({ revision, stored, shown: latest.current.marks, unsaved: saver.unsaved() });
    if (!marks) return;
    latest.current = startEditing(marks);
    setEditing(latest.current);
  }, [revision, stored, outcome, follow, saver]);

  return { marks: editing.marks, canUndo: editing.before.length > 0, latest, change, undo: takeBack, error: outcome.error, retry };
}
