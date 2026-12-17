---
paths:
  - "packages/render/**"
  - "packages/agent/**"
  - "packages/ai/**"
  - "packages/verification/**"
---

# Render pipeline and agent

These rules exist because each was broken once. They are not style.

## Rendering
- **Working size only.** Every generated image is `WORKING_SIZE`. The 4K version is made in `deliveryVersion` and nowhere else, only on the user's click. The agent has no tool that enlarges or re-renders at delivery size; a test should fail if one is added.
- **Geometry comes from the source view** (or the model file), never from the image model. The source view is always the first image of a request, because the output follows its proportions.
- **Never pass a whole render of another view as a reference.** The image model copies its camera. Pass crops, each named with what it is and where it sits in the target frame. Crops under 100 px on a side are refused.
- **The same thing looks the same in every view.** New request text must keep the view map, the scene brief and reference crops working. Text that lets the image model invent something (surroundings, wear, entourage) has to say how it stays the same across views.
- **Exterior and interior are independent.** Nothing in the request text, the brief or the agent's instructions may assume a project has exterior views, or interior ones.
- The request text is assembled in `buildRenderText` and nowhere else. Its fixed part (`RULES`) changes only with a benchmark run that shows the effect; the pull request cites the run.
- No quality words in request text ("8K", "hyper", "photorealistic", render-engine names).
- Thresholds on image comparisons are tuned on the examples in `evals/calibration/` and the code says where each number comes from.

## Agent
- Instructions in `packages/agent/src/prompt.ts` describe the situation and the reason, not a list of shouted commands. When you add a rule, say what went wrong without it.
- A tool's description and its error messages are part of the agent's instructions: write them so the agent can correct its next call.
- Every paid tool is listed in `PAID_TOOLS` (`hooks.ts`) with its estimate; the budget hook refuses it when the budget is spent.
- Turn cost is computed from token usage per reply (`mergeUsage`, `usageCost`). The SDK's `total_cost_usd` is a running total for the conversation, not the turn's cost.
- Anything the agent writes for the user (notes on a render, warnings, questions) is in plain words for an architect: no scores, no internal names.
- Changing the model, the effort level, `MAX_TURNS` or `TURN_CAP_USD` needs a measured reason in the pull request.

## Claims
- "More photographic" or "more consistent" is shown on the benchmark, with the run folder named. One good image proves nothing.
