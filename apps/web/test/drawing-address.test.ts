// Issue #114 (W24 · Draw on an uploaded view): the address that opens a view for drawing. That a reload
// opens it again, and what is shown for a view that is gone, is in e2e/draw-on-view.spec.ts.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { addressFrom } = await import("../lib/address.ts");
const VIEW = "3f0c2f6e-0000-4000-8000-000000000001";
const query = (address: string) => Object.fromEntries(new URLSearchParams(address));

test("the address of a drawing names the view, differs from the view merely selected, and is the same from wherever it is opened", () => {
  const selected = addressFrom("", "model", { phase: "model", view: VIEW });
  const drawing = addressFrom(selected, "model", { phase: "model", view: VIEW, draw: true });
  assert.notEqual(drawing, selected);
  assert.equal(query(drawing).phase, "model");
  assert.equal(query(drawing).view, VIEW);
  assert.equal(addressFrom(drawing, "model", {}), drawing, "going nowhere else keeps it");
  const fromRender = addressFrom("?phase=render&view=other&show=one&version=2", "render", { phase: "model", view: VIEW, draw: true });
  assert.deepEqual(query(fromRender), query(drawing));
});

test("leaving the drawing goes back to the view selected in Model, and another phase opens as it would without it", () => {
  const selected = addressFrom("", "model", { phase: "model", view: VIEW });
  const drawing = addressFrom(selected, "model", { draw: true });
  assert.deepEqual(query(addressFrom(drawing, "model", { draw: false })), query(selected));
  for (const phase of ["look", "render", "deliver"] as const) {
    assert.deepEqual(query(addressFrom(drawing, "model", { phase })), query(addressFrom(selected, "model", { phase })), phase);
  }
  const oneView = { phase: "render", view: VIEW, one: true } as const;
  assert.deepEqual(query(addressFrom(drawing, "model", oneView)), query(addressFrom(selected, "model", oneView)));
});
