"use client";

import { Box } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { ModelFile } from "@renderism/blender";
import { fileUrl, thumbUrl } from "@/lib/client";
import { materialLine, type Material } from "@/lib/skp-contents";


const rgb = ({ r, g, b }: Material["color"]) => `rgb(${r} ${g} ${b})`;

/** The picture of the model that SketchUp keeps in the file: 256 x 256 px, in a box of half that. */
export function SkpThumbnail({ projectId, relPath }: { projectId: string; relPath: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="flex size-32 shrink-0 items-center justify-center rounded-md bg-sunken text-ink-faint"><Box className="size-5" aria-hidden /></span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={fileUrl(projectId, relPath)} alt="The model as it was last saved in SketchUp" width={128} height={128} loading="lazy" decoding="async" onError={() => setFailed(true)} className="size-32 shrink-0 rounded-md bg-sunken object-contain" />
  );
}

/** The saved scenes and the tags of a SketchUp file, as far as they have been read. `scenesListed`: its saved scenes are listed elsewhere on the card. */
export function ScenesAndTags({ file: { surfaces, geometry }, scenesListed }: { file: ModelFile; scenesListed: boolean }) {
  const tags = surfaces.status === "read" ? surfaces.tags : [];
  return (
    <>
      {geometry.status === "read" && !scenesListed && (
        <Contents number={geometry.scenes.length} one="saved scene" many="saved scenes" className="flex flex-wrap gap-x-4 gap-y-1">
          {geometry.scenes.map((name, index) => <li key={index} className="max-w-full truncate text-[13px]" title={name}>{name}</li>)}
        </Contents>
      )}
      {tags.length > 0 && (
        <Contents number={tags.length} one="tag" many="tags" note="Their colours are not materials" className="flex flex-wrap gap-x-4 gap-y-1">
          {tags.map(({ name, color }, index) => (
            <li key={index} className="flex max-w-full items-center gap-1.5 text-[13px]">
              <span aria-hidden className="size-3 shrink-0 rounded-full ring-1 ring-inset ring-line" style={{ backgroundColor: rgb(color) }} />
              <span className="truncate" title={name}>{name}</span>
            </li>
          ))}
        </Contents>
      )}
    </>
  );
}

/** The materials of a SketchUp file, each with its swatch. */
export function Materials({ projectId, materials }: { projectId: string; materials: Material[] }) {
  return (
    <div className="mt-4 border-t border-line pt-4">
      <Contents number={materials.length} one="material" many="materials" className="grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-x-4 gap-y-2.5">
        {materials.map((material, index) => <MaterialRow key={index} projectId={projectId} material={material} />)}
      </Contents>
    </div>
  );
}

type ContentsProps = { number: number; one: string; many: string; note?: string; className: string; children: ReactNode };

/** A list under its number and name ("27 materials"); only a line that says so when there are none. */
function Contents({ number, one, many, note, className, children }: ContentsProps) {
  const heading = useId();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h4 id={heading} className="text-[13px] font-semibold">{number === 0 ? "No" : <span className="figures">{number}</span>} {number === 1 ? one : many}</h4>
        {note && <p className="text-xs text-ink-faint">{note}</p>}
      </div>
      {number > 0 && <ul aria-labelledby={heading} className={`mt-1.5 ${className}`}>{children}</ul>}
    </div>
  );
}

/** A material with its swatch: the texture, or the colour when it has none or it cannot be shown. A row out of sight is not drawn. */
function MaterialRow({ projectId, material }: { projectId: string; material: Material }) {
  const [failed, setFailed] = useState(false);
  const { name, color, texture } = material;
  return (
    <li className="flex min-w-0 items-center gap-2.5 [contain-intrinsic-size:auto_40px] [content-visibility:auto]">
      <span className="relative size-10 shrink-0 overflow-hidden rounded-md" style={{ backgroundColor: rgb(color) }}>
        {texture && !failed && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbUrl(projectId, "swatch", texture.file)} alt="" width={40} height={40} loading="lazy" decoding="async" onError={() => setFailed(true)} className="size-10 object-cover" />
        )}
        <span aria-hidden className="absolute inset-0 rounded-md ring-1 ring-inset ring-line" />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[13px]" title={name}>{name}</span>
        <span className="figures mt-0.5 block truncate text-xs text-ink-faint">{materialLine(material)}</span>
      </span>
    </li>
  );
}
