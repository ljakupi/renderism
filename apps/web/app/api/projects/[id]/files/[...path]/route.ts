import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { resolveInProject } from "@renderism/core";
import { contentTypeOf } from "@/lib/content-types";
import { HttpError, projectOr404, route } from "@/lib/server";

/** Serve a file from the project's folder. Paths that leave the folder are refused. */
export const GET = route<{ params: Promise<{ id: string; path: string[] }> }>(async (_request, { params }) => {
  const { id, path } = await params;
  const project = projectOr404(id);
  let file: string;
  let size: number;
  try {
    file = resolveInProject(project.id, path.join("/"));
    const stat = statSync(file);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    throw new HttpError(404, "File not found");
  }
  const type = contentTypeOf(file);
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(size),
      // Generated files never change once written; anything else is downloaded, not rendered.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ...(type === "application/octet-stream" ? { "Content-Disposition": "attachment" } : {}),
    },
  });
});
