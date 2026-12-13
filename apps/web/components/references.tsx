"use client";

import { ImagePlus, Images, Trash2 } from "lucide-react";
import { memo, useRef, useState } from "react";
import type { InputFile } from "@renderism/core";
import { thumbUrl } from "@/lib/client";
import { placeOf } from "@/lib/focus";
import type { Uploads } from "@/lib/uploads";
import { PendingTiles, TILE } from "./pending-tiles";
import { IconButton } from "./ui";

/** Every reference photo is shown in a box of these proportions, cropped to fill it: the grid stays even, and the photo opens whole. */
const REFERENCE_RATIO = 4 / 3;
/** Photos whose images load at once: the first rows; the rest wait until scrolled to. */
const EAGER = 6;

export type ReferenceActions = {
  open: (relPath: string) => void;
  /** Resolves to whether the photo was removed. */
  remove: (reference: InputFile) => Promise<boolean>;
  choose: () => void;
};

type Props = { projectId: string; references: InputFile[]; uploads: Uploads; actions: ReferenceActions };

/** The reference photos of a project: a card for each, a card for each file on its way, and "Add a photo" last. */
export const ReferencePhotos = memo(function ReferencePhotos({ projectId, references, uploads, actions }: Props) {
  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="references-heading" className="text-[15px] font-semibold">References</h3>
        <p className="text-[13px] text-ink-soft">Only the look is taken from these: light, mood, colours and how materials feel</p>
      </div>
      <ul aria-labelledby="references-heading" className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] items-start gap-3">
        {references.map((reference, index) => (
          <ReferenceCard key={reference.id} projectId={projectId} reference={reference} eager={index < EAGER} actions={actions} />
        ))}
        <PendingTiles uploads={uploads} section="reference" ratio={REFERENCE_RATIO} />
        <li className="self-stretch">
          <button
            type="button"
            onClick={actions.choose}
            className="flex size-full min-h-[110px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-concrete px-4 text-center text-[13px] text-ink-soft transition-colors hover:border-ink-faint hover:text-ink"
          >
            <ImagePlus className="size-4" aria-hidden />
            Add a photo
          </button>
        </li>
      </ul>
    </section>
  );
});

type CardProps = { projectId: string; reference: InputFile; eager: boolean; actions: ReferenceActions };

/** One reference photo, shown as it is: no tint, no shadow, the corners of every other image. */
const ReferenceCard = memo(function ReferenceCard({ projectId, reference, eager, actions }: CardProps) {
  const [failed, setFailed] = useState(false);
  const item = useRef<HTMLLIElement>(null);
  const name = reference.filename;

  async function remove() {
    const focusNext = placeOf(item.current);
    if (await actions.remove(reference)) focusNext();
  }

  return (
    <li ref={item} className={`${TILE} border-line`}>
      <button type="button" onClick={() => actions.open(reference.relPath)} aria-label={`Open ${name}`} className="block w-full rounded-md">
        {failed ? (
          <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken px-2 text-center text-xs text-ink-faint" style={{ aspectRatio: REFERENCE_RATIO }}>
            <Images className="size-4" aria-hidden />
            This photo can&apos;t be shown
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            src={thumbUrl(projectId, "tile", reference.relPath)}
            alt=""
            onError={() => setFailed(true)}
            className="block w-full rounded-md bg-sunken object-cover"
            style={{ aspectRatio: REFERENCE_RATIO }}
          />
        )}
      </button>
      <div className="flex items-center gap-0.5 pb-0.5 pl-1.5 pt-1.5">
        <p className="min-w-0 flex-1 truncate text-xs text-ink-soft" title={name}>{name}</p>
        <IconButton label={`Remove ${name}`} danger onClick={() => void remove()}>
          <Trash2 className="size-4" aria-hidden />
        </IconButton>
      </div>
    </li>
  );
});
