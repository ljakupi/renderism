"use client";

import { ChevronDown, ChevronUp, Eye, EyeOff, Pencil, Sofa, Trees } from "lucide-react";
import { useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import type { ViewGroup } from "@renderism/core";
import { followInPlace } from "@/lib/address";
import { Thumbnail } from "./thumbnail";
import { cx } from "./ui";

/** One row of the views panel. `id` is the view's upload (what the address holds); `listId` its place in the shot list. */
export type ViewRow = {
  id: string;
  listId: string | null;
  name: string;
  relPath: string;
  thumbnail: string | null;
  state: string;
  group: ViewGroup | null;
  included: boolean;
};

/** What the views panel can change in the shot list, by a view's id in the list. */
export type ShotListActions = {
  /** Resolves to whether the name was stored. */
  rename: (listId: string, name: string) => Promise<boolean>;
  setGroup: (listId: string, group: ViewGroup) => void;
  setIncluded: (listId: string, included: boolean) => void;
  move: (listId: string, step: -1 | 1) => void;
};

type Props = {
  projectId: string;
  row: ViewRow;
  current: boolean;
  eager: boolean;
  href: string;
  canMove: { up: boolean; down: boolean };
  actions: ShotListActions;
};

/** A small icon button of a row: its label is its name and its tooltip. `compact` for the controls shown on hover. */
function RowButton({ label, onClick, compact, children }: { label: string; onClick: () => void; compact?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        "flex shrink-0 items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-sunken hover:text-ink",
        compact ? "size-6" : "size-7",
      )}
    >
      {children}
    </button>
  );
}

/**
 * A view in the panel: its thumbnail, name and line of state, which select it; beside them whether
 * it is rendered (the eye), and on hover or focus the controls to rename it and move it in the list.
 */
export function ViewRowItem({ projectId, row, current, eager, href, canMove, actions }: Props) {
  const [editing, setEditing] = useState(false);
  const { listId } = row;
  const leftOut = !row.included;

  return (
    <li className="group/row relative flex items-center gap-0.5">
      {editing && listId ? (
        <RenameForm row={row} listId={listId} actions={actions} onDone={() => setEditing(false)} />
      ) : (
        <a
          href={href}
          onClick={followInPlace}
          aria-current={current ? "true" : undefined}
          className={cx(
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border p-1.5",
            current ? "border-accent bg-surface" : "border-transparent hover:bg-surface",
          )}
        >
          <span className={cx("shrink-0", leftOut && "opacity-50")}>
            <Thumbnail key={row.thumbnail} projectId={projectId} relPath={row.thumbnail} eager={eager} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className={cx("truncate text-[13px] font-medium", leftOut && "text-ink-soft")} title={row.name}>{row.name}</span>
            <span className="figures truncate text-xs text-ink-faint">{leftOut ? "Left out" : row.state}</span>
          </span>
        </a>
      )}

      {listId && !editing && (
        <>
          {/*
            Shown on hover or focus, over the end of the name only (at most three 24 px buttons in the
            right half of the row), so a click on the middle of the row still selects the view.
          */}
          <span className="pointer-events-none absolute right-[30px] top-1/2 flex -translate-y-1/2 items-center rounded-lg bg-surface opacity-0 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100">
            <RowButton label={`Rename ${row.name}`} compact onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
            </RowButton>
            {canMove.up && (
              <RowButton label={`Move ${row.name} up`} compact onClick={() => actions.move(listId, -1)}>
                <ChevronUp className="size-4" aria-hidden />
              </RowButton>
            )}
            {canMove.down && (
              <RowButton label={`Move ${row.name} down`} compact onClick={() => actions.move(listId, 1)}>
                <ChevronDown className="size-4" aria-hidden />
              </RowButton>
            )}
          </span>
          <RowButton
            label={leftOut ? `Include ${row.name} in the renders` : `Leave out ${row.name} from the renders`}
            onClick={() => actions.setIncluded(listId, leftOut)}
          >
            {leftOut ? <EyeOff className="size-4 text-ink-soft" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </RowButton>
        </>
      )}
    </li>
  );
}

type FormProps = { row: ViewRow; listId: string; actions: ShotListActions; onDone: () => void };

/** The name in a text box, saved with Enter or on leaving it, and whether the view is outside or inside. */
function RenameForm({ row, listId, actions, onDone }: FormProps) {
  const [name, setName] = useState(row.name);
  const done = useRef(false);

  async function save() {
    if (done.current) return;
    done.current = true;
    const trimmed = name.trim();
    if (trimmed && trimmed !== row.name && !(await actions.rename(listId, trimmed))) {
      done.current = false;
      return;
    }
    onDone();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      void save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      done.current = true;
      onDone();
    }
  }

  // Leaving the form, not moving between its parts, saves the name.
  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) void save();
  }

  return (
    <div onBlur={onBlur} className="min-w-0 flex-1 rounded-xl border border-line bg-surface p-1.5">
      <input
        autoFocus
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={(event) => event.target.select()}
        aria-label={`Name of ${row.name}`}
        className="h-7 w-full rounded-lg border border-line-strong bg-surface px-2 text-[13px] text-ink"
      />
      <div role="group" aria-label="Outside or inside" className="mt-1.5 flex items-center gap-1">
        <GroupChoice label="Outside" on={row.group === "exterior"} onClick={() => actions.setGroup(listId, "exterior")}>
          <Trees className="size-4" aria-hidden />
        </GroupChoice>
        <GroupChoice label="Inside" on={row.group === "interior"} onClick={() => actions.setGroup(listId, "interior")}>
          <Sofa className="size-4" aria-hidden />
        </GroupChoice>
      </div>
    </div>
  );
}

function GroupChoice({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs",
        on ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong text-ink-soft hover:text-ink",
      )}
    >
      {children}
      {label}
    </button>
  );
}
