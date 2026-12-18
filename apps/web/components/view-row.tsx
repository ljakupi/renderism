"use client";

import { ChevronDown, ChevronUp, Eye, EyeOff, Pencil } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import type { ViewGroup } from "@renderism/core";
import type { ViewRoute } from "@renderism/core/view-route";
import { followInPlace } from "@/lib/address";
import { ROUTE_LABELS } from "@/lib/model-views";
import { GroupChoices } from "./group-choice";
import { Thumbnail } from "./thumbnail";
import { cx } from "./ui";

/** One row of the views panel. `id` is what the address holds: the view's upload, or a model view's own id; `listId` its place in the shot list. */
export type ViewRow = {
  id: string;
  listId: string | null;
  name: string;
  relPath: string;
  thumbnail: string | null;
  state: string;
  /** What the state means and what to do about it, where the one line cannot say it. */
  detail?: string;
  route: ViewRoute;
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
  /** Whether the panel shows every view's Outside and Inside choices. */
  sorting: boolean;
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
export function ViewRowItem({ projectId, row, current, eager, href, canMove, sorting, actions }: Props) {
  const [editing, setEditing] = useState(false);
  const { listId } = row;
  const leftOut = !row.included;
  /** Whether the controls to rename and move the view show on hover. */
  const controls = listId !== null && !sorting;

  return (
    <li className="group/row relative flex flex-wrap items-center gap-0.5">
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
            <Thumbnail key={row.thumbnail} projectId={projectId} relPath={row.thumbnail} eager={eager} ofModel={row.route === "model"} />
          </span>
          {/*
            As tall as two lines of name, the line of state and the route, so every row is the same height
            whatever its name, and the controls shown on hover take the place of the route.
          */}
          <span className="flex h-16 min-w-0 flex-1 flex-col justify-center">
            <ViewName name={row.name} className={cx("text-[13px] font-medium leading-4", leftOut && "text-ink-soft")} />
            <span className="figures truncate text-xs leading-4 text-ink-faint" title={leftOut ? undefined : row.detail}>{leftOut ? "Left out" : row.state}</span>
            <span className={cx("truncate text-xs leading-4 text-ink-faint", controls && "group-has-focus-visible/row:opacity-0 group-has-[button:focus]/row:opacity-0 group-hover/row:opacity-0")}>{ROUTE_LABELS[row.route]}</span>
          </span>
        </a>
      )}

      {listId && !editing && (
        <>
          {/*
            Shown on hover, on keyboard focus, and while one of the row's buttons has the focus: a click on
            "Move down" takes the row from under the pointer, and the next click still has to reach it. In
            the place of the route, never over the name (whose end tells views apart) or the line of state:
            at most three 24 px buttons below those lines (the row's 7 px border and padding, then three
            16 px lines), in the right half of the row, so a click on the middle of the row still selects
            the view. Hidden while the panel shows the Outside and Inside choices, so each row offers one
            thing to do.
          */}
          {controls && (
            <span className="pointer-events-none absolute right-[30px] top-[53px] flex h-6 items-center rounded-lg opacity-0 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100 group-has-[button:focus]/row:pointer-events-auto group-has-[button:focus]/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:bg-surface [@media(hover:none)]:opacity-100">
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
          )}
          <RowButton
            label={leftOut ? `Include ${row.name} in the renders` : `Leave out ${row.name} from the renders`}
            onClick={() => actions.setIncluded(listId, leftOut)}
          >
            {leftOut ? <EyeOff className="size-4 text-ink-soft" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </RowButton>
          {sorting && <GroupChoices name={row.name} group={row.group} onChoose={(group) => actions.setGroup(listId, group)} className="w-full pb-1.5 pl-1.5" />}
        </>
      )}
    </li>
  );
}

/**
 * A view's name in at most two lines. A name longer than that shows its start on the first line
 * and its end on the second, because exported views often share a long start and differ only at
 * the end ("... view 08", "... view 09").
 */
function ViewName({ name, className }: { name: string; className: string }) {
  const box = useRef<HTMLSpanElement>(null);
  // The name found too long for two lines; a new name is measured again.
  const [cutName, setCutName] = useState<string | null>(null);
  const cut = cutName === name;

  useLayoutEffect(() => {
    if (cut) return;
    const measure = () => {
      const element = box.current;
      if (element && element.scrollHeight > element.clientHeight + 1) setCutName(name);
    };
    measure();
    // The typeface may arrive after the first measure and change how much fits.
    let current = true;
    void document.fonts.ready.then(() => current && measure());
    return () => {
      current = false;
    };
  }, [name, cut]);

  if (!cut) {
    return (
      <span ref={box} title={name} className={cx("line-clamp-2 break-words", className)}>
        {name}
      </span>
    );
  }
  return (
    <span title={name} className={cx("block", className)}>
      <span className="block truncate">{name}</span>
      {/* Right to left, so the line is cut at its start and shows the name's end. */}
      <span aria-hidden dir="rtl" className="block truncate text-left">
        <bdi dir="ltr">{name}</bdi>
      </span>
    </span>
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
      <GroupChoices name={row.name} group={row.group} onChoose={(group) => actions.setGroup(listId, group)} className="mt-1.5" />
    </div>
  );
}
