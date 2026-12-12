import { subscribe } from "@renderism/core";
import { projectOr404, route, type IdParams } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Server-sent events: every change to the project while the page is open. */
export const GET = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup(); // the client went away
        }
      };
      send("retry: 1500\n\n");
      const unsubscribe = subscribe(project.id, (event) => send(`data: ${JSON.stringify(event)}\n\n`));
      const heartbeat = setInterval(() => send(": keep-alive\n\n"), 15_000);
      cleanup = () => {
        unsubscribe();
        clearInterval(heartbeat);
      };
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
});
