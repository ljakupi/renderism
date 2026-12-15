// Run as a process of its own by ../spending.test.ts, which kills it: one turn on the project given as
// argument that has cost $0.30 and is still going. Says "spent" once the app has handled that cost.
import { replyEnds, replyStarts, scriptTurn } from "./live-sdk.ts";

const { startAgentTurn } = await import("../../src/index.ts");
scriptTurn(async function* () {
  yield replyStarts("reply-1", 0.1);
  yield replyEnds(0.2);
  process.stdout.write("spent\n");
  await new Promise((resolve) => setTimeout(resolve, 600_000));
});
await startAgentTurn(process.argv[2]!, "Render my views").done;
