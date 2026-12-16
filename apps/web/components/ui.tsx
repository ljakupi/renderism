"use client";

import { Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");
export { cx };

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md"; busy?: boolean };

export function Button({ variant = "secondary", size = "md", busy, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none",
        size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-9 px-3.5 text-sm",
        variant === "primary" && "bg-accent text-white hover:bg-accent-deep",
        variant === "secondary" && "bg-surface text-ink border border-line-strong hover:bg-sunken",
        variant === "ghost" && "text-ink-soft hover:bg-sunken hover:text-ink",
        variant === "danger" && "bg-surface text-bad border border-line-strong hover:bg-bad-soft",
        className,
      )}
    >
      {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

const field = "w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

export const Input = ({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) => <input {...props} className={cx(field, "h-9", className)} />;
export const Textarea = ({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) => <textarea {...props} className={cx(field, "py-2 leading-relaxed", className)} />;

export const Select = ({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...props} className={cx(field, "h-9 px-2", className)} />;
/** A value between two ends, in the browser's own slider with the blueprint colour. */
export const Range = ({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) => <input {...props} type="range" className={cx("block h-5 w-full cursor-pointer accent-accent", className)} />;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
    </label>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "good" | "warn" | "bad"; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-xs font-medium",
        tone === "neutral" && "bg-sunken text-ink-soft",
        tone === "accent" && "bg-accent-soft text-accent",
        tone === "good" && "bg-good-soft text-good",
        tone === "warn" && "bg-warn-soft text-warn",
        tone === "bad" && "bg-bad-soft text-bad",
      )}
    >
      {children}
    </span>
  );
}

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cx("animate-spin text-ink-faint", className ?? "size-4")} aria-label="Working" />;

/** Modal built on the native dialog element: focus trap, Escape and backdrop come for free. */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  /** Where the last press started: a click that ends on the backdrop after a press inside (selecting text) does not close. */
  const pressed = useRef<EventTarget | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // The browser focuses the first control (the close button); prefer the marked field.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onPointerDown={(event) => (pressed.current = event.target)}
      onClick={(event) => event.target === ref.current && pressed.current === ref.current && onClose()}
      className={cx("m-auto w-[calc(100vw-2rem)] rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/30", wide ? "max-w-5xl" : "max-w-lg")}
    >
      {open && (
        <div>
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="min-w-0 truncate text-[15px] font-semibold" title={title}>{title}</h2>
            <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-ink-faint hover:bg-sunken hover:text-ink">
              <X className="size-4" />
            </button>
          </div>
          <div className="p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}

/** How much of the budget is spent, as a thin bar: `warn` when it gets close, `bad` when little is left. The figures beside it say the same in words. */
export function BudgetBar({ spentUsd, budgetUsd, className }: { spentUsd: number; budgetUsd: number; className?: string }) {
  const share = budgetUsd > 0 ? Math.min(1, spentUsd / budgetUsd) : 1;
  return (
    <span aria-hidden className={cx("block h-1 w-full overflow-hidden rounded-full bg-sunken ring-1 ring-inset ring-line", className)}>
      <span className={cx("block h-full rounded-full", share > 0.9 ? "bg-bad" : share > 0.7 ? "bg-warn" : "bg-accent")} style={{ width: `${share * 100}%` }} />
    </span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">{children}</p>;
}

/** A quiet icon-only button: the icon in `ink-faint`, darker on hover; `danger` turns it `bad` on hover. Its label is its name and tooltip. */
export function IconButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition-colors", danger ? "hover:bg-bad-soft hover:text-bad" : "hover:bg-sunken hover:text-ink")}
    >
      {children}
    </button>
  );
}

/** How long the pointer rests on a control before its tooltip shows, in ms, so that passing over it shows nothing. */
const TOOLTIP_DELAY = 300;
/** Only one tooltip shows at a time: how to hide that one, and when the last one was hidden. */
let hideShownTooltip: (() => void) | null = null;
let tooltipHiddenAt = -Infinity;

/**
 * Shows a control's name, its key and a note (such as why it cannot work yet) to its right while the
 * pointer rests on it or the keyboard focuses it, until either moves away, the control is pressed, or
 * Escape. It takes no space and lets clicks through to what is under it. It is for the eye only: the
 * control inside carries its own accessible name, key and description.
 */
export function Tooltip({ label, shortcut, note, children }: { label: string; shortcut?: string; note?: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hide = useCallback(() => {
    clearTimeout(resting.current);
    setShown(false);
  }, []);

  useEffect(() => () => clearTimeout(resting.current), []);
  useEffect(() => {
    if (!shown) return;
    hideShownTooltip?.();
    hideShownTooltip = hide;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && hide();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (hideShownTooltip === hide) hideShownTooltip = null;
      tooltipHiddenAt = performance.now();
    };
  }, [shown, hide]);

  return (
    <span
      className="relative flex"
      onMouseEnter={() => {
        // Going from one control to the next, the following tooltips show at once.
        const justHidden = performance.now() - tooltipHiddenAt < TOOLTIP_DELAY;
        resting.current = setTimeout(() => setShown(true), justHidden || hideShownTooltip ? 0 : TOOLTIP_DELAY);
      }}
      onMouseLeave={(event) => {
        clearTimeout(resting.current);
        if (!event.currentTarget.querySelector(":focus-visible")) hide();
      }}
      onPointerDown={hide}
      // Enter and Space press the control without a pointer.
      onClick={hide}
      onFocus={(event) => event.target.matches(":focus-visible") && setShown(true)}
      onBlur={hide}
    >
      {children}
      {shown && (
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-full z-30 ml-2.5 w-max max-w-64 -translate-y-1/2 rounded-lg border border-line bg-surface px-2.5 py-1 text-[13px] text-ink shadow-float">
          <span className="flex items-baseline gap-2.5">
            {label}
            {shortcut && <span className="figures text-ink-faint">{shortcut}</span>}
          </span>
          {note && <span className="block text-xs text-ink-soft">{note}</span>}
        </span>
      )}
    </span>
  );
}
