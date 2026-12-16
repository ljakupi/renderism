"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Project } from "@renderism/core";
import { sameSun, type Sun } from "@renderism/core/sun";
import { api } from "@/lib/client";
import { useLive, useLiveProject } from "@/lib/live";
import { saveLatest } from "@/lib/save-queue";

/** How long the sun rests in one place before it is saved, in ms, so that moving it through many places saves the last. */
const PAUSE = 300;

/**
 * The project's sun while it is moved: shown at once where the user puts it, and saved by itself. A sun
 * set on another page, or by the assistant, shows as soon as nothing here waits to be saved.
 */
export function useSun(projectId: string) {
  const { dispatch } = useLiveProject();
  const stored = useLive((state) => state.project.sun, (a, b) => a === b || (a !== null && b !== null && sameSun(a, b) && a.by === b.by));
  /** Where the user has put it, until that is stored. */
  const [moved, setMoved] = useState<Sun | null>(null);
  const [error, setError] = useState("");
  const waiting = useRef<{ sun: Sun; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [saver] = useState(() =>
    saveLatest(
      async (sun: Sun) => {
        const { project } = await api<{ project: Project }>(`/api/projects/${projectId}/sun`, { method: "PUT", json: sun });
        dispatch({ type: "project.updated", project });
      },
      (message) => {
        setError(message);
        if (!message && !waiting.current) setMoved(null);
      },
    ),
  );
  const flush = useCallback(() => {
    if (!waiting.current) return;
    const { sun, timer } = waiting.current;
    clearTimeout(timer);
    waiting.current = null;
    saver.save(sun);
  }, [saver]);
  const move = useCallback(
    (sun: Sun) => {
      setMoved(sun);
      if (waiting.current) clearTimeout(waiting.current.timer);
      waiting.current = { sun, timer: setTimeout(flush, PAUSE) };
    },
    [flush],
  );
  // Leaving Render right after moving the sun keeps it where it was put.
  useEffect(() => flush, [flush]);
  const retry = useCallback(() => moved && saver.save(moved), [moved, saver]);
  /** Back to the sun that is stored. */
  const giveUp = useCallback(() => {
    setError("");
    setMoved(null);
  }, []);

  return { sun: moved ?? stored, by: moved ? ("user" as const) : (stored?.by ?? null), saved: moved === null, error, move, retry, giveUp };
}
