import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import eventhandler from "../../core/client/eventhandler.js";

test("development reconnect schedules one reload despite repeated connection notifications", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const previous = Object.fromEntries(
    ["window", "document", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  let reloads = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    location: {
      reload: () => {
        reloads++;
      },
    },
  });
  const classes = new Set();
  globalThis.document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    body: {
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
      },
    },
  });
  globalThis.WebSocket = class {};
  try {
    const source = readFileSync(new URL("../client/index.js", import.meta.url), "utf8")
      .replace('"./httpsfallback"', JSON.stringify(new URL("../client/httpsfallback.js", import.meta.url).href))
      .replace('"./devtools"', JSON.stringify(new URL("../client/devtools.js", import.meta.url).href))
      .replace('"./log"', JSON.stringify(new URL("../client/log.js", import.meta.url).href));
    const { default: connection } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    const events = eventhandler();
    const app = events({ settings: { domain: "travels.localhost", debug: true }, addeventhandler: events });
    connection(app);
    await app.connection.event("connection", { connected: true });
    t.mock.timers.tick(0);
    assert.equal(reloads, 0, "initial connection must not reload");
    await app.connection.event("connection", { connected: false });
    await app.connection.event("connection", { connected: true });
    assert.equal(reloads, 0, "reloading must wait until reconnect handlers finish");
    await app.connection.event("connection", { wait: true });
    await app.connection.event("connection", { connected: true });
    t.mock.timers.tick(0);
    assert.equal(reloads, 1);
    await app.connection.event("connection", { connected: true });
    await app.connection.event("connection", { connected: false });
    await app.connection.event("connection", { connected: true });
    t.mock.timers.tick(0);
    assert.equal(reloads, 1, "an already requested navigation must not be restarted");
  } finally {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test("socket errors, late closes and resume events keep one socket and one sender", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const previous = Object.fromEntries(
    ["window", "document", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const sockets = [];
  const flush = async () => {
    for (let index = 0; index < 20; index++) await Promise.resolve();
  };
  globalThis.window = new EventTarget();
  const classes = new Set();
  globalThis.document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    body: {
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
      },
    },
  });
  globalThis.WebSocket = class {
    readyState = 0;
    sent = [];
    constructor() {
      sockets.push(this);
    }
    close() {
      this.readyState = 3;
    }
    send(message) {
      this.sent.push(message);
    }
  };
  try {
    const source = readFileSync(new URL("../client/index.js", import.meta.url), "utf8")
      .replace('"./httpsfallback"', JSON.stringify(new URL("../client/httpsfallback.js", import.meta.url).href))
      .replace('"./devtools"', JSON.stringify(new URL("../client/devtools.js", import.meta.url).href))
      .replace('"./log"', JSON.stringify(new URL("../client/log.js", import.meta.url).href));
    const { default: connection } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    const events = eventhandler();
    const app = events({ settings: { domain: "travels.localhost" }, addeventhandler: events });
    connection(app);
    sockets[0].readyState = 1;
    sockets[0].onopen();
    await app.connection.event("connection", { connected: true });
    sockets[0].onerror(new Error("Disconnected"));
    await app.connection.event("connection", { connected: false });
    sockets[0].onclose({ code: 1006, reason: "", wasClean: false });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await flush();
    t.mock.timers.tick(300);
    assert.equal(sockets.length, 2);
    sockets[1].readyState = 1;
    sockets[1].onopen();
    await app.connection.event("connection", { connected: true });
    // A delayed event from the previous socket must not affect its replacement.
    sockets[0].onclose({ code: 1006, reason: "", wasClean: false });
    sockets[0].onerror(new Error("Late error"));
    sockets[0].onopen();
    await flush();
    t.mock.timers.tick(6000);
    assert.equal(sockets.length, 2, "cancelled reconnects must not open additional sockets");
    assert.equal(app.connection.connected, true);
    await app.connection.emit({ noCallback: true, type: "probe" });
    assert.equal(sockets[0].sent.length, 0);
    assert.equal(sockets[1].sent.length, 1);

    sockets[1].onclose({ code: 1006, reason: "", wasClean: false });
    await app.connection.event("connection", { connected: false });
    await flush();
    t.mock.timers.tick(3000);
    assert.equal(sockets.length, 3);
    await flush();
    t.mock.timers.tick(15000);
    await app.connection.event("connection", { connected: false });
    await flush();
    assert.equal(sockets[2].readyState, 3, "stalled opening socket must be closed");
    assert.equal(app.connection.state().reconnect, "scheduled");
    t.mock.timers.tick(6000);
    assert.equal(sockets.length, 4, "opening timeout must allow another attempt");
  } finally {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
