"use client";

import { Download } from "lucide-react";
import { memo } from "react";
import type { Destination } from "@/lib/address";
import { fileUrl } from "@/lib/client";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { webOf, type RenderGroup } from "./renders";
import { Thumbnail } from "./thumbnail";
import { Badge } from "./ui";

type Props = { projectId: string; groups: RenderGroup[]; onOpen: (relPath: string) => void; hrefFor: (to: Destination) => string };

/** Deliver: one row per view with its chosen render, its working-size download and the viewer for 4K. */
export const DeliverCanvas = memo(function DeliverCanvas({ projectId, groups, onOpen, hrefFor }: Props) {
  return (
    <>
      <PhaseHeader title="Deliver" lead="The chosen render of each view, ready to download." />
      {groups.length === 0 ? (
        <EmptyPhase
          holds="The chosen render of each view will be listed here, ready to download."
          next="Make the renders first; they are started in Look and chosen in Render."
          action={<PhaseLink href={hrefFor({ phase: "render" })}>Go to Render</PhaseLink>}
        />
      ) : (
        <ul className="@container divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {groups.map((group) => {
            const { chosen } = group;
            const version = group.versions.indexOf(chosen) + 1;
            return (
              <li key={group.source} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                <Thumbnail key={webOf(chosen)} projectId={projectId} relPath={webOf(chosen)} eager />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink" title={group.title}>{group.title}</span>
                  <span className="figures block truncate text-xs text-ink-faint">
                    Version {version} of {group.versions.length}
                    {chosen.meta.width && chosen.meta.height ? ` · ${String(chosen.meta.width)} × ${String(chosen.meta.height)} px` : ""}
                  </span>
                </span>
                {Boolean(chosen.meta.hires) && <span className="hidden @md:inline-flex"><Badge tone="good">4K ready</Badge></span>}
                <a
                  href={fileUrl(projectId, chosen.relPath)}
                  download
                  aria-label={`Download ${group.title} at working size`}
                  title="Download at working size"
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 font-medium hover:bg-sunken"
                >
                  <Download className="size-3.5" aria-hidden />
                  {/* On a narrow canvas the icon stands alone; the link keeps its name. */}
                  <span className="hidden @md:inline">Download</span>
                </a>
                <button
                  onClick={() => onOpen(chosen.relPath)}
                  aria-label={`Open ${group.title} to compare it or download it in 4K`}
                  className="inline-flex h-7 shrink-0 items-center rounded-lg px-2.5 font-medium text-accent hover:bg-accent-soft"
                >
                  Open
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
});
