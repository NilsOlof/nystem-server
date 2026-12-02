import { pathToFileURL } from "node:url";
import context from "./context.js";

let app;
let ready = false;
let stopping = false;
const requests = new Map();

// Shutdown signals can reach the whole process tree. The parent drains work and
// sends the stop message; exiting on a signal would interrupt that protocol.
const waitForParent = () => {};
process.on("SIGINT", waitForParent);
process.on("SIGTERM", waitForParent);

const send = (message) =>
  new Promise((resolve, reject) => {
    if (!process.connected) return reject(new Error("Parent disconnected"));
    process.send(message, (error) => (error ? reject(error) : resolve()));
  });

process.on("message", async ({ kind, messageId, event, query, module, settings, __dirname, options, cancellable }) => {
  try {
    if (kind === "init") {
      app = context({ __dirname, settings });
      app.on("processNotify", async ({ event, query }) => {
        await send({ kind: "notification", event, query });
      });
      await (await import(pathToFileURL(module).href)).default(app, options);
      ready = true;
      await send({ kind: "ready" });
    } else if (kind === "cancel") {
      requests.get(messageId)?.abort();
    } else if (kind === "request") {
      if (!ready || stopping) throw new Error("Worker is not ready");
      const controller = cancellable ? new AbortController() : undefined;
      if (controller) requests.set(messageId, controller);
      try {
        const result = await app.event(event, controller ? { ...query, signal: controller.signal } : query);
        if (controller) delete result.signal;
        await send({ kind: "reply", messageId, query: result });
      } finally {
        requests.delete(messageId);
      }
    } else if (kind === "stop") {
      stopping = true;
      await app.event("exit");
      await send({ kind: "stopped" });
      process.exit(0);
    }
  } catch (error) {
    await send({
      kind: kind === "init" ? "initError" : kind === "stop" ? "stopError" : "reply",
      messageId,
      error: { name: error.name, message: error.message, stack: error.stack, code: error.code },
    }).catch(() => {});
  }
});

// Parent loss is not a graceful shutdown; do not leave orphan processes running.
process.on("disconnect", () => process.exit(1));
