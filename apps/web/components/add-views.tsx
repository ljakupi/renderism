"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Project } from "@renderism/core";
import { api, uploadInputs } from "@/lib/client";
import { ErrorNote } from "./ui";

export type AddViewsHandle = { choose: () => void };

/**
 * The "Add views" tool: a file chooser for images, each added as a view of the design. Choosing
 * views also settles how a project that has not said so yet starts: from an existing design.
 * Shows its own progress and errors where it is mounted.
 */
export function AddViews({ project, ref }: { project: Project; ref: Ref<AddViewsHandle> }) {
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");
  useImperativeHandle(ref, () => ({ choose: () => picker.current?.click() }), []);

  async function add(files: File[]) {
    if (!files.length) return;
    setError("");
    setUploading(files.length);
    try {
      if (!project.startMode) await api(`/api/projects/${project.id}`, { method: "PATCH", json: { startMode: "existing" } });
      await uploadInputs(project.id, files, () => "snapshot", () => setUploading((n) => n - 1));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(0);
    }
  }

  return (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept="image/*"
        onChange={(e) => {
          void add([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {uploading > 0 && <p role="status" className="mb-3 text-[13px] text-ink-soft">Adding {uploading} {uploading === 1 ? "view" : "views"}…</p>}
      {error && <div className="mb-3"><ErrorNote>{error}</ErrorNote></div>}
    </>
  );
}
