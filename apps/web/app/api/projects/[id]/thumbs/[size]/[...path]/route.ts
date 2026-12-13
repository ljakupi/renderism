import { readFileSync } from "node:fs";
import { ensureThumbnail, ThumbnailRefused } from "@renderism/render";
import { HttpError, projectOr404, route } from "@/lib/server";

/**
 * Serve the thumbnail of a view or a render, making it on the first request. Only the sizes in
 * THUMBNAIL_SIZES and images under the project's inputs/ or renders/ are served; anything else,
 * including a file that is not a readable image, is "not found".
 */
export const GET = route<{ params: Promise<{ id: string; size: string; path: string[] }> }>(async (_request, { params }) => {
  const { id, size, path } = await params;
  const project = projectOr404(id);
  let file: string;
  try {
    file = await ensureThumbnail(project.id, path.join("/"), size);
  } catch (error) {
    if (error instanceof ThumbnailRefused) throw new HttpError(404, "Thumbnail not found");
    throw error;
  }
  const bytes = readFileSync(file);
  return new Response(bytes, {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(bytes.byteLength),
      // A thumbnail is made once from a file that never changes under its path.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
