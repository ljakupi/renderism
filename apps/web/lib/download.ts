import { DownloadRefused, FourKFailed } from "@renderism/render";
import { z } from "zod";
import { fourKFailureReason } from "@/lib/deliver";
import { HttpError } from "@/lib/server";

/**
 * A zip download as it comes, chunk by chunk, so a zip of 4K files is never held whole. `name` is
 * the file name the browser saves it under; its ASCII form goes in `filename`, the full one in
 * `filename*`.
 */
export function zipResponse(zip: AsyncIterable<Uint8Array>, name: string): Response {
  const chunks = zip[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    // The browser stopped the download: close the file being read.
    async cancel() {
      await chunks.return?.();
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": attachment(name), "Cache-Control": "no-store" },
  });
}

/** A Content-Disposition that saves the file as `name`: its ASCII form in `filename`, the full one in `filename*`. */
export function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** The most views one download may name by id; a shot list is far shorter. */
const MAX_VIEWS = 1000;
export const viewIds = z.array(z.string().min(1).max(64)).max(MAX_VIEWS, `At most ${MAX_VIEWS} views can be downloaded at once.`);

/** The ticked views of `?views=<id>,<id>`; undefined when the request names none, so every view counts. */
export function viewsOf(request: Request): string[] | undefined {
  const listed = new URL(request.url).searchParams.get("views");
  return listed === null ? undefined : viewIds.parse(listed.split(",").filter(Boolean));
}

/**
 * Run a step of "Download all", turning its refusals into answers the page can show: a refusal is
 * a 409 with its sentence, and a 4K version that failed part-way names the view, with the reason
 * in plain words.
 */
export async function answering(step: () => Promise<Response>): Promise<Response> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof DownloadRefused) throw new HttpError(409, error.message);
    if (error instanceof FourKFailed) {
      const cause = error.cause instanceof Error ? error.cause.message : String(error.cause);
      console.error(error.cause);
      throw new HttpError(502, `${error.message} ${fourKFailureReason(cause)} The 4K versions made before it are kept; ask again to make the rest.`);
    }
    throw error;
  }
}
