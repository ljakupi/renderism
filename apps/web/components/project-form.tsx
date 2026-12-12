"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Project } from "@renderism/core";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, Modal, Textarea } from "./ui";

type Values = { title: string; buildingType: string; description: string; styleNotes: string; budgetUsd?: number };

export function ProjectFields({ values, onChange, withBudget }: { values: Values; onChange: (v: Values) => void; withBudget?: boolean }) {
  const set = (patch: Partial<Values>) => onChange({ ...values, ...patch });
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input data-autofocus required maxLength={120} value={values.title} onChange={(e) => set({ title: e.target.value })} placeholder="Lakeside house" />
      </Field>
      <Field label="Building type" hint="For example: single-family house, apartment, office fit-out.">
        <Input maxLength={80} value={values.buildingType} onChange={(e) => set({ buildingType: e.target.value })} />
      </Field>
      <Field label="Description">
        <Textarea rows={3} maxLength={2000} value={values.description} onChange={(e) => set({ description: e.target.value })} placeholder="Site, levels, rooms, anything the agent should know." />
      </Field>
      <Field label="Style notes" hint="Mood, materials, references. The agent uses these when it stages and renders.">
        <Textarea rows={2} maxLength={2000} value={values.styleNotes} onChange={(e) => set({ styleNotes: e.target.value })} />
      </Field>
      {withBudget && (
        <Field label="Budget (USD)" hint="The agent stops before spending past this on models, renders and video.">
          <Input type="number" min={0} max={10000} step="1" value={values.budgetUsd ?? 0} onChange={(e) => set({ budgetUsd: Number(e.target.value) })} className="max-w-32" />
        </Field>
      )}
    </div>
  );
}

export function NewProjectButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>({ title: "", buildingType: "", description: "", styleNotes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { project } = await api<{ project: Project }>("/api/projects", { method: "POST", json: values });
      router.push(`/projects/${project.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden /> New project
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="New project">
        <form onSubmit={submit} className="space-y-4">
          <ProjectFields values={values} onChange={setValues} />
          <ErrorNote>{error}</ErrorNote>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy}>Create project</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ProjectSettings({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState<Values>(project);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { title, buildingType, description, styleNotes, budgetUsd } = values;
      await api(`/api/projects/${project.id}`, { method: "PATCH", json: { title, buildingType, description, styleNotes, budgetUsd } });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/projects/${project.id}`, { method: "DELETE" });
      router.push("/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Project settings">
      <form onSubmit={save} className="space-y-4">
        <ProjectFields values={values} onChange={setValues} withBudget />
        <ErrorNote>{error}</ErrorNote>
        <div className="flex items-center justify-between gap-2 border-t border-line pt-4">
          {confirmDelete ? (
            <div className="flex items-center gap-2 text-[13px] text-ink-soft">
              Delete the project and all its files?
              <Button type="button" size="sm" variant="danger" busy={busy} onClick={remove}>Delete</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Keep</Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" className="text-bad hover:text-bad" onClick={() => setConfirmDelete(true)}>Delete project</Button>
          )}
          {!confirmDelete && (
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>Save</Button>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
