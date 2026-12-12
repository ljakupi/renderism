import { EventEmitter } from "node:events";
import type { ProjectEvent } from "./types.ts";

// One bus per process, also across Next.js dev reloads.
const bus: EventEmitter = ((globalThis as any).__renderismBus ??= new EventEmitter().setMaxListeners(0));

export function emitEvent(projectId: string, event: ProjectEvent) {
  bus.emit(projectId, event);
}

/** Returns the unsubscribe function. */
export function subscribe(projectId: string, listener: (event: ProjectEvent) => void): () => void {
  bus.on(projectId, listener);
  return () => bus.off(projectId, listener);
}
