// Issue #114 (W24 · Draw on an uploaded view): what is drawn is saved by itself, often faster than the
// server answers. The last state drawn is the one that ends up stored, and a save that failed is not lost.
//
//   apps/web/lib/save-queue.ts
//   saveLatest(send, onError): { save(value), unsaved() }
//     `send(value)` is the request. onError(message) says that the newest value is not stored, and
//     onError("") that it is. unsaved() is true until the newest value is stored. Trying again is save(value).
import assert from "node:assert/strict";
import { test } from "node:test";

type Saver = { save(value: string): void; unsaved(): boolean };
const file = "../lib/save-queue.ts";
const lib = () => import(file) as Promise<{ saveLatest(send: (value: string) => Promise<unknown>, onError: (message: string) => void): Saver }>;
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A server that stores a value when the test lets its request through, in whatever order that is. */
async function page() {
  const { saveLatest } = await lib();
  const requests: { value: string; answer: () => Promise<unknown>; fail: (why: string) => Promise<unknown> }[] = [];
  let stored = "nothing";
  let error = "";
  const saver = saveLatest((value) => new Promise<void>((resolve, reject) => requests.push({
    value,
    answer: () => (stored = value, resolve(), settle()),
    fail: (why) => (reject(new Error(why)), settle()),
  })), (message) => void (error = message));
  /** Answers what is waiting, the newest request first, until nothing is. */
  const answerAll = async () => {
    for (let next = requests.pop(); next; next = requests.pop()) await next.answer();
  };
  return { saver, requests, answerAll, stored: () => stored, error: () => error };
}

test("one change is sent at once and is stored", async () => {
  const { saver, requests, answerAll, stored, error } = await page();
  saver.save("one line");
  assert.deepEqual(requests.map(({ value }) => value), ["one line"]);
  assert.equal(saver.unsaved(), true, "on its way");
  await answerAll();
  assert.deepEqual([stored(), saver.unsaved(), error()], ["one line", false, ""]);
});

test("of several changes in quick succession the last is the one that ends up stored, also when the first save is slow", async () => {
  const { saver, answerAll, stored, error } = await page();
  for (const value of ["a", "ab", "abc", "abcd"]) saver.save(value);
  await settle();
  await answerAll();
  assert.deepEqual([stored(), saver.unsaved(), error()], ["abcd", false, ""]);
});

test("a change made while an earlier save is still on its way is stored after it, and until then counts as not saved", async () => {
  const { saver, requests, answerAll, stored } = await page();
  saver.save("first");
  await settle();
  saver.save("second");
  const slow = requests.find(({ value }) => value === "first")!;
  requests.splice(requests.indexOf(slow), 1);
  for (const early of requests.splice(0)) await early.answer(); // a second request sent beside the first overtakes it
  await slow.answer();
  assert.equal(saver.unsaved() || stored() === "second", true, "the newest is stored, or known not to be");
  await answerAll();
  assert.deepEqual([stored(), saver.unsaved()], ["second", false]);
});

test("a change made in the moment a save is answered is stored as well", async () => {
  const { saver, requests, answerAll, stored } = await page();
  saver.save("first");
  const answered = requests.pop()!.answer();
  saver.save("second");
  await answered;
  await answerAll();
  assert.deepEqual([stored(), saver.unsaved()], ["second", false]);
});

test("a save that fails is known to the page with its reason, and trying again stores it and clears the fault", async () => {
  const { saver, requests, answerAll, stored, error } = await page();
  saver.save("a path");
  await requests.pop()!.fail("The app does not answer.");
  assert.match(error(), /The app does not answer\./);
  assert.equal(saver.unsaved(), true);
  assert.equal(stored(), "nothing");

  saver.save("a path");
  await requests.pop()!.fail("Still not.");
  assert.match(error(), /Still not\./, "a second failure is known too");
  saver.save("a path");
  await answerAll();
  assert.deepEqual([stored(), saver.unsaved(), error()], ["a path", false, ""]);
});

test("when a save fails with a newer change waiting, the newer one is still sent, and its own failure is known", async () => {
  for (const second of ["answer", "fail"] as const) {
    const { saver, requests, stored, error } = await page();
    saver.save("first");
    await settle();
    saver.save("second");
    await requests.shift()!.fail("The first failed.");
    const next = requests.shift();
    assert.equal(next?.value, "second");
    if (second === "answer") {
      await next.answer();
      assert.deepEqual([stored(), saver.unsaved(), error()], ["second", false, ""]);
    } else {
      await next.fail("The second failed.");
      assert.match(error(), /The second failed\./);
      assert.equal(saver.unsaved(), true);
    }
  }
});
