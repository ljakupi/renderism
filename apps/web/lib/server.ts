import { registerBlenderJobs } from "@renderism/blender";
import { getProject, type Project } from "@renderism/core";
import { registerRenderJobs } from "@renderism/render";
import { registerSceneJobs } from "@renderism/scene";
import { registerSkpJobs } from "@renderism/skp";
import { ZodError } from "zod";

// Job handlers are registered once per server process.
registerBlenderJobs();
registerRenderJobs();
registerSkpJobs();
registerSceneJobs();

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function projectOr404(id: string): Project {
  const project = /^[a-z0-9-]{8,64}$/.test(id) ? getProject(id) : undefined;
  if (!project) throw new HttpError(404, "Project not found");
  return project;
}

/** Wrap a route handler: thrown errors become JSON responses with a fitting status. */
export function route<Ctx>(handler: (request: Request, ctx: Ctx) => Promise<Response> | Response) {
  return async (request: Request, ctx: Ctx): Promise<Response> => {
    try {
      // The app has no login and listens on localhost only. Refuse changes that another
      // website tries to make through the user's browser.
      const origin = request.headers.get("origin");
      if (request.method !== "GET" && origin && new URL(origin).host !== request.headers.get("host")) {
        throw new HttpError(403, "Cross-site request refused");
      }
      return await handler(request, ctx);
    } catch (error) {
      if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
      // A body that is not JSON (empty, or cut off) is the request's fault, not the app's.
      if (error instanceof SyntaxError) return Response.json({ error: "The request could not be read. Reload the page and try again." }, { status: 400 });
      if (error instanceof ZodError) {
        const first = error.issues[0];
        return Response.json({ error: first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input" }, { status: 400 });
      }
      const message = error instanceof Error ? error.message : String(error);
      // Known, user-facing conditions raised by the domain code are conflicts, not crashes.
      const status = /already|not found|not set|used up|stop it first|larger than|empty message|is not a render|project budget/i.test(message) ? 409 : 500;
      if (status === 500) console.error(error);
      return Response.json({ error: message }, { status });
    }
  };
}

export type IdParams = { params: Promise<{ id: string }> };
