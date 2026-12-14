"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { count, saveFile } from "@/lib/client";
import { PRICE_4K_USD } from "./renders";
import { Button, cx, ErrorNote, Modal } from "./ui";

type Props = {
  projectId: string;
  /** The ids of the views ticked for the zip, in the rows' order. */
  views: string[];
  /** Whether every row that can be ticked is: then the zip is asked for without a list. */
  all: boolean;
  /** How many of the ticked views have no 4K file yet. */
  new4k: number;
};

const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** The file name the server gave a download, from its Content-Disposition. */
function savedName(response: Response, fallback: string): string {
  const header = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (!encoded) return fallback;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return fallback;
  }
}

/**
 * Deliver's footer: one zip of the ticked views, at working size or in 4K. The 4K one states how
 * many new 4K versions it makes and their total price, and makes them only after a yes.
 */
export function DownloadAllBar({ projectId, views, all, new4k }: Props) {
  const [asking, setAsking] = useState(false);
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState("");
  const none = views.length === 0;
  const price = usd(new4k * PRICE_4K_USD);
  const query = all ? "" : `?views=${views.map(encodeURIComponent).join(",")}`;

  /** The 4K zip comes from a POST (it may charge), so it is fetched and then saved from memory. */
  async function download4k(confirmedNew4k: number) {
    setMaking(true);
    setFailure("");
    try {
      const response = await fetch(`/api/projects/${projectId}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size: "4k", confirmedNew4k, ...(all ? {} : { views }) }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => ({}));
        const said = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : "";
        throw new Error(said || `The server answered ${response.status}.`);
      }
      const url = URL.createObjectURL(await response.blob());
      saveFile(url, savedName(response, "renders-4k.zip"));
      // The browser has started saving by now; the copy in memory can go a little later.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setFailure(`The 4K files could not be downloaded. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setMaking(false);
    }
  }

  const button = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap";
  return (
    <div className="sticky bottom-0 mt-6 pb-1">
      {failure && <div className="mb-2"><ErrorNote>{failure}</ErrorNote></div>}
      <div role="group" aria-label="Download the chosen renders" className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-line bg-surface py-2.5 pr-2.5 pl-4.5 text-[13px] shadow-float">
        <span className="figures min-w-0 flex-1 text-ink-soft">
          {none ? "No render chosen" : count(views.length, "render", "renders")}
          {!none && <> · {new4k === 0 ? "every one has its 4K file" : count(new4k, "new 4K version", "new 4K versions")}</>}
        </span>
        {none ? (
          <Button disabled><Download className="size-4" aria-hidden />Download working size</Button>
        ) : (
          <a
            href={`/api/projects/${projectId}/download${query}`}
            download
            title="One zip of the chosen renders at working size, with a text file of the notes on each"
            className={cx(button, "border border-line-strong bg-surface text-ink hover:bg-sunken")}
          >
            <Download className="size-4" aria-hidden />
            Download working size
          </a>
        )}
        <Button
          variant="primary"
          disabled={none}
          busy={making}
          onClick={() => (new4k === 0 ? void download4k(0) : setAsking(true))}
          title={new4k === 0 ? "One zip of the chosen renders in 4K; every 4K file is already made, so it is free" : `Makes ${count(new4k, "new 4K version", "new 4K versions")} (about ${price}) after you confirm, then downloads one zip`}
        >
          {making ? "Making 4K versions" : (
            <>
              <Download className="size-4" aria-hidden />
              Download 4K{new4k > 0 && <> · about <span className="figures">{price}</span></>}
            </>
          )}
        </Button>
      </div>
      <p aria-live="polite" className="sr-only">{making ? `Making ${count(new4k, "4K version", "4K versions")}, then downloading the zip.` : ""}</p>
      <Modal open={asking} onClose={() => setAsking(false)} title="Download in 4K">
        <p className="text-[14px] leading-relaxed text-ink">
          Making the <span className="figures">{new4k}</span> 4K {new4k === 1 ? "file" : "files"} not made yet costs about <span className="figures">{price}</span> in all, charged once.
        </p>
        <p className="mt-2 text-[13px] text-ink-soft">
          About half a minute each. The 4K files already made are free. Then one zip of all <span className="figures">{views.length}</span> chosen renders is downloaded.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button data-autofocus onClick={() => setAsking(false)}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              setAsking(false);
              void download4k(new4k);
            }}
          >
            Make and download · <span className="figures">{price}</span>
          </Button>
        </div>
      </Modal>
    </div>
  );
}
