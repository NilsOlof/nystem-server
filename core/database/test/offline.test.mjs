import test from "node:test";
import assert from "node:assert/strict";
import eventhandler from "../../core/client/eventhandler.js";
import connection from "../client/connection.js";
import cache from "../client/cache.js";
import search from "../client/memdb/search.js";

test("browser offline state bypasses the server and releases reads before WebSocket closure", async () => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const window = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  let finish;
  try {
    const events = eventhandler();
    const app = events({ settings: {}, database: events(), connection: events({}, ["emit"]) });
    app.connection.connected = true;
    connection(app);
    search(app);
    const collection = events({ contentType: { machinename: "image", item: [] } }, ["updates"]);
    const photo = { _id: "photo", _chdate: 1 };
    const db = { dbArray: [photo], dbIndex: { photo } };
    await app.database.event("init", { collection, contentType: collection.contentType, db });
    await app.database.event("initMemory", { collection, db });
    await app.event("init");
    let requests = 0;
    app.connection.on("emit", ({ query }) => {
      requests++;
      return new Promise((resolve) => {
        finish = () => resolve({ query });
      });
    });
    const pending = collection.event("search", { count: 7 });
    await Promise.resolve();
    assert.equal(requests, 1);
    globalThis.navigator.onLine = false;
    globalThis.window.dispatchEvent(new Event("offline"));
    const result = await pending;
    assert.equal(result.offline, true);
    assert.deepEqual(result.data, [photo]);
    assert.equal(app.connection.connected, true, "WebSocket closure has not arrived yet");
    const offline = await collection.event("search", { count: 3 });
    assert.deepEqual(offline.data, [photo]);
    assert.equal(requests, 1, "offline reads must not send even with a stale connected flag");
  } finally {
    finish?.();
    if (navigator) Object.defineProperty(globalThis, "navigator", navigator);
    else delete globalThis.navigator;
    if (window) Object.defineProperty(globalThis, "window", window);
    else delete globalThis.window;
  }
});

test("disconnect preserves cached photos and completes an in-flight search with local rows", async () => {
  const events = eventhandler();
  const app = events({
    settings: { clearDbOnConnect: true },
    database: events({}, ["clearCache"]),
    connection: events({}, ["emit"]),
  });
  app.connection.connected = true;
  connection(app);
  cache(app);
  search(app);
  const collection = events({ contentType: { machinename: "image", item: [{ id: "tag", type: "reference" }] } }, [
    "updates",
  ]);
  const db = { dbArray: [], dbIndex: {} };
  await app.database.event("init", { collection, contentType: collection.contentType, db });
  await app.database.event("initMemory", { collection, db });
  await app.event("init");
  let clears = 0;
  app.database.on("clearCache", () => {
    clears++;
    db.dbArray = [];
    db.dbIndex = {};
  });
  const photo = { _id: "photo", tag: ["favorite"], _chdate: 1 };
  let finish;
  let requests = 0;
  app.connection.on("emit", ({ query }) => {
    requests++;
    if (requests === 1) return { query: { ...query, data: [photo], total: 100, searchTotal: 20 } };
    return new Promise((resolve) => {
      finish = () => resolve({ query: { ...query, data: [], total: 100, searchTotal: 0 } });
    });
  });
  await collection.event("search", { count: 7 });
  const pending = collection.event("search", { count: 7, filter: { tag: "favorite" }, random: true });
  await Promise.resolve();
  assert.equal(requests, 2);
  await app.connection.event("connection", { connected: false });
  app.connection.connected = false;
  const result = await pending;
  assert.equal(result.offline, true);
  assert.deepEqual(result.data, [photo]);
  assert.equal(clears, 0);
  const offline = await collection.event("search", { count: 3, filter: { tag: "favorite" } });
  assert.deepEqual(offline.data, [photo]);
  assert.equal(requests, 2);
  finish();
  await app.connection.event("connection", { connected: true });
  assert.equal(clears, 1, "the setting must still clear on reconnection");
});
