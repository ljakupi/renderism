import Link from "next/link";
import { listArtifacts, listProjects } from "@renderify/core";
import { NewProjectButton } from "@/components/project-form";
import { Badge } from "@/components/ui";
import { displayPath, fileUrl, STAGE_LABELS, timeAgo } from "@/lib/client";

export const dynamic = "force-dynamic";

export default function ProjectsPage() {
  const projects = listProjects().map((project) => ({ project, cover: listArtifacts(project.id, 1)[0] }));
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <header className="mb-8 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-faint">Renderify</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Projects</h1>
        </div>
        <NewProjectButton />
      </header>

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
          <h2 className="text-base font-semibold">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-md text-ink-soft">
            A project holds one building: its plans or model, the 3D scene built from them, and every render, video and tour made from that scene.
          </p>
          <div className="mt-5 flex justify-center"><NewProjectButton /></div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map(({ project, cover }) => (
            <li key={project.id}>
              <Link href={`/projects/${project.id}`} className="group block overflow-hidden rounded-2xl border border-line bg-surface transition-shadow hover:shadow-md">
                <div className="aspect-[16/9] bg-sunken">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={fileUrl(project.id, displayPath(cover.relPath))} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-ink-faint">No previews yet</div>
                  )}
                </div>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="truncate text-[15px] font-semibold group-hover:text-accent">{project.title}</h2>
                    <Badge tone="accent">{STAGE_LABELS[project.stage] ?? project.stage}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-ink-soft">{project.buildingType || project.description || "No description"}</p>
                  <p className="mt-2 text-xs text-ink-faint">Updated {timeAgo(project.updatedAt)}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
