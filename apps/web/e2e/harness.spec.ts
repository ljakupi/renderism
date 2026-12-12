// Issue #45: the harness itself. A seeded run that goes wrong must fail at once with its cause,
// not after the 90-second wait with a message that hides what happened.
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

test("harness: waiting for renders fails at once, with the failed call, when a view cannot be rendered", async ({ request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"] });
  // A text file with an image name: the upload accepts it as a view, but it cannot be rendered.
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not an image") }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);

  const started = Date.now();
  const failure = await waitForRenders(request, project.id, 2).then(() => undefined, (error: Error) => error);

  expect(failure, "waiting must fail: one of the two views cannot be rendered").toBeInstanceOf(Error);
  expect(failure?.message).toMatch(/render_view: /);
  expect(Date.now() - started, "it fails as soon as the call has failed, not at the timeout").toBeLessThan(30_000);
});
