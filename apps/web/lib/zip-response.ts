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
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
