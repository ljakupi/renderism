import { appendFileSync } from "node:fs";
import type { HookCallback, HookCallbackMatcher, HookEvent } from "@anthropic-ai/claude-agent-sdk";
import { checkBudget, ensureProjectDirs, resolveInProject } from "@renderism/core";
import { renderEstimateUsd } from "@renderism/core/estimates";
import { qualified } from "./tools.ts";
import { CHECK_ESTIMATE_USD } from "./usage-cost.ts";

const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);

/**
 * Estimated cost in USD of one call to a tool that spends money outside the conversation
 * itself (a generated image, a check of a render). The budget guard below refuses a call whose
 * estimate does not fit in what is left of the project budget.
 */
export const PAID_TOOLS: Record<string, (input: Record<string, unknown>) => number> = {
  render_view: (input) => renderEstimateUsd(count(input.style_references) + count(input.samples) + (input.fix ? 1 : 0)),
  check_render: () => CHECK_ESTIMATE_USD,
};

/** PreToolUse: refuse a tool call that would take the project over its budget. */
export function budgetGuard(projectId: string, paidTools = PAID_TOOLS): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const estimate = Object.entries(paidTools).find(([name]) => qualified(name) === input.tool_name)?.[1];
    const estimateUsd = estimate ? estimate((input.tool_input ?? {}) as Record<string, unknown>) : 0;
    const decision = checkBudget(projectId, estimateUsd);
    // With nothing left, stop free tools too: every further step still costs model tokens.
    if (decision.allowed && decision.remainingUsd > 0) return {};
    const reason = decision.allowed
      ? "The project budget is used up. Stop here and tell the user; they can raise the budget in the project settings."
      : `${decision.reason} Do not retry. Tell the user and let them decide (raise the budget, or a cheaper option).`;
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  };
}

/**
 * PreToolUse: in a turn about one view (the user said it needs changes), refuse a render of any
 * other view, so the turn cannot spend on views nobody asked about, and refuse any change to the
 * shared brief (scene, look, view map), which drives every view: a note on one view must not
 * change how the others are rendered.
 */
export function onlyViewGuard(source: string, viewName: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const reason = onlyViewRefusal(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>, source, viewName);
    if (!reason) return {};
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  };
}

/** Why a tool call is refused in a turn about one view, or undefined when it may run. */
function onlyViewRefusal(toolName: string, toolInput: Record<string, unknown>, source: string, viewName: string): string | undefined {
  if (toolName === qualified("render_view") && toolInput.source !== source) {
    return `This turn is about the view "${viewName}" only, which the user marked as needing changes: render it from ${source}. Other views are not rendered in this turn; if they need work too, say so to the user.`;
  }
  if (toolName === qualified("set_brief")) {
    return `This turn is about the view "${viewName}" only, which the user marked as needing changes, so the shared brief (scene, look, view map) stays as it is: it drives every view. Put the change in this view's render instructions instead (render_view's view_notes, rendering from ${source}). If you think the change should apply to every view, ask the user first.`;
  }
  return undefined;
}

/** A turn that may render one view only: its source image and its name. */
export type OnlyView = { source: string; name: string };

/** PostToolUse: one line per tool call in the project's log, for debugging and review. */
export function toolAudit(projectId: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PostToolUse" && input.hook_event_name !== "PostToolUseFailure") return {};
    ensureProjectDirs(projectId);
    const toolInput = JSON.stringify("tool_input" in input ? input.tool_input : null) ?? "";
    const entry = {
      at: new Date().toISOString(),
      tool: input.tool_name,
      ok: input.hook_event_name === "PostToolUse",
      durationMs: "duration_ms" in input ? input.duration_ms : undefined,
      input: toolInput.length > 4000 ? `${toolInput.slice(0, 4000)}…` : toolInput,
    };
    appendFileSync(resolveInProject(projectId, "logs/agent-tools.jsonl"), JSON.stringify(entry) + "\n");
    return {};
  };
}

export function projectHooks(projectId: string, onlyView?: OnlyView): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const guards = onlyView ? [budgetGuard(projectId), onlyViewGuard(onlyView.source, onlyView.name)] : [budgetGuard(projectId)];
  return {
    // A failing budget check must block the call, not wave it through.
    PreToolUse: [{ hooks: guards, onFailure: "block" }],
    PostToolUse: [{ hooks: [toolAudit(projectId)] }],
    PostToolUseFailure: [{ hooks: [toolAudit(projectId)] }],
  };
}
