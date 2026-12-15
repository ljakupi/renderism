import { spendingOverview } from "@renderism/core";
import { projectOr404, route, type IdParams } from "@/lib/server";

export const dynamic = "force-dynamic";

/** What the project has spent, and on what. */
export const GET = route<IdParams>(async (_request, { params }) => Response.json(spendingOverview(projectOr404((await params).id).id)));
