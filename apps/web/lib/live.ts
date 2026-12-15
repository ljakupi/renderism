"use client";

// The project's live state, kept outside React's own so that an event re-renders only what shows
// it: every part of the screen reads the piece it needs with `useLive`, and is rendered again when
// that piece changes, not when anything else does.
import { createContext, use, useRef, useSyncExternalStore } from "react";
import type { ProjectState } from "./state";
import { reduce, type Action, type ViewState } from "./store";

export type Live = { state: () => ViewState; subscribe: (listener: () => void) => () => void; dispatch: (action: Action) => void };

export function createLive(initial: ProjectState): Live {
  let state: ViewState = { ...initial, streaming: {}, connected: true };
  const listeners = new Set<() => void>();
  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispatch: (action) => {
      state = reduce(state, action);
      for (const listener of listeners) listener();
    },
  };
}

export const LiveContext = createContext<Live | null>(null);

export function useLiveProject(): Live {
  const live = use(LiveContext);
  if (!live) throw new Error("This part of the screen is drawn outside the project it belongs to (LiveProject).");
  return live;
}

/**
 * A piece of the live state. The component re-renders when the piece is another one by `same`;
 * a piece that is the same stays the object it was, so it can be handed on and compared.
 */
export function useLive<T>(piece: (state: ViewState) => T, same: (a: T, b: T) => boolean = Object.is): T {
  const live = useLiveProject();
  const kept = useRef<{ value: T } | null>(null);
  const read = () => {
    const value = piece(live.state());
    if (!kept.current || !same(kept.current.value, value)) kept.current = { value };
    return kept.current.value;
  };
  return useSyncExternalStore(live.subscribe, read, read);
}
