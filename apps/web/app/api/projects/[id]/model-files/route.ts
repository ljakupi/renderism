import { modelFiles } from "@renderism/blender";
import { projectOr404, route, type IdParams } from "@/lib/server";

export const dynamic = "force-dynamic";

/** What is in the project's SketchUp files: the materials, tags and saved scenes of each, or why they could not be read. */
export const GET = route<IdParams>(async (_request, { params }) => Response.json({ files: modelFiles(projectOr404((await params).id).id) }));
