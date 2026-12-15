// Issue #73, the way from the count to the views without a render. Look and Render say how many
// views have a render (test/names-counts.test.ts); next to it a link leads to Render's filter of the
// views that still need one. Both decisions are pure:
//
//   lib/render-states.ts
//     withoutRenderFilter(states: readonly { key: RenderStateKey }[]): "not-rendered" | "failed" | null
//       The filter the link chooses: "not-rendered" when any view has no render and none is on its
//       way; else "failed" when any view's render failed; else null (no link: every view is rendered
//       or being rendered).
//
//   lib/address.ts
//     addressFrom(search, phase, { ..., filter?: RenderStateKey | null }): string
//       A filter sets Render's ?filter=<key>; null removes it; left out, the address keeps what it holds.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

type Key = "not-rendered" | "rendering" | "failed" | "to-review" | "approved" | "needs-changes" | "rendered";
type States = { withoutRenderFilter?: (states: readonly { key: Key }[]) => "not-rendered" | "failed" | null };
type Address = { addressFrom?: (search: string, phase: string, to: Record<string, unknown>) => string };
// Loaded per test, so that while an export is missing each test fails on its own instead of the file not loading.
const states = import("../lib/render-states.ts") as Promise<States>;
states.catch(() => {});
const address = import("../lib/address.ts") as Promise<Address>;
address.catch(() => {});

async function filterFn() {
  const { withoutRenderFilter } = await states;
  assert.equal(typeof withoutRenderFilter, "function", "lib/render-states.ts exports withoutRenderFilter");
  return withoutRenderFilter!;
}
async function addressFn() {
  const { addressFrom } = await address;
  assert.equal(typeof addressFrom, "function", "lib/address.ts exports addressFrom");
  return addressFrom!;
}
const keys = (...list: Key[]) => list.map((key) => ({ key }));
const query = (search: string) => Object.fromEntries(new URLSearchParams(search));

test("way to the views without a render: with views not rendered, it leads to the Not rendered filter", async () => {
  const withoutRenderFilter = await filterFn();
  assert.equal(withoutRenderFilter(keys("to-review", "not-rendered", "approved")), "not-rendered");
  assert.equal(withoutRenderFilter(keys("failed", "not-rendered", "rendering")), "not-rendered", "not rendered comes before failed");
});

test("way to the views without a render: with no view simply not rendered but some failed, it leads to the Failed filter", async () => {
  const withoutRenderFilter = await filterFn();
  assert.equal(withoutRenderFilter(keys("to-review", "failed", "approved")), "failed");
  assert.equal(withoutRenderFilter(keys("rendering", "failed")), "failed");
});

test("way to the views without a render: none when every view is rendered or being rendered, or there are no views", async () => {
  const withoutRenderFilter = await filterFn();
  assert.equal(withoutRenderFilter(keys("to-review", "approved", "needs-changes", "rendered")), null);
  assert.equal(withoutRenderFilter(keys("rendering", "to-review")), null);
  assert.equal(withoutRenderFilter([]), null);
});

test("address: a filter in the destination sets Render's filter", async () => {
  const addressFrom = await addressFn();
  const to = query(addressFrom("?phase=look&view=v1", "look", { phase: "render", filter: "not-rendered" }));
  assert.deepEqual(to, { phase: "render", view: "v1", filter: "not-rendered" });
  assert.equal(query(addressFrom("?phase=render&filter=failed", "render", { filter: "not-rendered" })).filter, "not-rendered");
});

test("address: null for the filter removes it; a destination without one keeps it (regression guard for the other fields)", async () => {
  const addressFrom = await addressFn();
  assert.deepEqual(query(addressFrom("?phase=render&filter=failed", "render", { filter: null })), { phase: "render" });
  assert.deepEqual(query(addressFrom("?phase=render&filter=failed", "render", { view: "v2" })), { phase: "render", filter: "failed", view: "v2" });
});
