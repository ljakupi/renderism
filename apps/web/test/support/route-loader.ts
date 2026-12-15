// Lets a unit test import the app's API routes under plain Node, with the agent replaced.
//
// Import this module before anything else in a test file that loads a route:
//
//   import "./support/route-loader.ts";
//   const { POST } = await import("../app/api/projects/[id]/chat/route.ts");
//
// It teaches Node's module resolution, for this process only, two things the Next.js build
// normally does: the "@/..." alias of apps/web/tsconfig.json, and imports of the app's own files
// written without their ".ts" extension. And it replaces the Claude Agent SDK with the stand-in in
// ./agent-sdk-stub.ts, so no test can reach the real agent: a turn started by a route records what
// it would have sent to the model (agentCalls()) and ends at once, at no cost.
import { existsSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const stubUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "agent-sdk-stub.ts")).href;

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
/** The file a path without an extension stands for, as the bundler would find it. */
function withExtension(path: string): string | null {
  for (const candidate of [path, `${path}.ts`, `${path}.tsx`, join(path, "index.ts")]) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@anthropic-ai/claude-agent-sdk") return { url: stubUrl, shortCircuit: true };
    // Next.js's own entry points ("next/navigation") are files without an "exports" map, found by the bundler without ".js".
    if (/^next\/[\w-]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
    if (specifier.startsWith("@/")) {
      const file = withExtension(join(webDir, specifier.slice(2)));
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
    if (parent && (specifier.startsWith("./") || specifier.startsWith("../")) && parent.startsWith(webDir) && !parent.includes("node_modules")) {
      const file = withExtension(resolve(dirname(parent), specifier));
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

export type AgentCall = { prompt: string; options: Record<string, unknown> };

/** What the stand-in of the agent was asked, oldest first, since the process started. */
export const agentCalls = (): AgentCall[] => stub().calls;

type Script = { messages: unknown[]; runTools?: boolean; beforeTools?: () => void | Promise<void> };
type Stub = { calls: AgentCall[]; scripts?: (unknown[] | Script)[] };
const stub = (): Stub => ((globalThis as { __agentSdkStub?: Stub }).__agentSdkStub ??= { calls: [] });

/**
 * What the stand-in's model says in the next turn, after the session starts and before the turn's
 * result: SDK messages such as { type: "assistant", message: { id, content: [{ type: "tool_use", ... }] } }.
 * Used once, by the next turn only.
 *
 * With `runTools`, the tool calls in those messages are run as the SDK runs them: checked against
 * the turn's allowed tools, its PreToolUse hooks and canUseTool, then handled by the project's own
 * tools, whose results (or refusals) follow each message. `beforeTools` runs once, before the turn's
 * messages, after the app has started the turn (for example to put the image model's stub in place
 * of the client the turn registered).
 */
export function scriptNextTurn(messages: unknown[], options: { runTools?: boolean; beforeTools?: () => void | Promise<void> } = {}) {
  (stub().scripts ??= []).push({ messages, ...options });
}
