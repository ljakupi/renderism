import { createProject, listProjects } from "@renderify/core";
import { route } from "@/lib/server";

export const dynamic = "force-dynamic";

export const GET = route(() => Response.json({ projects: listProjects() }));

export const POST = route(async (request) => {
  const project = createProject(await request.json());
  return Response.json({ project }, { status: 201 });
});
