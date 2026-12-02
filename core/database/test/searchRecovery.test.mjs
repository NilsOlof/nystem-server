import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import eventhandler from "../../core/client/eventhandler.js";
import connection from "../client/connection.js";
import storage from "../client/storage.js";

const flush = async () => {
  for (let index = 0; index < 60; index++) await Promise.resolve();
};

const mountSearch = async (t, connected, reply) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = eventhandler();
  const collection = events({}, ["search"]);
  const app = events({ database: { image: collection }, connection: events({ connected }) });
  app.connection.on("connection", 100, ({ connected }) => {
    app.connection.connected = connected;
  });
  const view = events({ contentType: "image" });
  const states = [[], []];
  let state = 0;
  let cleanup;
  let requests = 0;
  collection.on("search", (query) => reply(query, ++requests));
  globalThis.searchRecoveryHarness = {
    app,
    useState: (initial) => {
      const index = state++;
      return [initial, (value) => states[index].push(value)];
    },
    useEffect: (effect) => {
      cleanup = effect();
    },
  };
  const source = readFileSync(new URL("../component/database/searchContextProvider.js", import.meta.url), "utf8")
    .replace(
      'import { useState, useEffect } from "react";',
      "const { useState, useEffect, app } = globalThis.searchRecoveryHarness;",
    )
    .replace('import app from "nystem";', "")
    .replace('import SearchContext from "./searchContext";', "")
    .replace(/return <SearchContext.Provider[^\n]+/, "return null;");
  const { default: Provider } = await import(`data:text/javascript,${encodeURIComponent(`${source}\n// ${t.name}`)}`);
  Provider({ view });
  t.after(() => {
    cleanup?.();
    delete globalThis.searchRecoveryHarness;
  });
  await view.event("setSearch", { filter: {}, count: 20 });
  t.mock.timers.tick(0);
  await flush();
  return {
    app,
    view,
    states,
    cleanup: () => {
      cleanup?.();
      cleanup = undefined;
    },
    requests: () => requests,
  };
};

test("offline initial media search remains pending and retries on reconnect", async (t) => {
  const fixture = await mountSearch(t, false, (query, requests) => ({
    ...query,
    data: requests === 1 ? [] : [{ _id: "photo" }],
    offline: requests === 1,
  }));
  assert.equal(fixture.states[0].at(-1).isDirty, true);
  await fixture.app.connection.event("connection", { connected: true });
  await flush();
  assert.equal(fixture.requests(), 2);
  assert.equal(fixture.states[0].at(-1).isDirty, false);
  assert.deepEqual(fixture.states[0].at(-1).data, [{ _id: "photo" }]);
});

test("transient startup failure retries without another click", async (t) => {
  const fixture = await mountSearch(t, true, (query, requests) => {
    if (requests === 1) throw new Error("Temporary failure");
    return { ...query, data: [{ _id: "photo" }] };
  });
  assert.equal(fixture.states[0].at(-1).isDirty, true);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(fixture.requests(), 2);
  assert.equal(fixture.states[0].at(-1).isDirty, false);
});

for (const data of [[], false])
  test(`successful empty results (${JSON.stringify(data)}) are complete and are not repeatedly retried`, async (t) => {
    const fixture = await mountSearch(t, true, (query) => ({ ...query, data }));
    assert.equal(fixture.states[0].at(-1).isDirty, false);
    await fixture.app.connection.event("connection", { connected: true });
    t.mock.timers.tick(10000);
    await flush();
    assert.equal(fixture.requests(), 1);
  });

test("a search without data is retried rather than accepted as empty", async (t) => {
  const fixture = await mountSearch(t, true, (query, requests) =>
    requests === 1 ? query : { ...query, data: [{ _id: "photo" }] },
  );
  assert.equal(fixture.states[0].at(-1).isDirty, true);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(fixture.states[0].at(-1).isDirty, false);
  assert.equal(fixture.requests(), 2);
});

test("a late offline reply cannot replace successful reconnect results", async (t) => {
  let resolve;
  const fixture = await mountSearch(t, false, (query, requests) =>
    requests === 1
      ? new Promise((callback) => {
          resolve = () => callback({ ...query, data: [], offline: true });
        })
      : { ...query, data: [{ _id: "photo" }] },
  );
  await fixture.app.connection.event("connection", { connected: true });
  await flush();
  resolve();
  await flush();
  assert.equal(fixture.states[0].at(-1).isDirty, false);
  assert.deepEqual(fixture.states[0].at(-1).data, [{ _id: "photo" }]);
  assert.equal(fixture.requests(), 2);
});

test("persistent failures have bounded retries and unmount cancels recovery", async (t) => {
  const fixture = await mountSearch(t, true, (query) => ({ ...query, error: "Unavailable", data: [] }));
  for (let index = 0; index < 3; index++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.equal(fixture.requests(), 3);
  assert.equal(fixture.states[0].at(-1).isDirty, true);
  await fixture.app.connection.event("connection", { connected: true });
  await flush();
  fixture.cleanup();
  t.mock.timers.tick(1000);
  await fixture.app.connection.event("connection", { connected: true });
  await flush();
  assert.equal(fixture.requests(), 4);
});

test("disconnect preserves cached media; confirmed reconnect clears it", async () => {
  const events = eventhandler();
  const app = events({
    settings: { clearDbOnConnect: true },
    connection: events({ connected: true }),
    database: events({}, ["clearCache"]),
    storage: { setCollection() {} },
  });
  connection(app);
  storage(app);
  const collection = events({ contentType: { machinename: "image" } }, ["updates"]);
  const db = { dbArray: [{ _id: "photo" }], dbIndex: {} };
  await app.database.event("init", { collection, db, memdb: true, contentType: collection.contentType });
  app.database.on("clearCache", () => collection.event("clearCache"));
  await app.event("init");
  await app.connection.event("connection", { connected: false });
  assert.deepEqual(db.dbArray, [{ _id: "photo" }]);
  await app.connection.event("connection", { connected: true });
  assert.deepEqual(db.dbArray, []);
  db.dbArray = [{ _id: "photo" }];
  await app.connection.event("connection", { connected: true, wait: true });
  assert.deepEqual(db.dbArray, [{ _id: "photo" }]);
});
