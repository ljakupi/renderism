/** Where the reader of a transcript is, in px from its top. */
export type Place = {
  /** Whether the transcript moves along with what is written at its end. */
  following: boolean;
  top: number;
  /** The furthest `top` could go when the transcript was last laid out. */
  end: number;
};

/** Coming this close to the end, the reader is followed again. */
const NEAR_END_PX = 60;
/** A browser can stop a fraction of a pixel short of the end. */
const ROUNDING_PX = 1;

/**
 * The reader's place after a scroll. The browser reports a scroll a frame late, and the answer may
 * have grown by then: what was written since counts as below the end the reader was at, not as a
 * distance they moved. So the place is compared with the end of the last layout, or with the end now
 * where the transcript has become shorter.
 *
 * Only the reader's own move changes the following: up, however little, stops it; back down to near
 * the end resumes it. A transcript that becomes shorter moves the reader too: when an answer is
 * complete, its message counts as a few lines until it is drawn, and the browser puts a reader
 * inside it at that temporary end. That is a move up, so it never counts as coming back.
 */
export function placeAfterScroll(before: Place, now: { top: number; end: number }): Place {
  const below = Math.min(before.end, now.end) - now.top;
  const movedUp = now.top < before.top && below > ROUNDING_PX;
  const cameBack = now.top > before.top && below < NEAR_END_PX;
  return { ...before, top: now.top, following: before.following ? !movedUp : cameBack };
}
