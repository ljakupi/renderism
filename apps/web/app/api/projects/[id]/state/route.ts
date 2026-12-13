import { projectOr404, route, type IdParams } from "@/lib/server";
import { openProjectState } from "@/lib/state";

export const dynamic = "force-dynamic";

export const GET = route<IdParams>(async (_request, { params }) => Response.json(await openProjectState(projectOr404((await params).id))));
