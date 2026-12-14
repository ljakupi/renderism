"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Artifact } from "@renderism/core";
import { api, fileUrl, saveFile } from "@/lib/client";
import { fourKName, fourKOf, type FourK } from "@/lib/deliver";
import { failureReason, UNREADABLE_IMAGE } from "@/lib/phases";

/** A 4K file is made from the render, not from the view, so an unreadable file means the render's. */
const UNREADABLE_RENDER = "The render's file could not be read. Make a new version of the view in Render, then try again.";

/**
 * Making 4K files, several at a time: each is made when the user asks for it and nowhere else, and
 * saved under its row's name while Deliver is open. Whether one is being made comes from the
 * project's jobs too, so it survives leaving Deliver and a reload; a file that is finished after
 * the user left is not saved, and its row shows it ready to download. A file made here counts as
 * made until the project's state says so.
 */
export function useMake4k(projectId: string, inProgress: ReadonlySet<string>) {
  /** Renders asked for here whose reply has not come yet. */
  const [requested, setRequested] = useState<Partial<Record<string, true>>>({});
  const [failed, setFailed] = useState<Partial<Record<string, string>>>({});
  const [made, setMade] = useState<Partial<Record<string, FourK>>>({});
  const [announcement, setAnnouncement] = useState("");
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const make = useCallback(
    (render: Artifact, title: string, name: string) => {
      const key = render.relPath;
      setFailed(({ [key]: _gone, ...rest }) => rest);
      setRequested((now) => ({ ...now, [key]: true }));
      setAnnouncement(`Making the 4K file of ${title}, about half a minute.`);
      api<{ hires: FourK }>(`/api/projects/${projectId}/renders`, { method: "POST", json: { render: key } })
        .then(({ hires }) => {
          if (!open.current) return;
          setMade((now) => ({ ...now, [key]: hires }));
          setAnnouncement(`The 4K file of ${title} is ready and is being saved.`);
          saveFile(fileUrl(projectId, hires.relPath), fourKName(name, hires.relPath));
        })
        .catch((error: unknown) => {
          const said = failureReason(error instanceof Error ? error.message : String(error));
          const reason = said === UNREADABLE_IMAGE ? UNREADABLE_RENDER : said;
          setFailed((now) => ({ ...now, [key]: `The 4K file could not be made. ${reason}` }));
        })
        .finally(() => setRequested(({ [key]: _done, ...rest }) => rest));
    },
    [projectId],
  );
  const fileOf = useCallback((render: Artifact) => fourKOf(render) ?? made[render.relPath] ?? null, [made]);
  const isMaking = useCallback((render: Artifact) => requested[render.relPath] === true || inProgress.has(render.relPath), [requested, inProgress]);
  return { failed, announcement, make, fileOf, isMaking };
}

export type Make4k = ReturnType<typeof useMake4k>;
