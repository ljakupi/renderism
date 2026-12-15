// What a project has spent, and on what. Every figure comes from the rows of the cost ledger.
import { basename } from "node:path";
import { costSummary } from "./cost.ts";
import { askedMessages, charges, requestSpending, spentOn, sumUsd, type Charge, type RequestSpending, type Spent } from "./turn-spending.ts";
import type { CostSummary } from "./types.ts";
import { defaultViewName } from "./view-names.ts";
import { listViews } from "./views.ts";

/** What one view has cost: its images, 4K versions included, and the checks of its renders. `view` is the view's image. */
export type ViewSpending = { view: string; name: string; images: number; totalUsd: number };

export type SpendingOverview = CostSummary & {
  /** The part of what was spent that is only an estimate. */
  estimatedUsd: number;
  assistantUsd: number;
  /** 4K versions included. */
  imagesUsd: number;
  /** Newest first. */
  requests: RequestSpending[];
  /** What belongs to no request: 4K versions, and charges from before requests were recorded. */
  other: Spent;
  /** In the order of the shot list, then the views that have left it. */
  views: ViewSpending[];
  /** The assistant's work apart from its checks of renders, and images whose view was not recorded. */
  withoutViewUsd: number;
  /** A part of `imagesUsd`. */
  fourK: { count: number; usd: number };
};

/** The charges by what `key` gives for each, in the order they first appear; those without a key are left out. */
function groupBy(list: readonly Charge[], key: (charge: Charge) => string | null): Map<string, Charge[]> {
  const groups = new Map<string, Charge[]>();
  for (const charge of list) {
    const value = key(charge);
    if (value === null) continue;
    const group = groups.get(value);
    if (group) group.push(charge);
    else groups.set(value, [charge]);
  }
  return groups;
}

/** A name for an image that is not (any longer) a view of the project: the one its upload's file gives. */
function nameOfFormerView(relPath: string): string {
  if (!relPath.startsWith("inputs/")) return "Preview of the 3D scene";
  return `${defaultViewName(basename(relPath).replace(/^[0-9a-f]{8}-/, ""))} (removed)`;
}

function viewsSpending(projectId: string, list: readonly Charge[]): ViewSpending[] {
  const byView = groupBy(list, (charge) => charge.view);
  const names = new Map(listViews(projectId).map((view) => [view.relPath, view.name]));
  const order = [...[...names.keys()].filter((view) => byView.has(view)), ...[...byView.keys()].filter((view) => !names.has(view))];
  return order.map((view) => {
    const { images, totalUsd } = spentOn(byView.get(view) ?? []);
    return { view, name: names.get(view) ?? nameOfFormerView(view), images, totalUsd };
  });
}

export function spendingOverview(projectId: string): SpendingOverview {
  const summary = costSummary(projectId);
  const list = charges(projectId);
  const { assistantUsd, imagesUsd, estimatedUsd } = spentOn(list);
  const messages = askedMessages(projectId);
  const fourK = list.filter((charge) => charge.kind === "upscale");
  return {
    ...summary,
    estimatedUsd, assistantUsd, imagesUsd,
    requests: [...groupBy(list, (charge) => charge.turnId)]
      .map(([turnId, own]) => requestSpending(turnId, own, messages.get(turnId)))
      .sort((a, b) => b.at - a.at),
    other: spentOn(list.filter((charge) => charge.turnId === null)),
    views: viewsSpending(projectId, list),
    withoutViewUsd: sumUsd(list.filter((charge) => charge.view === null)),
    fourK: { count: fourK.length, usd: sumUsd(fourK) },
  };
}
