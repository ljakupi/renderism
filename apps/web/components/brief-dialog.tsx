"use client";

import { useState } from "react";
import type { Project } from "@renderism/core";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Modal, Textarea } from "./ui";

type Props = { project: Project; agentRunning: boolean; open: boolean; onClose: () => void };

/**
 * The brief in a dialog: the one description of the building, the look and the views that every
 * render of the project follows. It opens for reading, and can be edited and saved there. Nothing
 * of it is in the page until the dialog opens.
 */
export function BriefDialog({ project, agentRunning, open, onClose }: Props) {
  return (
    <Modal open={open} onClose={onClose} title="The brief">
      {open && <BriefBody project={project} agentRunning={agentRunning} />}
    </Modal>
  );
}

function BriefBody({ project, agentRunning }: { project: Project; agentRunning: boolean }) {
  const [editing, setEditing] = useState(false);
  const [scene, setScene] = useState(project.briefScene);
  const [look, setLook] = useState(project.briefLook);
  const [views, setViews] = useState(project.briefViews);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Whether the form was opened once, so the focus comes back to "Edit" when it closes. */
  const [touched, setTouched] = useState(false);

  function edit() {
    setScene(project.briefScene);
    setLook(project.briefLook);
    setViews(project.briefViews);
    setError("");
    setEditing(true);
    setTouched(true);
  }
  async function save() {
    setError("");
    setBusy(true);
    try {
      // The page follows the saved brief through the project's event stream.
      await api(`/api/projects/${project.id}`, { method: "PATCH", json: { briefScene: scene, briefLook: look, briefViews: views } });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <div className="space-y-3">
        <Field label="Building, site and materials" hint="One definite appearance per element, including neighbours, trees and cars. Renders made after you save follow this.">
          <Textarea rows={7} value={scene} onChange={(e) => setScene(e.target.value)} />
        </Field>
        <Field label="Look" hint="Light, sky, colours, mood.">
          <Textarea rows={5} value={look} onChange={(e) => setLook(e.target.value)} autoFocus />
        </Field>
        <Field label="Views and shared elements" hint="Where each camera stands and what the views have in common, so that what they share appears the same in every view.">
          <Textarea rows={5} value={views} onChange={(e) => setViews(e.target.value)} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>Save the brief</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <dl className="space-y-4">
        <BriefPart title="Look" text={project.briefLook} />
        <BriefPart title="Building, site and materials" text={project.briefScene} />
        <BriefPart title="Views and shared elements" text={project.briefViews} />
      </dl>
      <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
        {agentRunning && <p className="min-w-0 flex-1 text-[13px] text-ink-soft">The assistant is working. Edit the brief once it has finished.</p>}
        {/* Back here after editing, since the control that had the focus is gone. */}
        <Button onClick={edit} disabled={agentRunning} autoFocus={touched}>Edit</Button>
      </div>
    </div>
  );
}

function BriefPart({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-ink-soft">{title}</dt>
      <dd className="mt-1 max-w-[70ch] whitespace-pre-wrap text-[14px] leading-relaxed text-ink">{text || <span className="text-ink-faint">Not written yet.</span>}</dd>
    </div>
  );
}
