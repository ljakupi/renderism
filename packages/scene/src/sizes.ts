// The size of a physical render. Every render the code makes is at the working size; the delivery
// size is made only from the user's "Download 4K" click (rule 2).
export type FrameSize = { width: number; height: number };

export const WORKING_LONG_EDGE = 1400;
export const DELIVERY_LONG_EDGE = 3840;

/** The narrowest frame side: the short side is rounded to an even number of pixels, so 2 is the least that is not empty. */
const MIN_SHORT_SIDE = 2;

/** `longEdge` on the longer side of the aspect; the other side rounded to the nearest even number of pixels. */
export function frameSize([w, h]: [number, number], longEdge: number): FrameSize {
  if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) throw new Error(`frameSize: the aspect ${w}:${h} is not two positive numbers`);
  if (!(Number.isInteger(longEdge) && longEdge > 0)) throw new Error(`frameSize: the long edge ${longEdge} is not a positive whole number of pixels`);
  const even = (x: number) => Math.round(x / 2) * 2;
  const short = even((longEdge * Math.min(w, h)) / Math.max(w, h));
  if (short < MIN_SHORT_SIDE) {
    throw new Error(`frameSize: the aspect ${w}:${h} is too narrow for a ${longEdge} px long edge; its short side would be ${short} px, at least ${MIN_SHORT_SIDE} are needed`);
  }
  return w >= h ? { width: longEdge, height: short } : { width: short, height: longEdge };
}
