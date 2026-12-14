// A failed tool call gives the assistant the technical error, which tells it what to change in its
// next call. When the failure also carries a sentence for the architect (a failed render's stored
// reason), that sentence follows on a line of its own: the assistant knows what the architect was
// told, and the chat shows the sentence instead of the technical text. The result reaches the chat
// as text, through the SDK on a real turn, so the line is how the sentence travels.
import { reasonOf } from "@renderism/core";

const SHOWN_TO_USER = "Shown to the user: ";
const SHOWN_LINE = /(?:^|\n)Shown to the user: ([^\n]+)\s*$/;

/** A tool's error result: the technical error, and the plain sentence when the error carries one. */
export function failure(error: unknown) {
  const reason = reasonOf(error);
  const content = [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }];
  if (reason) content.push({ type: "text" as const, text: `${SHOWN_TO_USER}${reason}` });
  return { content, isError: true };
}

/** A tool result's text as the chat stores it: what the call returned, and the sentence for the architect apart. */
export function splitToolOutput(text: string): { output: string; reason?: string } {
  const match = SHOWN_LINE.exec(text);
  const reason = match?.[1]?.trim();
  if (!match || !reason) return { output: text.trim() };
  return { output: text.slice(0, match.index).trim(), reason };
}
