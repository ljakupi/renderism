// Loaded into every Node process of the app under test (NODE_OPTIONS=--import). Any attempt to
// open a connection to a host other than this machine is refused and written to the log named by
// RENDERISM_E2E_NET_LOG, so a test can check that the app's Node code reached neither
// Anthropic nor Google. Connections opened by native code do not pass through here.
// The first line each process writes is "loaded <pid>": the tests check it, so a guard that
// silently failed to load cannot pass for a clean log.
import { appendFileSync } from "node:fs";
import net from "node:net";

const log = process.env.RENDERISM_E2E_NET_LOG;
if (log) {
  appendFileSync(log, `loaded ${process.pid}\n`);
  const isLocal = (host) =>
    !host || host === "localhost" || host === "::1" || host === "0.0.0.0" || /^127\./.test(host) || host === "::ffff:127.0.0.1";
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = typeof first === "object" && first !== null ? first : { port: first, host: typeof args[1] === "string" ? args[1] : undefined };
    const host = options.host ?? options.servername;
    if (!options.path && !isLocal(host)) {
      appendFileSync(log, `connect ${host}\n`);
      process.nextTick(() => this.destroy(new Error(`The browser test runs offline: connection to ${host} refused.`)));
      return this;
    }
    return connect.apply(this, args);
  };
}
