// Issue #71: a failed tool call in the chat says why in a plain sentence, and the raw error is not
// shown, also not after clicking the row (the owner's decision in the issue). Which sentence belongs
// to which error is unit-tested (test/plain-chat.test.ts). The image model and the assistant are stubbed.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, seedProject, test } from "./support/harness.ts";

type Row = { id: string; role: string; data: { name?: string; status?: string; summary?: string; output?: string; reason?: string } };

// "broken.jpg" is not a readable image: its thumbnail is refused with a 404 by design (#56).
test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/(thumbs|files)\//] });

test("failed tool call: the chat shows its plain sentence and never the raw error, also when its row is clicked, for a new row and for one stored before sentences were", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Unreadable view" });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not an image") }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const asked = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make a photoreal render of my view." } });
  expect(asked.status(), await asked.text()).toBe(202);

  const failedRow = async () => {
    const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { messages: Row[]; agent: { running: boolean } };
    return state.agent.running ? undefined : state.messages.find((message) => message.role === "tool" && message.data.status === "error");
  };
  await expect.poll(async () => (await failedRow())?.data.name, { message: "the render of the unreadable view failed", timeout: 90_000 }).toBe("render_view");
  const row = (await failedRow())!;
  const rawError = row.data.output!.replace(/^Error: /, "").trim();
  expect(rawError, "the technical text stays stored").not.toBe("");
  expect(row.data.reason, "the sentence is stored").toBeTruthy();

  const assistant = page.getByRole("complementary", { name: "Assistant" });
  const readTheRow = async (sentence: string) => {
    const live = page.waitForRequest((asked) => asked.url().includes(`/api/projects/${project.id}/events`));
    live.catch(() => {});
    await page.goto(project.url);
    await expect(page.getByRole("toolbar").getByRole("button", { name: /^Assistant/ })).toBeVisible();
    if (!(await assistant.isVisible())) await page.getByRole("toolbar").getByRole("button", { name: /^Assistant/ }).click();
    await expect(assistant).toContainText(sentence);
    await expect(assistant).not.toContainText(rawError);
    // A click before React has hydrated the page does nothing: wait until its event stream is asked for.
    await live;
    await assistant.getByText(row.data.summary!, { exact: true }).click();
    await page.waitForTimeout(1_000);
    expect(await assistant.innerText(), "the raw error is not shown after clicking the row").not.toContain(rawError);
    await expect(assistant).toContainText(sentence);
  };

  await readTheRow(row.data.reason!);

  // The same row as it was stored before issue #74, without a sentence.
  const database = new DatabaseSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "renderism.sqlite"));
  try {
    database.prepare("UPDATE messages SET data = json_remove(data, '$.reason') WHERE id = ?").run(row.id);
  } finally {
    database.close();
  }
  expect((await failedRow())?.data.reason).toBeUndefined();
  const { failureReason } = await import("../lib/phases.ts");
  await readTheRow(failureReason(rawError));
});
