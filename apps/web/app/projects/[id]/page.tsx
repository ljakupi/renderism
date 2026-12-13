import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getProject } from "@renderism/core";
import { Workspace } from "@/components/workspace";
import { readLayout } from "@/lib/layout-prefs";
import { openingPhase } from "@/lib/phases";
import "@/lib/server";
import { openProjectState } from "@/lib/state";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = /^[a-z0-9-]{8,64}$/.test(id) ? getProject(id) : undefined;
  if (!project) notFound();
  const state = await openProjectState(project);
  const jar = await cookies();
  // The phase named in the address (?phase=) is read by the screen itself; this is where it opens without one.
  return <Workspace initial={state} fallbackPhase={openingPhase(state)} layout={readLayout((name) => jar.get(name)?.value)} />;
}
