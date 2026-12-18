"use client";

import { memo, useEffect, useId, useState } from "react";
import type { ModelScene } from "@/app/api/projects/[id]/model-scenes/route";
import { api, count } from "@/lib/client";
import { useLive } from "@/lib/live";
import { nameFromSavedView, NEW_VIEW_NAME } from "@/lib/model-views";
import { Button, ErrorNote } from "./ui";

/** What views can be made from, by the model file's id; read again when a file has been read anew. */
export function useModelScenes(projectId: string): { scenes: ReadonlyMap<string, ModelScene>; error: string } {
  const [scenes, setScenes] = useState<ReadonlyMap<string, ModelScene>>(new Map());
  const [error, setError] = useState("");
  // A file with the bytes of an earlier one gives no new revision, only an import that ends.
  const readings = useLive((state) => [
    ...state.artifacts.filter(({ kind }) => kind === "scene_revision"), ...state.jobs.filter(({ type, status }) => type === "scene.import" && status === "succeeded"),
  ].map(({ id }) => id).join());
  useEffect(() => {
    const request = new AbortController();
    api<{ scenes: ModelScene[] }>(`/api/projects/${projectId}/model-scenes`, { signal: request.signal }).then(
      ({ scenes: read }) => {
        setScenes(new Map(read.map((scene) => [scene.inputId, scene])));
        setError("");
      },
      () => {
        if (!request.signal.aborted) setError("The saved views of the model could not be loaded. Reload the page to try again.");
      },
    );
    return () => request.abort();
  }, [projectId, readings]);
  return { scenes, error };
}

/** The saved views of a model file, each to add as a view of the project, and a new view that starts from none of them. */
export const ModelFileViews = memo(function ModelFileViews({ projectId, scene }: { projectId: string; scene: ModelScene }) {
  const heading = useId();
  /** The saved view being added; "" for a new view of the model, null while none is. */
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState("");
  // How often each saved view is in the list already, so that a second one is added on purpose.
  const usedKey = useLive((state) => JSON.stringify(state.views.flatMap(({ source }) => (source?.inputId === scene.inputId && source.savedViewId !== null ? [source.savedViewId] : []))));
  const used: string[] = JSON.parse(usedKey);

  async function add(savedViewId: string | null, name: string) {
    setAdding(savedViewId ?? "");
    setError("");
    try {
      // The new list arrives as an event, as for every change of it.
      await api(`/api/projects/${projectId}/views`, {
        method: "POST",
        json: { inputId: scene.inputId, sceneRevision: scene.sceneRevision, savedViewId, name, group: null, aspect: null },
      });
    } catch (problem) {
      setError(`The view was not added. ${problem instanceof Error ? problem.message : String(problem)}`);
    } finally {
      setAdding(null);
    }
  }

  const number = scene.savedViews.length;
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h4 id={heading} className="text-[13px] font-semibold">
            {number === 0 ? "No saved views" : <><span className="figures">{number}</span> {number === 1 ? "saved view" : "saved views"}</>}
          </h4>
          <p className="mt-0.5 text-xs text-ink-faint">Add the ones you want to the list of views. They cannot be rendered yet.</p>
        </div>
        <Button size="sm" busy={adding === ""} disabled={adding !== null} onClick={() => void add(null, NEW_VIEW_NAME)}>New view of the model</Button>
      </div>
      {error && <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>}
      {number > 0 && (
        <ul aria-labelledby={heading} className="mt-2 divide-y divide-line">
          {scene.savedViews.map((saved) => {
            const times = used.filter((id) => id === saved.id).length;
            return (
              <li key={saved.id} className="flex items-center gap-3 py-1.5 [contain-intrinsic-size:auto_40px] [content-visibility:auto]">
                <span className="min-w-0 flex-1 truncate text-[13px]" title={saved.name}>{saved.name}</span>
                {times > 0 && <span className="figures shrink-0 text-xs text-ink-faint">{count(times, "view", "views")} added</span>}
                <Button size="sm" busy={adding === saved.id} disabled={adding !== null} onClick={() => void add(saved.id, nameFromSavedView(saved.name))}>Add as a view</Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});
