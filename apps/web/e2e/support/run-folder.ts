// The temporary folder of one browser run (the app's data, its 4K files, the traces): removed when
// the run passed, kept for inspection when it did not. A Playwright reporter, because only a
// reporter is told how the run ended; by then the app under test has been stopped.
import { rmSync } from "node:fs";
import type { FullResult, Reporter } from "@playwright/test/reporter";

export default class RunFolder implements Reporter {
  private dir: string;
  private passed = false;

  constructor(options: { dir: string }) {
    this.dir = options.dir;
  }

  onEnd(result: Pick<FullResult, "status">) {
    this.passed = result.status === "passed";
  }

  // Not in onEnd: Playwright's own record of the run is written to the folder after that.
  async onExit() {
    if (this.passed) rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    else console.log(`\nThe run's folder is kept for inspection: ${this.dir}`);
  }

  printsToStdio() {
    return false;
  }
}
