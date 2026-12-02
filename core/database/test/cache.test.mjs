import test from "node:test";
import assert from "node:assert/strict";
import eventhandler from "../../core/client/eventhandler.js";
import cache from "../client/cache.js";
import search from "../client/memdb/search.js";

test("revisiting distant cached pages preserves rows, ordering and server totals", async () => {
  const addeventhandler = eventhandler();
  const app = { settings: {}, database: addeventhandler() };
  const collection = addeventhandler({ contentType: { item: [{ id: "title", type: "text" }] } });
  const db = { dbArray: [], dbIndex: {} };
  cache(app);
  search(app);
  await app.database.event("init", { collection, db });
  await app.database.event("initMemory", { collection, db });
  let requests = 0;
  collection.on("search", 1700, (query) => {
    if (query.inCache) return;
    requests++;
    return {
      ...query,
      total: 957,
      searchTotal: 957,
      data: Array.from({ length: Math.min(query.count, 957 - query.position) }, (_, index) => ({
        _id: `${query.position + index}`,
        title: `Image ${query.position + index}`,
        _chdate: query.position + index,
      })),
    };
  });
  const query = { count: 20, sortby: "title", position: 920 };
  const page = await collection.event("search", query);
  await collection.event("search", { ...query, position: 0 });
  const revisited = await collection.event("search", { ...page, data: undefined });
  assert.equal(requests, 2);
  assert.deepEqual(revisited.data, page.data);
  assert.equal(revisited.searchTotal, 957);
  assert.equal(revisited.total, 957);
  assert.equal(db.dbArray.length, 40);
  await collection.event("clearCache");
  await collection.event("search", query);
  assert.equal(requests, 3);
});
