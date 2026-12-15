"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { estimateFrom } from "@renderism/core/estimates";
import { api } from "@/lib/client";
import { useLive } from "@/lib/live";
import type { ReviewState } from "@/lib/render-states";
import { estimateRange } from "@/lib/spending";
import { PRICE_4K } from "./renders";
import { Badge, Button, ErrorNote, Modal, Textarea } from "./ui";

/** A click on "Approve" not yet in the project's state: the render it approved and the state it was clicked in. */
type Claim = { render: string; from: ReviewState["key"] };

/**
 * Approving the view's chosen render. Counts as approved from the click until the project's state
 * says otherwise, so a "Download 4K" right after it does not ask; undone when the server refuses.
 */
export function useApproval(listId: string | null, state: ReviewState, chosen: string | null) {
  const [claim, setClaim] = useState<Claim | null>(null);
  const [error, setError] = useState("");
  const claimed = claim !== null && claim.render === chosen && claim.from === state.key;
  const approved = state.key === "approved" || claimed;
  const approve = useCallback(async () => {
    if (!listId || !chosen) return;
    setError("");
    setClaim({ render: chosen, from: state.key });
    try {
      await api(`/api/views/${listId}`, { method: "PATCH", json: { review: "approved", render: chosen } });
    } catch (e) {
      setClaim(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [listId, chosen, state.key]);
  return { approved, busy: claimed, error, approve };
}
export type Approval = ReturnType<typeof useApproval>;

type Props = {
  projectId: string;
  /** The view's id in the shot list; null while its place has not arrived. */
  listId: string | null;
  state: ReviewState;
  approval: Approval;
};

/**
 * "Needs changes" and "Approve" in the heading of One view: the user's decision on the view's
 * chosen render. A note on what needs changing goes to the assistant, which renders this view again.
 */
export function ReviewActions({ projectId, listId, state, approval }: Props) {
  const [writing, setWriting] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const settled = approval.approved && !approval.busy;
  // "Approve" gives way to the "Approved" mark: the focus moves to "Needs changes" rather than being lost.
  const approving = useRef(false);
  useEffect(() => {
    if (settled && approving.current) opener.current?.focus();
    approving.current = false;
  }, [settled]);
  if (!listId || (state.key !== "to-review" && state.key !== "approved" && state.key !== "needs-changes")) return null;

  const close = () => {
    setWriting(false);
    opener.current?.focus();
  };

  return (
    <div className="relative flex items-center gap-2">
      {state.key === "needs-changes" ? (
        <Badge tone="warn">Needs changes</Badge>
      ) : (
        <button
          ref={opener}
          type="button"
          aria-expanded={writing}
          onClick={() => setWriting((open) => !open)}
          className="inline-flex h-7 shrink-0 items-center rounded-lg border border-line-strong bg-surface px-2.5 text-[13px] font-medium text-ink hover:bg-sunken"
        >
          Needs changes
        </button>
      )}
      {settled ? (
        <Badge tone="good">
          <Check className="mr-1 size-3.5" aria-hidden />
          Approved
        </Badge>
      ) : (
        <Button variant="primary" size="sm" busy={approval.busy} onClick={() => {
            approving.current = true;
            void approval.approve();
          }}>
          {!approval.busy && <Check className="size-4" aria-hidden />}
          Approve
        </Button>
      )}
      {writing && <ChangeNote projectId={projectId} listId={listId} onSent={close} onCancel={close} />}
      {approval.error && (
        <div className="absolute top-full right-0 z-20 mt-2 w-72">
          <ErrorNote>{approval.error}</ErrorNote>
        </div>
      )}
    </div>
  );
}

type NoteProps = { projectId: string; listId: string; onSent: () => void; onCancel: () => void };

/** The note on what needs changing, floating under the buttons; Enter sends it to the assistant, Escape puts it away. */
function ChangeNote({ projectId, listId, onSent, onCancel }: NoteProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const hintId = useId();
  const estimate = estimateFrom(useLive((state) => state.requestHistory), 1);

  async function send() {
    if (!text.trim() || sending) return;
    setError("");
    setSending(true);
    try {
      await api(`/api/projects/${projectId}/chat`, { method: "POST", json: { text, needsChanges: { view: listId } } });
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="absolute top-full right-0 z-20 mt-2 w-80 rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float">
      <label className="block">
        <span className="block text-[13px] font-semibold text-ink">What needs changing?</span>
        <Textarea
          autoFocus
          rows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          aria-describedby={hintId}
          placeholder="The neighbouring wall should be plain grey."
          className="mt-1.5 resize-none"
        />
      </label>
      <p id={hintId} className="mt-1.5 text-xs leading-snug text-ink-soft">
        The assistant renders this view again. Estimate, its work and the image together: <span className="figures">{estimateRange(estimate)}</span>.
      </p>
      {error && <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>}
      <div className="mt-2.5 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" busy={sending} disabled={!text.trim()} onClick={() => void send()}>Send to the assistant</Button>
      </div>
    </div>
  );
}

type QuestionProps = {
  open: boolean;
  /** The view's name in the shot list. */
  name: string;
  /** Whether the 4K file exists already, so downloading it is free. */
  made: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

/** The question "Download 4K" asks first on a view that is not approved. */
export function FourKQuestion({ open, name, made, onConfirm, onClose }: QuestionProps) {
  return (
    <Modal open={open} onClose={onClose} title="This view is not approved yet">
      <p className="text-[14px] leading-relaxed text-ink">
        &ldquo;{name}&rdquo; is not approved. A 4K file is usually made once a view is approved, so that it is made of the render you keep.
      </p>
      <p className="mt-2 text-[13px] text-ink-soft">
        {made ? "Its 4K file is already made: downloading it is free." : <>Making it takes about half a minute and costs about <span className="figures">{PRICE_4K}</span>, charged once.</>}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Button data-autofocus onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {made ? "Download 4K" : <>Download 4K · <span className="figures">{PRICE_4K}</span></>}
        </Button>
      </div>
    </Modal>
  );
}
