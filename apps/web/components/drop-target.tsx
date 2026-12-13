"use client";

import { Upload } from "lucide-react";
import { useEffect, useState } from "react";

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/**
 * Takes files dropped anywhere on the page, and while files are dragged over the page outlines the
 * whole canvas to show that it will take them. Place it in the canvas's positioned container.
 * `onFiles` should keep its identity between renders: the page's listeners are set up again when it changes.
 * `label` says what dropping does.
 */
export function DropTarget({ onFiles, label }: { onFiles: (files: File[]) => void; label: string }) {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    // `dragover` repeats every few dozen milliseconds while files are over the page; when it stops
    // coming, the files have left the window (or the drag was cancelled).
    let leave: ReturnType<typeof setTimeout> | undefined;
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setDragging(true);
      clearTimeout(leave);
      leave = setTimeout(() => setDragging(false), 200);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      clearTimeout(leave);
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length) onFiles(files);
    };
    window.addEventListener("dragenter", over);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      clearTimeout(leave);
      window.removeEventListener("dragenter", over);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);

  if (!dragging) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent">
      <span className="flex items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-2 text-[13px] font-medium text-ink shadow-float">
        <Upload className="size-4 text-accent" aria-hidden />
        {label}
      </span>
    </div>
  );
}
