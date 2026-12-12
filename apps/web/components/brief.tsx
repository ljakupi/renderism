"use client";

import { useState } from "react";
import type { Project } from "@renderism/core";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Textarea } from "./ui";

/** The render brief: the one description of materials and look that every render of the project shares. */
export function Brief({ project, agentRunning }: { project: Project; agentRunning: boolean }) {
  const [editing, setEditing] = useState(false);
  const [scene, setScene] = useState(project.briefScene);
  const [look, setLook] = useState(project.briefLook);
  const [views, setViews] = useState(project.briefViews);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const empty = !project.briefScene && !project.briefLook && !project.briefViews;

  function edit() {
    setScene(project.briefScene);
    setLook(project.briefLook);
    setViews(project.briefViews);
    setError("");
    setEditing(true);
  }
  async function save() {
    setBusy(true);
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", json: { briefScene: scene, briefLook: look, briefViews: views } });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="brief-heading">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="brief-heading" className="text-sm font-semibold">Render brief</h2>
        {!editing && !empty && <button onClick={edit} disabled={agentRunning} className="text-xs text-ink-faint underline-offset-2 hover:text-ink hover:underline disabled:opacity-50">Edit</button>}
      </div>

      {editing ? (
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <Field label="Building, site and materials" hint="One definite appearance per element, including neighbours, trees and cars. Renders made after you save follow this.">
            <Textarea rows={8} value={scene} onChange={(e) => setScene(e.target.value)} />
          </Field>
          <Field label="Look" hint="Light, sky, colours, mood.">
            <Textarea rows={5} value={look} onChange={(e) => setLook(e.target.value)} />
          </Field>
          <Field label="Views and shared elements" hint="Where each camera stands and what the views have in common. The agent uses it to keep the same things looking the same in every view.">
            <Textarea rows={6} value={views} onChange={(e) => setViews(e.target.value)} />
          </Field>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={save}>Save brief</Button>
          </div>
        </div>
      ) : empty ? (
        <p className="rounded-2xl border border-line bg-surface px-4 py-5 text-[13px] text-ink-soft">
Not written yet. The agent writes it after studying your images: how your views relate and what they share, what each part of the building and its surroundings is made of, and the look taken from your style references. Every render follows it, which keeps the views consistent.
        </p>
      ) : (
        <dl className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {project.briefScene && <BriefPart title="Building, site and materials" text={project.briefScene} />}
          {project.briefLook && <BriefPart title="Look" text={project.briefLook} />}
          {project.briefViews && <BriefPart title="Views and shared elements" text={project.briefViews} />}
        </dl>
      )}
    </section>
  );
}

function BriefPart({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 420;
  return (
    <div className="px-4 py-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-faint">{title}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-ink">
        {long && !open ? `${text.slice(0, 380).trimEnd()}…` : text}
        {long && (
          <button onClick={() => setOpen(!open)} className="ml-1.5 text-xs text-accent underline-offset-2 hover:underline">
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </dd>
    </div>
  );
}
