// Issue #152: api() of apps/web/lib/client.ts, with which the page asks the app's own server. A caller that
// aborts its request gets a rejection, also when the answer's body was under way: it must not take an empty
// object for the answer. The card of a model file asks again each time a reading gets further, so it aborts often.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { api } from "../lib/client.ts";

/** Every request is answered by `answer` instead of a server. */
const answerWith = (t: TestContext, answer: (signal: AbortSignal | null | undefined) => Response) =>
  t.mock.method(globalThis, "fetch", async (_path: unknown, init?: RequestInit) => answer(init?.signal));

test("a request that is aborted while its answer's body is being read rejects, and does not resolve with an empty object", async (t) => {
  const request = new AbortController();
  answerWith(t, (signal) => new Response(new ReadableStream({
    start: (body) => {
      body.enqueue(new TextEncoder().encode('{"files":['));
      signal?.addEventListener("abort", () => body.error(signal.reason));
    },
    // The first part has been taken and more is asked for: the body is being read.
    pull: () => request.abort(),
  }, { highWaterMark: 0 }), { status: 200 }));
  await assert.rejects(api("/api/projects/1/model-files", { signal: request.signal }));
  assert.equal(request.signal.aborted, true);
});

test("regression guard: a successful answer without a body resolves", async (t) => {
  let status = 204;
  answerWith(t, () => new Response(null, { status }));
  await assert.doesNotReject(api("/api/views/1", { method: "DELETE" }));
  status = 200;
  await assert.doesNotReject(api("/api/views/1", { method: "DELETE" }));
});

test("regression guard: a failed answer whose body is not JSON, or empty, throws \"Request failed\" with its status", async (t) => {
  let body: string | null = "<html>Bad gateway</html>";
  answerWith(t, () => new Response(body, { status: 502 }));
  await assert.rejects(api("/api/projects"), { message: "Request failed (502)" });
  body = null;
  await assert.rejects(api("/api/projects"), { message: "Request failed (502)" });
});

test("regression guard: an answer in JSON is given as it is, and a failed one throws the server's message", async (t) => {
  let status = 200;
  answerWith(t, () => Response.json(status === 200 ? { files: [] } : { error: "This project is not there." }, { status }));
  assert.deepEqual(await api("/api/projects/1/model-files"), { files: [] });
  status = 404;
  await assert.rejects(api("/api/projects/1/model-files"), { message: "This project is not there." });
});
