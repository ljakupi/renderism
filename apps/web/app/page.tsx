import Link from "next/link";
import { isRejected, listArtifacts, listProjects, totalSpentUsd } from "@renderism/core";
import { NewProjectButton } from "@/components/project-form";
import { Logo } from "@/components/logo";
import { displayPath, fileUrl, money, timeAgo } from "@/lib/client";

export const dynamic = "force-dynamic";

export default function ProjectsPage() {
  const projects = listProjects().map((project) => ({ project, cover: listArtifacts(project.id, 10).find((artifact) => !isRejected(artifact)) }));
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <header className="mb-8 flex items-end justify-between gap-4">
        <div>
          <Logo />
          <h1 className="display mt-6 text-3xl">Projects</h1>
          {projects.length > 0 && (
            <p className="mt-2 text-[13px] text-ink-soft">
              <span className="figures">{money(totalSpentUsd())}</span> spent so far, all projects together
            </p>
          )}
        </div>
        <NewProjectButton />
      </header>

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
          <h2 className="text-base font-semibold">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-md text-ink-soft">
            A project holds one building: the views of your design, the look you settle on, and every render made from them.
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
                    <div className="flex h-full items-center justify-center text-xs text-ink-faint">No renders yet</div>
                  )}
                </div>
                <div className="p-4">
                  <h2 className="truncate text-[15px] font-semibold group-hover:text-accent">{project.title}</h2>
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
