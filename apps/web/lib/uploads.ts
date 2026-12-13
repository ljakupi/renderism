// Files being added to a project, each reporting on its own tile. Kept outside React state so that
// upload progress, which arrives many times a second, re-renders only the tiles that show it.
import type { InputFile } from "@renderism/core";
import { planFiles, planReferences, type FileSection } from "./model-files";

/** A file being added, or one that could not be added and waits to be dismissed. */
export type PendingFile = {
  key: string;
  name: string;
  /** Where its tile is shown: among the views, with the model file, or among the reference photos. */
  becomes: FileSection;
  /** How much of the file has been sent, 0 to 100. */
  percent: number;
  /** Why it could not be added, in one sentence; null while it is on its way. */
  error: string | null;
};

export type Uploads = {
  /**
   * Plan the files, show a tile for each at once, and send the good ones one after another. Files
   * added in Model become views or the model file; files added as references become reference photos.
   */
  add: (files: File[], as?: "reference") => void;
  dismiss: (key: string) => void;
  subscribe: (listener: () => void) => () => void;
  snapshot: () => readonly PendingFile[];
};

const INTERRUPTED = "The upload was interrupted. Check that the app is still running, then add the file again.";
const START_FAILED = "The project could not be set to start from your design. Reload the page, and add the files again if any are missing.";
const SERVER_FAILED = "The file could not be added. Add it again; if that fails too, restart the app.";

/** The kind each section's files are stored as; a model file's kind follows its type. */
const KIND: Record<FileSection, string | undefined> = { view: "snapshot", "model-file": undefined, reference: "reference" };

const isInputFile = (value: unknown): value is InputFile => {
  if (typeof value !== "object" || value === null) return false;
  const input = value as Record<string, unknown>;
  return typeof input.id === "string" && typeof input.relPath === "string" && typeof input.filename === "string" && typeof input.kind === "string";
};

/** What the server said went wrong, when it said it in words; its own faults are not shown as they are. */
function failureOf(status: number, body: unknown): string {
  const said = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : "";
  return status >= 400 && status < 500 && said ? (/[.!]$/.test(said) ? said : `${said}.`) : SERVER_FAILED;
}

/** Send one file to the project, reporting how much of it has been sent. */
function sendFile(projectId: string, file: File, kind: string | undefined, onProgress: (sent: number) => void): Promise<InputFile> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/projects/${projectId}/inputs`);
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      const body: unknown = request.response;
      const saved = typeof body === "object" && body !== null && "inputs" in body && Array.isArray(body.inputs) ? body.inputs[0] : undefined;
      if (request.status === 201 && isInputFile(saved)) resolve(saved);
      else reject(new Error(failureOf(request.status, body)));
    };
    request.onerror = () => reject(new Error(INTERRUPTED));
    request.onabort = () => reject(new Error(INTERRUPTED));
    const form = new FormData();
    form.append("file", file);
    if (kind) form.append("kind", kind);
    request.send(form);
  });
}

let counter = 0;

type Handlers = {
  /** Receives each saved file as soon as the server answers, so its tile becomes the view without waiting for the event stream. */
  onAdded: (input: InputFile) => void;
  /** Runs before the first view or model file is sent, and again before the next one until it succeeds. */
  beforeFirst: () => Promise<void>;
  /** Hears what went wrong in `beforeFirst`, in one sentence. The files are sent all the same. */
  onError: (message: string) => void;
};

/** The uploads of one project. */
export function createUploads(projectId: string, handlers: Handlers): Uploads {
  let pending: readonly PendingFile[] = [];
  const listeners = new Set<() => void>();
  let queue: Promise<void> = Promise.resolve();
  let started = false;

  const set = (next: readonly PendingFile[]) => {
    pending = next;
    for (const listener of listeners) listener();
  };
  const update = (key: string, change: Partial<PendingFile>) => set(pending.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)));

  async function upload(key: string, file: File, becomes: PendingFile["becomes"]) {
    try {
      // A reference photo says nothing about how the project starts.
      if (!started && becomes !== "reference") {
        try {
          await handlers.beforeFirst();
          started = true;
        } catch {
          handlers.onError(START_FAILED);
        }
      }
      const saved = await sendFile(projectId, file, KIND[becomes], (sent) => {
        const percent = Math.round(sent * 100);
        if (pending.find((entry) => entry.key === key)?.percent !== percent) update(key, { percent });
      });
      handlers.onAdded(saved);
      set(pending.filter((entry) => entry.key !== key));
    } catch (error) {
      update(key, { error: error instanceof Error ? error.message : SERVER_FAILED });
    }
  }

  return {
    add(files, as) {
      const plan = (as === "reference" ? planReferences(files) : planFiles(files)).map((entry) => ({ ...entry, key: `upload-${++counter}` }));
      set([
        ...pending,
        ...plan.map((entry): PendingFile => ({
          key: entry.key,
          name: entry.file.name,
          becomes: entry.becomes === "refused" ? entry.section : entry.becomes,
          percent: 0,
          error: entry.becomes === "refused" ? entry.reason : null,
        })),
      ]);
      for (const entry of plan) {
        if (entry.becomes !== "refused") {
          const { key, file, becomes } = entry;
          queue = queue.then(() => upload(key, file, becomes));
        }
      }
    },
    dismiss: (key) => set(pending.filter((entry) => entry.key !== key)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => pending,
  };
}
