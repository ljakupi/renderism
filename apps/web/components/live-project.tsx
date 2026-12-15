"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/client";
import { createLive, LiveContext } from "@/lib/live";
import type { ProjectState } from "@/lib/state";
import type { Action } from "@/lib/store";

/** Keeps a project's state up to date over its one event stream, for everything drawn inside it (`useLive`). */
export function LiveProject({ initial, children }: { initial: ProjectState; children: ReactNode }) {
  const [live] = useState(() => createLive(initial));
  const projectId = initial.project.id;

  useEffect(() => {
    const { dispatch } = live;
    let source: EventSource | undefined;
    // Opened a moment after mounting: React mounts twice in development, and a stream opened on
    // the first mount would be closed again at once, leaving the server a connection to drop.
    const opening = setTimeout(() => {
      source = new EventSource(`/api/projects/${projectId}/events`);
      // Events sent while the stream was down are gone, so every (re)connect reloads the full state.
      // Events that arrive while it loads may be newer than what it returns: they are held and
      // applied after it, so an older state never overwrites them (such as the assistant starting).
      let held: Action[] | null = null;
      source.onopen = () => {
        dispatch({ type: "connection", connected: true });
        const waiting: Action[] = [];
        held = waiting;
        api<ProjectState>(`/api/projects/${projectId}/state`)
          .then((fresh) => dispatch({ type: "reset", state: fresh }))
          .catch(() => {})
          .finally(() => {
            if (held === waiting) held = null;
            for (const action of waiting) dispatch(action);
          });
      };
      source.onerror = () => dispatch({ type: "connection", connected: false });
      source.onmessage = (event) => {
        const action = JSON.parse(event.data) as Action;
        if (held) held.push(action);
        else dispatch(action);
      };
    });
    return () => {
      clearTimeout(opening);
      source?.close();
    };
  }, [projectId, live]);

  return <LiveContext value={live}>{children}</LiveContext>;
}
