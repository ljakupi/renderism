"use client";

import { Box, Images } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { thumbUrl } from "@/lib/client";
import { cx } from "./ui";

const BOX = "h-9 w-[52px] shrink-0 rounded-md";

/**
 * The panel-size thumbnail of a view or a render, in a 52 x 36 px box. Without an image, or when
 * the image cannot be read, the box shows the views icon on `sunken`, never a broken image.
 * `ofModel`: a view of the 3D model, which has no image yet, shows the model file icon instead.
 * Give it `key={relPath}` so a new image starts again from a fresh attempt.
 */
export function Thumbnail({ projectId, relPath, eager, ofModel }: { projectId: string; relPath: string | null; eager?: boolean; ofModel?: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // An error that came before the page was hydrated never reached onError.
  useEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  if (!relPath || failed) {
    const Icon = ofModel ? Box : Images;
    return (
      <span className={cx(BOX, "flex items-center justify-center bg-sunken text-ink-faint ring-1 ring-line")}>
        <Icon className="size-4" aria-hidden />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={image}
      src={thumbUrl(projectId, "panel", relPath)}
      alt=""
      width={52}
      height={36}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
      // A ring, not a border: the box stays 52 x 36 px inside, the size the thumbnail was made for.
      className={cx(BOX, "bg-sunken object-cover ring-1 ring-line")}
    />
  );
}
