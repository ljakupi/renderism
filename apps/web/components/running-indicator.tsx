"use client";

import { CircleAlert, Loader2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Job } from "@renderism/core";
import { api } from "@/lib/client";
import { useLive } from "@/lib/live";
import { jobTitle, runningIndicator } from "@/lib/phases";
import { cx } from "./ui";

/**
 * The top bar's line on what is running ("Rendering 1 of 2"). It opens a list of what runs, what
 * waits and what failed since `since`; when only failures are left it says how many, until cleared.
 */
export function RunningIndicator({ since, onClear }: { since: number; onClear: () => void }) {
  const jobs = useLive((state) => state.jobs);
  const { text, running, waiting, failed } = useMemo(() => runningIndicator(jobs, since), [jobs, since]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    const onPointer = (event: PointerEvent) => event.target instanceof Node && !box.current?.contains(event.target) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const visible = Boolean(text) || failed.length > 0;
  // The list starts closed each time the indicator comes back.
  useEffect(() => {
    if (!visible) setOpen(false);
  }, [visible]);

  if (!visible) return null;
  const allRenders = failed.every(({ job }) => job.type.startsWith("render."));
  const failedLabel = `${failed.length} ${allRenders ? "render" : "task"}${failed.length === 1 ? "" : "s"} failed`;
  const stop = (job: Job) => api(`/api/jobs/${job.id}`, { method: "DELETE" }).catch((e) => setError((e as Error).message));

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={listId}
        className={cx(
          "flex h-7 items-center gap-2 rounded-lg border bg-paper pl-2 pr-2.5 text-xs whitespace-nowrap",
          text ? "border-line text-ink-soft" : "border-bad-soft text-bad",
        )}
      >
        {text ? <Loader2 className="size-3.5 text-ink-faint motion-safe:animate-spin" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
        <span className="figures">{text ?? failedLabel}</span>
      </button>

      {open && (
        <div id={listId} className="absolute right-0 top-full z-30 mt-2 w-80 rounded-2xl border border-line bg-surface p-2 text-[13px] shadow-float">
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {running.map((job) => (
              <Row key={job.id} title={jobTitle(job)} detail={job.message || "Running"} onStop={() => stop(job)} />
            ))}
            {waiting.map((job) => (
              <Row key={job.id} title={jobTitle(job)} detail="Waiting its turn" onStop={() => stop(job)} />
            ))}
            {failed.map(({ job, reason }) => (
              <li key={job.id} className="px-2 py-2">
                <p className="font-medium text-bad">{jobTitle(job)} failed</p>
                <p className="mt-0.5 text-ink-soft">{reason}</p>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="px-2 py-1.5 text-bad">{error}</p>}
          {failed.length > 0 && (
            <div className="border-t border-line px-2 pt-2">
              <button onClick={() => { onClear(); setOpen(false); }} className="text-xs text-ink-soft hover:text-ink">
                Clear the failures from this list
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ title, detail, onStop }: { title: string; detail: string; onStop: () => void }) {
  return (
    <li className="flex items-start gap-2 px-2 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{title}</span>
        <span className="block truncate text-ink-soft">{detail}</span>
      </span>
      <button onClick={onStop} aria-label={`Stop ${title}`} className="shrink-0 text-xs text-ink-faint hover:text-bad">Stop</button>
    </li>
  );
}
