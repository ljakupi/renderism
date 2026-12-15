import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { getArtifactByPath, resolveInProject } from "@renderism/core";
import { deliveryVersion, setFinalRender, singleDownload } from "@renderism/render";
import { z } from "zod";
import { contentTypeOf } from "@/lib/content-types";
import { answering, attachment } from "@/lib/download";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const renderPath = z.string({ error: "Name the render to download." }).min(1).max(200);
const body = z.object({ render: renderPath });
const query = z.object({ render: renderPath, size: z.enum(["working", "4k"], { error: "The size is either working or 4k." }).default("working") });

/**
 * One render as a file the browser saves straight to disk, under its view's name and version
 * ("street-side-v2.png"); with `?size=4k` its 4K version, which must have been made already
 * (POST below). A GET makes and charges nothing.
 */
export const GET = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const searchParams = new URL(request.url).searchParams;
  const { render: relPath, size } = query.parse({ render: searchParams.get("render") ?? undefined, size: searchParams.get("size") ?? undefined });
  const render = getArtifactByPath(project.id, relPath);
  if (!render || render.kind !== "render") throw new HttpError(404, "This render is not in this project. Reload the page and try again.");
  return answering(async () => {
    const file = singleDownload(project.id, render, size);
    let path: string;
    let bytes: number;
    try {
      path = resolveInProject(project.id, file.relPath);
      const stat = statSync(path);
      if (!stat.isFile()) throw new Error("not a file");
      bytes = stat.size;
    } catch {
      throw new HttpError(404, "The file of this render is missing. Make a new version of the view in Render, then try again.");
    }
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: {
        "Content-Type": contentTypeOf(path),
        "Content-Length": String(bytes),
        "Content-Disposition": attachment(file.name),
        // The name follows the view's, which can be renamed.
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
});

/** Choose which version of a view is the final one. */
export const PATCH = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { render } = body.parse(await request.json());
  return Response.json({ artifact: setFinalRender(project.id, render) });
});

/**
 * The 4K version of one render, for download. This is the only place a render larger than
 * working size is made, and only because the user pressed the button. Answers when the file
 * exists (about half a minute the first time, at once after that).
 */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { render } = body.parse(await request.json());
  return Response.json({ hires: await deliveryVersion(project.id, render) });
});
