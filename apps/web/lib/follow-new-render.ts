"use client";

import { useEffect, useState } from "react";
import { navigate } from "./address";
import { followNewRender, type ViewRenders } from "./render-states";

/**
 * The version One view moved to when a new render became the chosen one. `from` is the version the
 * address named at that moment; `waiting` holds until the address names the new version.
 */
type Followed = { version: number; from: number | null; waiting: boolean };
/** The view's renders as the last render saw them, and the move made since. */
type Seen = { viewId: string | null; renders: ViewRenders | null; followed: Followed | null };

/** The followed version after the address has changed to `version`: kept while it is the one named, dropped once the user moves on. */
function settle(followed: Followed | null, version: number | null): Followed | null {
  if (!followed) return null;
  if (followed.waiting) {
    if (version === followed.from) return followed;
    return version === followed.version ? { ...followed, waiting: false } : null;
  }
  return version === followed.version ? followed : null;
}

/**
 * One view following a new render (issue #86): when a new render of the view shown becomes its
 * chosen one while the user was looking at the chosen version, the new version is shown in the
 * same render that brings it, so the old render is never painted after it has arrived; the
 * address is brought in line afterwards. Returns the version to show (as the address names it,
 * from 1, null for the chosen one) and the number of the version moved to, for the quiet note
 * that says so, until the user shows another version or view.
 */
export function useFollowNewRender(viewId: string | null, renders: ViewRenders | null, version: number | null) {
  const [seen, setSeen] = useState<Seen>({ viewId, renders, followed: null });
  let current = seen;
  if (seen.viewId !== viewId || seen.renders !== renders) {
    const sameView = seen.viewId === viewId;
    const before = sameView ? settle(seen.followed, version) : null;
    const shown = before?.waiting ? before.version : version;
    const next = sameView && seen.renders && renders ? followNewRender(shown, seen.renders, renders) : null;
    current = { viewId, renders, followed: next === null ? before : { version: next, from: version, waiting: true } };
  } else {
    const followed = settle(seen.followed, version);
    if (followed !== seen.followed) current = { ...seen, followed };
  }
  // Storing what this render saw (React's pattern for information from previous renders): React
  // renders again at once, before anything is painted.
  if (current !== seen) setSeen(current);

  const { followed } = current;
  const waiting = followed?.waiting ? followed.version : null;
  useEffect(() => {
    if (waiting !== null) navigate({ version: waiting }, { replace: true });
  }, [waiting]);

  return { version: waiting ?? version, followed: followed?.version ?? null };
}
