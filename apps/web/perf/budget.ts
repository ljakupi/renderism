// The performance budget of issue #55 and its judgement. Measured by check.ts; what each item means
// and the last figures are in docs/ui-performance.md.

/** An image the gallery loaded: the width of its file, and the width it is shown at in CSS pixels. */
export type GalleryImage = { fileWidth: number; boxWidth: number };

/** The items with one figure each, and the most each may be. */
const LIMITS = {
  /** Opening the project until the gallery is usable. */
  galleryUsableMs: 2000,
  /** The longest task while scrolling the gallery, and while dragging the compare slider; 0 without a long one. */
  scrollLongestTaskMs: 50,
  compareLongestTaskMs: 50,
  /** From choosing a view until One view shows a first image of it. */
  viewerFirstImageMs: 150,
  /** Layout shift while the sharper image takes the place of the first, and while the gallery loads. */
  viewerSwapShift: 0,
  galleryLayoutShift: 0,
  /** Components rendered again outside the part an event belongs to. */
  chatEventStrayRenders: 0,
  progressEventStrayRenders: 0,
} as const;

/** The most an image file may be wider than its box: twice, for sharp screens (THUMBNAIL_SIZES in packages/render). */
const FILE_TO_BOX = 2;

export type Figure = keyof typeof LIMITS;
export const FIGURES = Object.keys(LIMITS) as Figure[];

export type Measured = Record<Figure, number> & { galleryImages: GalleryImage[] };
/** `figure` is what was measured (for the images, the widest file against its box), `limit` the most it may be. */
export type JudgedItem = { item: keyof Measured; passed: boolean; figure: number; limit: number };
export type Verdict = { passed: boolean; items: JudgedItem[] };

/** An item that was not measured has no figure (NaN), which is within no limit. */
const within = (figure: number, limit: number) => Number.isFinite(figure) && figure >= 0 && figure <= limit;

function widestImage(images: readonly GalleryImage[] | undefined): number {
  return images?.length ? Math.max(...images.map(({ fileWidth, boxWidth }) => fileWidth / boxWidth)) : Number.NaN;
}

/** Whether what was measured is within the budget, item by item. An item that was not measured fails. */
export function judge(measured: Measured): Verdict {
  const widest = widestImage(measured.galleryImages);
  const items: JudgedItem[] = [
    ...FIGURES.map((item) => ({ item, passed: within(measured[item], LIMITS[item]), figure: measured[item], limit: LIMITS[item] })),
    { item: "galleryImages", passed: within(widest, FILE_TO_BOX), figure: widest, limit: FILE_TO_BOX },
  ];
  return { passed: items.every((item) => item.passed), items };
}
