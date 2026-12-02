import test from "node:test";
import assert from "node:assert/strict";
import eventhandler from "../../core/client/eventhandler.js";
import storage from "../client/storage.js";
import cache from "../client/cache.js";
import updates from "../client/updates.js";
import save from "../client/memdb/save.js";
import deleteM from "../client/memdb/delete.js";

const flush = async (t) => {
  t.mock.timers.tick(500);
  for (let index = 0; index < 30; index++) await Promise.resolve();
};

const setup = async (t, value = [], write) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = eventhandler();
  const records = new Map(value.map((item) => [item._id, structuredClone(item)]));
  const calls = [];
  let order = value.map(({ _id }) => _id);
  const app = {
    settings: {},
    database: events(),
    storage: {
      getCollection: async () => ({ value }),
      setCollection: async (query) => {
        calls.push(structuredClone(query));
        if (write) await write(query, calls.length);
        query.put.forEach((item) => records.set(item._id, structuredClone(item)));
        query.remove.forEach((_id) => records.delete(_id));
        if (query.order !== undefined) order = query.order;
      },
    },
  };
  const collection = events({ contentType: { machinename: "image", item: [] } });
  const db = { dbArray: [], dbIndex: {} };
  save(app);
  deleteM(app);
  cache(app);
  updates(app);
  storage(app);
  collection.on("update", 200, (query) => ({ ...query, offline: false }));
  await app.database.event("init", { collection, db, memdb: true });
  await collection.event("init");
  value.forEach((item) => {
    db.dbIndex[item._id] = item;
  });
  return { collection, db, records, calls, order: () => order };
};

test("an in-place edit writes only its dirty record and keeps unchanged order", async (t) => {
  const value = Array.from({ length: 1000 }, (_, index) => ({ _id: `${index}`, title: "old" }));
  const fixture = await setup(t, value);
  fixture.db.dbIndex["999"].title = "new";
  await fixture.collection.event("save", { id: "999", data: fixture.db.dbIndex["999"] });
  await flush(t);
  assert.equal(fixture.calls.length, 1);
  assert.deepEqual(fixture.calls[0].put, [{ _id: "999", title: "new" }]);
  assert.equal(Object.hasOwn(fixture.calls[0], "order"), false);
  assert.equal(fixture.records.get("999").title, "new");
});

test("saving an earlier record persists its move and deletion persists its removal", async (t) => {
  const fixture = await setup(t, [{ _id: "a" }, { _id: "b" }]);
  await fixture.collection.event("save", { id: "a", data: { _id: "a", title: "new" } });
  await flush(t);
  assert.deepEqual(fixture.calls[0].put, [{ _id: "a", title: "new" }]);
  assert.deepEqual(fixture.order(), ["b", "a"]);
  await fixture.collection.event("delete", { id: "b" });
  await flush(t);
  assert.deepEqual(fixture.calls[1].remove, ["b"]);
  assert.deepEqual(fixture.order(), ["a"]);
});

test("cache insertions and selective and full invalidations persist affected IDs", async (t) => {
  const fixture = await setup(t);
  await fixture.collection.event("search", { data: [{ _id: "a" }, { _id: "b" }], count: 2, searchTotal: 2 });
  await flush(t);
  assert.deepEqual(fixture.order(), ["a", "b"]);
  await fixture.collection.event("update", { ids: ["a"] });
  await flush(t);
  assert.deepEqual(fixture.calls[1].remove, ["a"]);
  assert.deepEqual(fixture.order(), ["b"]);
  await fixture.collection.event("update");
  await flush(t);
  assert.equal(fixture.records.size, 0);
  assert.deepEqual(fixture.order(), []);
});

test("clear waits for an active write and removes the records it persisted", async (t) => {
  let complete;
  const fixture = await setup(t, [], (query, count) =>
    count === 1
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : undefined,
  );
  await fixture.collection.event("get", { data: { _id: "a" } });
  await flush(t);
  const clearing = fixture.collection.event("clearCache");
  for (let index = 0; index < 10; index++) await Promise.resolve();
  assert.equal(fixture.calls.length, 1);
  assert.deepEqual(fixture.db.dbArray, []);
  complete();
  await clearing;
  assert.equal(fixture.records.size, 0);
  assert.deepEqual(fixture.calls[1].remove, ["a"]);
  assert.deepEqual(fixture.order(), []);
});

test("an aborted write retries its dirty IDs alongside subsequent changes", async (t) => {
  t.mock.method(console, "error", () => {});
  const fixture = await setup(t, [], (query, count) => {
    if (count === 1) throw new Error("Transaction aborted");
  });
  await fixture.collection.event("get", { data: { _id: "a" } });
  await flush(t);
  assert.equal(fixture.records.size, 0);
  await fixture.collection.event("get", { data: { _id: "b" } });
  await flush(t);
  assert.deepEqual(
    fixture.calls[1].put.map(({ _id }) => _id),
    ["a", "b"],
  );
  assert.deepEqual(fixture.order(), ["a", "b"]);
  assert.equal(fixture.records.size, 2);
});

test("edits arriving during a write are flushed afterwards", async (t) => {
  let complete;
  const fixture = await setup(t, [{ _id: "a", title: "old" }], (query, count) =>
    count === 1
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : undefined,
  );
  await fixture.collection.event("save", { id: "a", data: { _id: "a", title: "first" } });
  await flush(t);
  await fixture.collection.event("save", { id: "a", data: { _id: "a", title: "second" } });
  await flush(t);
  assert.equal(fixture.calls.length, 1);
  complete();
  await flush(t);
  assert.equal(fixture.records.get("a").title, "second");
  assert.equal(fixture.calls.length, 2);
});

test("deleting an uncached record keeps the cached records and their order", async (t) => {
  const fixture = await setup(t, [{ _id: "a" }, { _id: "b" }]);
  await fixture.collection.event("delete", { id: "missing" });
  await fixture.collection.event("save", { id: "c", data: { _id: "c" } });
  await flush(t);
  assert.deepEqual(
    fixture.db.dbArray.map(({ _id }) => _id),
    ["a", "b", "c"],
  );
  assert.deepEqual(fixture.order(), ["a", "b", "c"]);
});

test("a large update that clears the memory cache removes every stored record", async (t) => {
  const fixture = await setup(t, [{ _id: "a" }, { _id: "b" }]);
  await fixture.collection.event("update", { ids: Array.from({ length: 500 }, (_, index) => `${index}`) });
  await flush(t);
  assert.deepEqual(fixture.calls[0].remove.sort(), ["a", "b"]);
  assert.equal(fixture.records.size, 0);
  assert.deepEqual(fixture.order(), []);
});
