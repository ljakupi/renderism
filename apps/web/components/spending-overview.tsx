"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { RequestSpending, SpendingOverview, Spent } from "@renderism/core";
import { api, count, money } from "@/lib/client";
import { useLive } from "@/lib/live";
import { BudgetBar, Button, cx, ErrorNote, Modal, Spinner } from "./ui";

/** What a project has spent and on what, in a dialog opened from the amount in the top bar. */
export function SpendingDialog({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Spending" wide>
      <Spending projectId={projectId} />
    </Modal>
  );
}

/** Reads the overview when it is shown, and again whenever the project's spending or budget changes. */
function Spending({ projectId }: { projectId: string }) {
  const cost = useLive((state) => state.cost);
  const [overview, setOverview] = useState<SpendingOverview | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const reading = new AbortController();
    api<SpendingOverview>(`/api/projects/${projectId}/spending`, { signal: reading.signal }).then(
      (read) => {
        setOverview(read);
        setError("");
      },
      (e: unknown) => {
        if (!reading.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => reading.abort();
  }, [projectId, cost, attempt]);

  if (error) {
    return (
      <div className="min-h-64 space-y-3">
        <ErrorNote>The spending could not be read: {error}</ErrorNote>
        <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
      </div>
    );
  }
  if (!overview) return <div className="flex min-h-64 items-center justify-center"><Spinner /></div>;
  return (
    <div className="min-h-64 space-y-8">
      <Summary overview={overview} />
      {overview.spentUsd === 0 && overview.requests.length === 0 ? (
        <p className="text-[13px] text-ink-soft">Nothing has been spent yet. What you ask of the assistant, and each image made for it, will be listed here.</p>
      ) : (
        <>
          <Requests overview={overview} />
          <Views overview={overview} />
        </>
      )}
    </div>
  );
}

function Summary({ overview }: { overview: SpendingOverview }) {
  const { spentUsd, budgetUsd, remainingUsd, assistantUsd, imagesUsd, estimatedUsd, fourK } = overview;
  const running = useLive((state) => state.agent.running);
  return (
    <section aria-label="Total">
      <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
        <div>
          <p className="flex items-baseline justify-between gap-4 text-[13px] text-ink-soft">
            <span>
              <span className="figures text-xl font-semibold text-ink">{money(spentUsd)}</span> spent{running && " so far"}
            </span>
            <span className="figures">{remainingUsd > 0 ? `${money(remainingUsd)} left of ${money(budgetUsd)}` : `Nothing left of ${money(budgetUsd)}`}</span>
          </p>
          <BudgetBar spentUsd={spentUsd} budgetUsd={budgetUsd} className="mt-2" />
          {running && <p className="mt-2 text-[13px] text-ink">The assistant is working. Its cost so far is counted and still rising.</p>}
        </div>
        <dl className="grid grid-cols-3 divide-x divide-line">
          <Part name="Assistant" usd={assistantUsd} />
          <Part name="Images" usd={imagesUsd} />
          <Part name="Of these, 4K" usd={fourK.usd} note={count(fourK.count, "version", "versions")} />
        </dl>
      </div>
      <p className="mt-4 max-w-[70ch] text-xs text-ink-soft">
        {estimatedUsd > 0
          ? <><span className="figures">{money(estimatedUsd)}</span> of the total is only an estimate, for images whose use was not reported. The rest is worked out from what was used, at list prices.</>
          : "Worked out from what was used, at list prices."}{" "}
        This is not an invoice: what you are billed can differ, for example by tax.
      </p>
    </section>
  );
}

function Part({ name, usd, note }: { name: string; usd: number; note?: string }) {
  return (
    <div className="px-4 first:pl-0">
      <dt className="text-[13px] text-ink-soft">{name}</dt>
      <dd className="figures text-[15px] font-semibold text-ink">
        {money(usd)}
        {note && <span className="block text-xs font-normal text-ink-faint">{note}</span>}
      </dd>
    </div>
  );
}

/** How many requests are listed at first, and how many more each time the user asks for earlier ones. */
const REQUESTS_AT_A_TIME = 10;

function Requests({ overview }: { overview: SpendingOverview }) {
  const { requests, other, spentUsd, assistantUsd, imagesUsd } = overview;
  const [shown, setShown] = useState(REQUESTS_AT_A_TIME);
  const earlier = requests.length - shown;
  const hasOther = other.images > 0 || other.totalUsd > 0;
  const images = requests.reduce((sum, request) => sum + request.images, other.images);
  return (
    <section aria-labelledby="spending-by-request">
      <TableHeading id="spending-by-request">By request</TableHeading>
      <Table labelledBy="spending-by-request" columns={["What you asked", "When", "Assistant", "Images", "Image cost", "Total"]} text={2}>
        {requests.slice(0, shown).map((request) => (
          <tr key={request.turnId} className="border-t border-line">
            <Name title={request.text} note={requestNote(request)}>{request.text || "A request"}</Name>
            <td className="figures px-3 py-2 whitespace-nowrap text-ink-soft">{when(request.at)}</td>
            <Figures spent={request} />
          </tr>
        ))}
        {earlier > 0 && (
          <tr className="border-t border-line">
            <td colSpan={6} className="py-2">
              <button type="button" onClick={() => setShown(shown + REQUESTS_AT_A_TIME)} className="rounded-lg text-[13px] font-medium text-accent hover:text-accent-deep">
                Show earlier requests <span className="figures">({earlier})</span>
              </button>
            </td>
          </tr>
        )}
        {hasOther && (
          <tr className="border-t border-line">
            <Name colSpan={2} note={`4K versions, and what was spent before requests were recorded${other.estimatedUsd > 0 ? ". Partly an estimate" : ""}`}>Not part of a request</Name>
            <Figures spent={other} />
          </tr>
        )}
        <tr className="border-t border-line-strong font-semibold">
          <th scope="row" colSpan={2} className="py-2 pr-3 text-left">Total</th>
          <Figures spent={{ assistantUsd, images, imagesUsd, totalUsd: spentUsd }} />
        </tr>
      </Table>
    </section>
  );
}

function requestNote(request: RequestSpending): string | undefined {
  if (request.running) return "Running: the cost so far";
  return request.estimatedUsd > 0 ? "Partly an estimate" : undefined;
}

function Figures({ spent }: { spent: Omit<Spent, "estimatedUsd"> }) {
  return (
    <>
      <Figure>{money(spent.assistantUsd)}</Figure>
      <Figure>{spent.images}</Figure>
      <Figure>{money(spent.imagesUsd)}</Figure>
      <Figure strong>{money(spent.totalUsd)}</Figure>
    </>
  );
}

function Views({ overview }: { overview: SpendingOverview }) {
  const { views, withoutViewUsd, spentUsd } = overview;
  if (views.length === 0) return null;
  return (
    <section aria-labelledby="spending-by-view">
      <TableHeading id="spending-by-view">By view</TableHeading>
      <Table labelledBy="spending-by-view" columns={["View", "Images", "Total"]} text={1}>
        {views.map((view) => (
          <tr key={view.view} className="border-t border-line">
            <Name title={view.name}>{view.name}</Name>
            <Figure>{view.images}</Figure>
            <Figure strong>{money(view.totalUsd)}</Figure>
          </tr>
        ))}
        {withoutViewUsd > 0 && (
          <tr className="border-t border-line">
            <Name colSpan={2} note="The assistant's work on the whole project, and images made before their view was recorded">Not tied to one view</Name>
            <Figure strong>{money(withoutViewUsd)}</Figure>
          </tr>
        )}
        <tr className="border-t border-line-strong font-semibold">
          <th scope="row" colSpan={2} className="py-2 pr-3 text-left">Total</th>
          <Figure>{money(spentUsd)}</Figure>
        </tr>
      </Table>
    </section>
  );
}

const TableHeading = ({ id, children }: { id: string; children: ReactNode }) => <h3 id={id} className="mb-2 text-[15px] font-semibold">{children}</h3>;

/** A table whose first `text` columns hold words and the others figures, set to the right. */
function Table({ labelledBy, columns, text, children }: { labelledBy: string; columns: string[]; text: number; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table aria-labelledby={labelledBy} className="w-full text-[13px]">
        <thead>
          <tr className="text-xs text-ink-faint">
            {columns.map((column, index) => (
              <th key={column} scope="col" className={cx("px-3 pb-1.5 font-normal first:pl-0 last:pr-0 whitespace-nowrap", index < text ? "text-left" : "text-right")}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** The cell that says what a row is about, on one line; a long text is cut off with its whole in the tooltip. */
function Name({ title, note, colSpan, children }: { title?: string; note?: string; colSpan?: number; children: ReactNode }) {
  return (
    <th scope="row" colSpan={colSpan} className="w-full max-w-0 min-w-48 py-2 pr-3 text-left font-normal">
      <span className="block truncate text-ink" title={title}>{children}</span>
      {note && <span className="block text-xs text-ink-soft">{note}</span>}
    </th>
  );
}

const Figure = ({ strong, children }: { strong?: boolean; children: ReactNode }) => (
  <td className={cx("figures px-3 py-2 text-right whitespace-nowrap last:pr-0", strong ? "font-semibold text-ink" : "text-ink-soft")}>{children}</td>
);

const when = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
