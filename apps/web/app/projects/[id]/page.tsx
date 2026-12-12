import { notFound } from "next/navigation";
import { getProject } from "@renderism/core";
import { Workspace } from "@/components/workspace";
import "@/lib/server";
import { projectState } from "@/lib/state";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = /^[a-z0-9-]{8,64}$/.test(id) ? getProject(id) : undefined;
  if (!project) notFound();
  return <Workspace initial={projectState(project)} />;
}
