"use client";

import { Check, CircleSlash, X } from "lucide-react";
import type { Job } from "@renderify/core";
import { api, timeAgo } from "@/lib/client";
import { Spinner } from "./ui";

const LABELS: Record<string, string> = { "blender.exec": "Scene script", "blender.preview": "Preview render", "blender.info": "Scene read", "render.view": "Render", "render.upscale": "4K version" };

export function Activity({ jobs }: { jobs: Job[] }) {
  if (jobs.length === 0) return null;
  return (
    <section aria-labelledby="activity-heading">
      <h2 id="activity-heading" className="mb-3 text-sm font-semibold">Activity</h2>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {jobs.slice(0, 12).map((job) => {
          const active = job.status === "queued" || job.status === "running";
          return (
            <li key={job.id} className="flex items-center gap-3 px-4 py-2 text-[13px]">
              <span className="flex size-4 items-center justify-center">
                {active ? <Spinner className="size-3.5" /> : job.status === "succeeded" ? <Check className="size-3.5 text-accent" aria-label="Done" /> : job.status === "canceled" ? <CircleSlash className="size-3.5 text-ink-faint" aria-label="Canceled" /> : <X className="size-3.5 text-bad" aria-label="Failed" />}
              </span>
              <span className="w-32 shrink-0 text-ink">{LABELS[job.type] ?? job.type}</span>
              <span className="min-w-0 flex-1 truncate text-ink-soft">
                {job.status === "failed" ? job.error : job.status === "queued" ? "Waiting its turn" : active ? job.message : ""}
              </span>
              {active ? (
                <button onClick={() => api(`/api/jobs/${job.id}`, { method: "DELETE" }).catch(() => {})} className="text-xs text-ink-faint hover:text-bad">Cancel</button>
              ) : (
                <span className="shrink-0 text-xs text-ink-faint">{timeAgo(job.finishedAt ?? job.createdAt)}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
