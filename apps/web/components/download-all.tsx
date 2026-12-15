"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { api, count, saveFile } from "@/lib/client";
import { fourKPrice } from "@/lib/deliver";
import { Button, cx, ErrorNote, Modal, Spinner } from "./ui";

type Props = {
  projectId: string;
  /** The ids of the views ticked for the zip, in the rows' order. */
  views: string[];
  /** Whether every row that can be ticked is: then the zip is asked for without a list. */
  all: boolean;
  /** How many of the ticked views show no 4K file on the page: the footer's estimate. The question asks the server. */
  new4k: number;
};

/** What the server will make and charge for the 4K zip (GET .../download/plan). */
type Plan = { files: number; new4k: number; priceUsd: number };

const usd = (amount: number) => `$${amount.toFixed(2)}`;
const n = (value: number) => <span className="figures">{value}</span>;

/**
 * Deliver's footer: one zip of the ticked views, at working size or in 4K. Both zips are saved by
 * the browser straight from the server, as a link is, after the server has said it will give them:
 * a refused zip is said here, never saved as a file. The 4K one first asks the server what it
 * would make and charge, states that, and makes the missing 4K versions only after a yes.
 */
export function DownloadAllBar({ projectId, views, all, new4k }: Props) {
  /** The plan the open question states; null while no question is open. */
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<"asking" | "making" | null>(null);
  const [failure, setFailure] = useState("");
  const none = views.length === 0;
  const ticked = all ? "" : `views=${views.map(encodeURIComponent).join(",")}`;
  const download = (...query: string[]) => {
    const search = query.filter(Boolean).join("&");
    return `/api/projects/${projectId}/download${search ? `?${search}` : ""}`;
  };

  /** Save the zip of `size` once the server says it will give it; otherwise say why on the page. */
  async function saveZip(size: "" | "size=4k") {
    try {
      await api<unknown>(download(size, ticked, "check"));
      saveFile(download(size, ticked));
    } catch (error) {
      setFailure(`The zip was not downloaded. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function ask() {
    setBusy("asking");
    setFailure("");
    try {
      const planned = await api<Plan>(`/api/projects/${projectId}/download/plan${ticked ? `?${ticked}` : ""}`);
      // Nothing to make, nothing to pay: no question.
      if (planned.new4k === 0) await saveZip("size=4k");
      else setPlan(planned);
    } catch (error) {
      setFailure(`The 4K download could not be prepared. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  }

  async function make(confirmed: Plan) {
    setPlan(null);
    setBusy("making");
    setFailure("");
    try {
      await api(`/api/projects/${projectId}/download`, { method: "POST", json: { size: "4k", confirmedNew4k: confirmed.new4k, ...(all ? {} : { views }) } });
      await saveZip("size=4k");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }

  // Full width and free to wrap on a narrow canvas; side by side, on one line each, where there is room.
  const control = "inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium @lg:w-auto @lg:whitespace-nowrap";
  const estimate = fourKPrice(new4k);
  return (
    <div className="@container sticky bottom-0 mt-6 bg-paper pt-2 pb-1">
      {failure && <div className="mb-2"><ErrorNote>{failure}</ErrorNote></div>}
      <div role="group" aria-label="Download the chosen renders" className="flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-2.5 text-[13px] @lg:flex-row @lg:items-center @lg:pl-4.5">
        <span className="min-w-0 flex-1 px-1 text-ink-soft @lg:px-0">
          {none ? "No render chosen" : <>{n(views.length)} {views.length === 1 ? "render" : "renders"}</>}
          {busy === "making" ? (
            " · making the 4K versions, about half a minute each"
          ) : (
            !none && <> · {new4k === 0 ? "every one has its 4K file" : <>{n(new4k)} new 4K {new4k === 1 ? "version" : "versions"}</>}</>
          )}
        </span>
        {none ? (
          <button type="button" disabled className={cx(control, "border border-line-strong bg-surface text-ink opacity-50")}>
            <Download className="size-4 shrink-0" aria-hidden />
            Download working size
          </button>
        ) : (
          <a
            href={download(ticked)}
            download
            onClick={(event) => {
              event.preventDefault();
              setFailure("");
              void saveZip("");
            }}
            title="One zip of the chosen renders at working size, with a text file of the notes on each"
            className={cx(control, "border border-line-strong bg-surface text-ink hover:bg-sunken")}
          >
            <Download className="size-4 shrink-0" aria-hidden />
            Download working size
          </a>
        )}
        <button
          type="button"
          disabled={none || busy !== null}
          onClick={() => void ask()}
          title={new4k === 0 ? "One zip of the chosen renders in 4K" : "Says how many 4K versions it makes and what they cost, and makes them only after you confirm"}
          className={cx(control, "bg-accent text-white hover:bg-accent-deep disabled:pointer-events-none disabled:opacity-50")}
        >
          {busy ? <Spinner className="size-4 shrink-0 text-white" /> : <Download className="size-4 shrink-0" aria-hidden />}
          <span>Download 4K{new4k > 0 && <> · about <span className="figures">{estimate}</span></>}</span>
        </button>
      </div>
      <p aria-live="polite" className="sr-only">{busy === "making" ? "Making the 4K versions, then downloading the zip." : ""}</p>
      <Modal open={plan !== null} onClose={() => setPlan(null)} title="Download in 4K">
        {plan && (
          <>
            <p className="text-[14px] leading-relaxed text-ink">
              Making the {n(plan.new4k)} 4K {plan.new4k === 1 ? "file" : "files"} not made yet costs about <span className="figures">{usd(plan.priceUsd)}</span> in all, charged once.
            </p>
            <p className="mt-2 text-[13px] text-ink-soft">
              About half a minute each. The 4K files already made are free. Then one zip of all {n(plan.files)} chosen renders is downloaded.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button data-autofocus onClick={() => setPlan(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => void make(plan)}>
                Make and download · <span className="figures">{usd(plan.priceUsd)}</span>
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
