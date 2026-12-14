// A failure carries two texts: the technical message, for the assistant (which corrects its next
// call from it) and for debugging, and a reason in plain words for the architect. The code that
// knows what went wrong writes both; the job queue stores both.

/** An error with a sentence for the architect next to its technical message. */
export class FailureWithReason extends Error {
  readonly reason: string;
  constructor(message: string, reason: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FailureWithReason";
    this.reason = reason;
  }
}

/** The plain sentence an error carries, if it carries one. */
export function reasonOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("reason" in error)) return undefined;
  const { reason } = error;
  return typeof reason === "string" && reason.trim() ? reason.trim() : undefined;
}

/** What the queue stores for a failure that does not say what went wrong in plain words. */
export const GENERAL_REASON = "Something went wrong before this was finished. Try again, or ask the assistant what happened.";

/** What a job left queued or running when the app stopped says once the app starts again. */
export const INTERRUPTED_REASON = "The app was restarted before this was finished. Start it again, or ask the assistant to.";
