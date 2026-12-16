/**
 * Saves a value that changes faster than it can be sent: one request at a time, and after it only the
 * newest value that came meanwhile. So requests never overtake each other, and the last one wins.
 */
export function saveLatest<T>(send: (value: T) => Promise<unknown>, onError: (message: string) => void) {
  let next: { value: T } | null = null;
  let sending = false;
  let failed = false;
  async function run() {
    if (sending) return;
    sending = true;
    for (let item = next; item; item = next) {
      next = null;
      try {
        await send(item.value);
        failed = false;
      } catch (error) {
        failed = true;
        // With a newer value waiting, that one is the next try.
        if (!next) onError(error instanceof Error ? error.message : String(error));
      }
    }
    sending = false;
    if (!failed) onError("");
  }
  return {
    save(value: T) {
      next = { value };
      void run();
    },
    /** Whether the newest value is not stored yet: it is on its way, or it could not be saved. */
    unsaved: () => sending || failed,
  };
}
