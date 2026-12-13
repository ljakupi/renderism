"use client";

import { useState } from "react";
import type { Project } from "@renderism/core";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Modal, Textarea } from "./ui";

type Brief = { scene: string; look: string; views: string };
/** The brief being edited, and the stored brief it started from. */
type Draft = Brief & { from: Brief };

const briefOf = (project: Project): Brief => ({ scene: project.briefScene, look: project.briefLook, views: project.briefViews });
const sameBrief = (a: Brief, b: Brief) => a.scene === b.scene && a.look === b.look && a.views === b.views;

type Props = { project: Project; agentRunning: boolean; open: boolean; onClose: () => void; onSaved: (project: Project) => void };

const WORKING = "The assistant is working. Edit the brief once it has finished.";

/**
 * The brief in a dialog: the one description of the building, the look and the views that every
 * render of the project follows. It opens for reading, and can be edited and saved there. Nothing
 * of it is in the page until the dialog opens. Changes not yet saved are kept when the dialog
 * closes, and are there again when it opens.
 */
export function BriefDialog({ project, agentRunning, open, onClose, onSaved }: Props) {
  /** The brief being edited; null while it is read. */
  const [draft, setDraft] = useState<Draft | null>(null);
  /** Whether the form was opened, so the focus comes back to "Edit" when it closes. */
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function edit() {
    setDraft({ ...briefOf(project), from: briefOf(project) });
    setError("");
    setEdited(true);
  }
  async function save(values: Brief) {
    setError("");
    setBusy(true);
    try {
      const { project: saved } = await api<{ project: Project }>(`/api/projects/${project.id}`, {
        method: "PATCH",
        json: { briefScene: values.scene, briefLook: values.look, briefViews: values.views },
      });
      onSaved(saved);
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="The brief">
      {open &&
        (draft ? (
          <BriefForm draft={draft} changed={!sameBrief(briefOf(project), draft.from)} onChange={setDraft} agentRunning={agentRunning} busy={busy} error={error} onCancel={() => setDraft(null)} onSave={save} />
        ) : (
          <BriefText project={project} agentRunning={agentRunning} returnFocus={edited} onEdit={edit} />
        ))}
    </Modal>
  );
}

type FormProps = { draft: Draft; changed: boolean; onChange: (draft: Draft) => void; agentRunning: boolean; busy: boolean; error: string; onCancel: () => void; onSave: (draft: Draft) => void };

function BriefForm({ draft, changed, onChange, agentRunning, busy, error, onCancel, onSave }: FormProps) {
  return (
    <div className="space-y-3">
      {changed && <p className="text-[13px] text-warn">The brief has changed since you started editing. Saving replaces it with what is here.</p>}
      <Field label="Building, site and materials" hint="One definite appearance per element, including neighbours, trees and cars. Renders made after you save follow this.">
        <Textarea rows={7} value={draft.scene} onChange={(e) => onChange({ ...draft, scene: e.target.value })} />
      </Field>
      <Field label="Look" hint="Light, sky, colours, mood.">
        <Textarea rows={5} value={draft.look} onChange={(e) => onChange({ ...draft, look: e.target.value })} autoFocus data-autofocus />
      </Field>
      <Field label="Views and shared elements" hint="Where each camera stands and what the views have in common, so that what they share appears the same in every view.">
        <Textarea rows={5} value={draft.views} onChange={(e) => onChange({ ...draft, views: e.target.value })} />
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex items-center justify-end gap-2">
        {agentRunning && <p className="min-w-0 flex-1 text-[13px] text-ink-soft">The assistant is working. Save once it has finished; your changes are kept.</p>}
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={agentRunning} onClick={() => onSave(draft)}>Save the brief</Button>
      </div>
    </div>
  );
}

type TextProps = { project: Project; agentRunning: boolean; returnFocus: boolean; onEdit: () => void };

function BriefText({ project, agentRunning, returnFocus, onEdit }: TextProps) {
  return (
    <div className="space-y-4">
      <dl className="space-y-4">
        <BriefPart title="Look" text={project.briefLook} />
        <BriefPart title="Building, site and materials" text={project.briefScene} />
        <BriefPart title="Views and shared elements" text={project.briefViews} />
      </dl>
      <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
        {agentRunning && <p className="min-w-0 flex-1 text-[13px] text-ink-soft">{WORKING}</p>}
        {/* Back here after editing, since the control that had the focus is gone. */}
        <Button onClick={onEdit} disabled={agentRunning} autoFocus={returnFocus}>Edit</Button>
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
