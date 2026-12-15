"use client";

import { ArrowUp, Check, ChevronRight, Images, Square, X } from "lucide-react";
import { createContext, memo, use, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Markdown from "react-markdown";
import type { Approval, ChatMessage } from "@renderism/core";
import { api, displayPath, fileUrl, money } from "@/lib/client";
import type { ViewState } from "@/lib/store";
import { Button, cx, ErrorNote, Spinner, Textarea } from "./ui";

type Intro = { text: string; starters: string[] };
const INTROS: Record<string, Intro> = {
  existing: {
    text: "Add the views of your design in Model. The assistant studies them, settles one look for all of them and makes a photoreal render of each view, keeping your geometry and camera.",
    starters: [
      "Make photoreal renders of my views.",
      "Look at my views and tell me which materials and what kind of light you would use.",
      "What can you do in this version, and what is not built yet?",
    ],
  },
  scratch: {
    text: "Describe the building and the agent models it in 3D, shows you previews and renders views of it. Reading floor plans and model files automatically is not built yet.",
    starters: [
      "Build a 6 × 4 m living room with a 2.7 m ceiling and a wide window in the south wall, then show me.",
      "What is in the scene right now?",
      "What can you do in this version, and what is not built yet?",
    ],
  },
  none: {
    text: "Add the views of your design in Model, or simply tell the assistant what you have and what you need.",
    starters: ["What can you do in this version, and what is not built yet?"],
  },
};

/** What the assistant's column shows. Jobs are not part of it: a render's progress must not re-render the chat. */
export type ChatState = Pick<ViewState, "project" | "messages" | "approvals" | "streaming" | "agent" | "cost">;

/**
 * What the running job says, while the agent works ("" otherwise). Given through context, so a new
 * status line re-renders the one line that shows it, not the transcript.
 */
export const RunningJobMessage = createContext("");

/** The view and version on screen in One view, which a message is about unless the chip is removed. */
export type ChatAbout = { view: string; version: number; render: string };

type ChatProps = { state: ChatState; about: ChatAbout | null; onOpenImage: (relPath: string) => void };

export const Chat = memo(function Chat({ state, about, onOpenImage }: ChatProps) {
  const projectId = state.project.id;
  const [draft, setDraft] = useState("");
  /** The render whose chip was removed for the next message; another version brings the chip back. */
  const [removedFor, setRemovedFor] = useState<string | null>(null);
  const chip = about && removedFor !== about.render ? about : null;
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const streaming = Object.entries(state.streaming);
  const running = state.agent.running;
  const outOfBudget = state.cost.remainingUsd <= 0;
  const intro = INTROS[state.project.startMode ?? "none"] ?? INTROS.none!;
  // While a tool runs, its own row shows the spinner; the line below it then says what the
  // running job is doing (or nothing), not the tool's name a second time.
  const toolRunning = state.messages.some((m) => m.kind === "tool" && m.data.status === "running");

  // Follow new content unless the user has scrolled up to read. Watching the content's
  // size also covers images that finish loading after their row was added.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !content.current) return;
    const follow = () => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  async function send(text: string) {
    const value = text.trim();
    if (!value || running || sending) return;
    setError("");
    setSending(true);
    try {
      await api(`/api/projects/${projectId}/chat`, { method: "POST", json: { text: value, ...(chip ? { about: { render: chip.render } } : {}) } });
      setDraft("");
      setRemovedFor(null);
      pinned.current = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(draft);
    }
  };
  const call = (run: () => Promise<unknown>) => run().catch((e) => setError((e as Error).message));

  return (
    <>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 className="text-[15px] font-semibold">Assistant</h2>
        {state.messages.length > 0 && !running && (
          <button onClick={() => call(() => api(`/api/projects/${projectId}/chat?reset=1`, { method: "DELETE" }))} className="text-xs text-ink-faint hover:text-ink">
            New conversation
          </button>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
       <div ref={content} className="space-y-3 px-4 py-4" aria-live="polite">
        {state.messages.length === 0 && !running && (
          <div className="pt-2">
            <p className="text-[13px] text-ink-soft">{intro.text}</p>
            <ul className="mt-4 space-y-2">
              {intro.starters.map((starter) => (
                <li key={starter}>
                  <button onClick={() => void send(starter)} disabled={outOfBudget} className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-left text-[13px] text-ink hover:border-line-strong hover:bg-sunken disabled:opacity-50">
                    {starter}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {state.messages.map((message) => (
          <Row key={message.id} message={message} approvals={state.approvals} projectId={projectId} onOpenImage={onOpenImage} onError={setError} />
        ))}
        {streaming.map(([id, text]) => (
          <div key={id} className="prose-chat text-sm"><Markdown>{text}</Markdown></div>
        ))}

        {running && <AgentStatus fromJob={toolRunning} activity={state.agent.activity} />}
       </div>
      </div>

      <form onSubmit={onSubmit} className="shrink-0 border-t border-line p-3">
        <ErrorNote>{error}</ErrorNote>
        {outOfBudget && !error && <ErrorNote>The project budget is used up. Raise it in the project settings to continue.</ErrorNote>}
        {chip && <AboutChip about={chip} onRemove={() => setRemovedFor(chip.render)} />}
        <div className="mt-2 flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            rows={Math.min(6, Math.max(1, draft.split("\n").length))}
            placeholder={running ? "The agent is working…" : "Ask for renders or changes"}
            aria-label="Message to the agent"
            className="max-h-40 resize-none"
          />
          {running ? (
            <Button type="button" onClick={() => call(() => api(`/api/projects/${projectId}/chat`, { method: "DELETE" }))} aria-label="Stop the agent" className="size-9 shrink-0 px-0">
              <Square className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button type="submit" variant="primary" busy={sending} disabled={!draft.trim() || outOfBudget} aria-label="Send" className="size-9 shrink-0 px-0">
              {!sending && <ArrowUp className="size-4" />}
            </Button>
          )}
        </div>
      </form>
    </>
  );
});

/** What the next message is about: the view and version on screen. */
function AboutChip({ about, onRemove }: { about: ChatAbout; onRemove: () => void }) {
  const name = `${about.view} · version ${about.version}`;
  return (
    <div className="mt-2 flex">
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-trace-line bg-trace-soft py-0.5 pl-2 pr-0.5 text-xs text-ink">
        <Images className="size-4 shrink-0" aria-hidden />
        <span className="truncate" title={name}>{about.view}</span>
        <span className="figures shrink-0">· version {about.version}</span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name} from the next message`}
          title="Send the next message without it"
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-surface hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </span>
    </div>
  );
}

/** The line under the transcript while the agent works: what its running job says, or what it is doing. */
function AgentStatus({ fromJob, activity }: { fromJob: boolean; activity: string | undefined }) {
  const jobMessage = use(RunningJobMessage);
  const status = fromJob ? jobMessage : activity ?? "Working";
  if (!status) return null;
  return (
    <div className="flex items-center gap-2 text-[13px] text-ink-soft">
      <Spinner className="size-3.5" />
      <span className="truncate">{status}</span>
    </div>
  );
}

function Row({ message, approvals, projectId, onOpenImage, onError }: { message: ChatMessage; approvals: Approval[]; projectId: string; onOpenImage: (relPath: string) => void; onError: (text: string) => void }) {
  const { data } = message;
  if (message.role === "user") {
    return <div className="ml-8 whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-sm">{data.text}</div>;
  }
  if (message.kind === "text") {
    return <div className="prose-chat text-sm"><Markdown>{data.text}</Markdown></div>;
  }
  if (message.kind === "tool") return <ToolRow data={data} projectId={projectId} onOpenImage={onOpenImage} />;
  if (message.kind === "approval") {
    const approval = approvals.find((a) => a.id === data.approvalId);
    return <ApprovalCard title={data.title} detail={data.detail} approval={approval} onError={onError} />;
  }
  if (message.kind === "error") {
    return <p className="rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">{data.text}</p>;
  }
  // kind "result": the quiet line that closes a turn
  return (
    <p className="border-b border-line pb-3 text-xs text-ink-faint">
      {data.note ? `${data.note} ` : ""}
      {typeof data.costUsd === "number" && data.costUsd > 0 && <span className="figures">This turn cost {money(data.costUsd)}</span>}
    </p>
  );
}

function ToolRow({ data, projectId, onOpenImage }: { data: Record<string, any>; projectId: string; onOpenImage: (relPath: string) => void }) {
  const [open, setOpen] = useState(false);
  const images: string[] = data.images ?? [];
  const failed = data.status === "error";
  const hasDetail = Boolean(data.code || (data.output && (failed || !["blender_preview", "look_at"].includes(data.name))));
  return (
    <div className="rise text-[13px]">
      <button
        onClick={() => hasDetail && setOpen(!open)}
        aria-expanded={hasDetail ? open : undefined}
        className={cx("flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left", hasDetail && "hover:bg-sunken")}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          {data.status === "running" ? <Spinner className="size-3.5" /> : failed ? <X className="size-3.5 text-bad" aria-label="Failed" /> : data.status === "stopped" ? <Square className="size-3 text-ink-faint" aria-label="Stopped" /> : <Check className="size-3.5 text-accent" aria-label="Done" />}
        </span>
        <span className={cx("min-w-0 flex-1 truncate", failed ? "text-bad" : "text-ink-soft")}>{data.summary}</span>
        {hasDetail && <ChevronRight className={cx("size-3.5 shrink-0 text-ink-faint transition-transform", open && "rotate-90")} aria-hidden />}
      </button>
      {/* A failure says why in plain words; the technical output stays under the row's detail. Older rows have no sentence. */}
      {failed && typeof data.reason === "string" && data.reason
        ? <p className="ml-8 mt-0.5 text-xs text-bad">{data.reason}</p>
        : failed && !open && data.output && <p className="ml-8 mt-0.5 line-clamp-2 text-xs text-bad">{data.output}</p>}
      {open && (
        <div className="ml-8 mt-1 space-y-1.5">
          {data.code && <pre className="max-h-64 overflow-auto rounded-lg bg-sunken p-2.5 font-mono text-[11.5px] leading-relaxed">{data.code}</pre>}
          {data.output && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-2.5 font-mono text-[11.5px] leading-relaxed text-ink-soft">{data.output}</pre>}
        </div>
      )}
      {/* The button gets its width up front: sized by its content, it would be 0 px wide until the image arrived and then jump. */}
      {images.map((relPath) => (
        <button key={relPath} onClick={() => onOpenImage(relPath)} className="ml-8 mt-1.5 block w-[min(360px,calc(100%-2rem))] overflow-hidden rounded-xl border border-line">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={fileUrl(projectId, displayPath(relPath))} alt={data.summary} className="block aspect-[16/9] w-full bg-sunken object-cover" />
        </button>
      ))}
    </div>
  );
}

const APPROVAL_STATUS: Record<string, string> = {
  approved: "You approved this.", rejected: "You rejected this.",
  canceled: "Closed: the agent was stopped before you answered.", expired: "Closed: the app was restarted before you answered.",
};

function ApprovalCard({ title, detail, approval, onError }: { title: string; detail: string; approval: Approval | undefined; onError: (text: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const status = approval?.status ?? "pending";

  async function answer(decision: "approved" | "rejected") {
    if (!approval) return;
    setBusy(decision);
    try {
      await api(`/api/approvals/${approval.id}`, { method: "POST", json: { decision, note } });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={cx("rise rounded-xl border p-3.5", status === "pending" ? "border-accent bg-accent-soft/60" : "border-line bg-paper")}>
      <p className="text-xs font-semibold text-ink-soft">Approval</p>
      <p className="mt-1 text-sm font-medium">{title}</p>
      {detail && <p className="mt-1 whitespace-pre-wrap text-[13px] text-ink-soft">{detail}</p>}
      {status === "pending" ? (
        <div className="mt-3 space-y-2">
          <Textarea rows={1} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note for the agent" aria-label="Note for the agent" className="resize-none bg-surface" />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" busy={busy === "approved"} disabled={busy !== null} onClick={() => answer("approved")}>Approve</Button>
            <Button size="sm" busy={busy === "rejected"} disabled={busy !== null} onClick={() => answer("rejected")}>Reject</Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-ink-soft">
          {APPROVAL_STATUS[status] ?? status}
          {approval?.note && status !== "canceled" && status !== "expired" ? ` Note: ${approval.note}` : ""}
        </p>
      )}
    </div>
  );
}
