import test from "node:test";
import assert from "node:assert/strict";
import context from "../../../module/process/context.js";
import memdb from "../client/memdb/index.js";

test("a large GPS scan yields and aborts before inspecting the remaining records", async () => {
  const app = context({});
  app.database = app.addeventhandler({}, ["init"]);
  memdb(app);
  const { collection, db } = await app.database.init({ contentType: { item: [] } });
  let inspected = 0;
  db.dbArray = Array.from({ length: 100000 }, (_, _crdate) => ({
    get _crdate() {
      inspected++;
      return _crdate;
    },
  }));
  const controller = new AbortController();
  const result = collection.search({ filter: { _crdate: ">0" }, sortby: "_crdate", signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(result, { name: "AbortError" });
  assert.ok(inspected < 10000);
  const search = await collection.search({ filter: { _crdate: ">99997" }, sortby: "_crdate" });
  assert.equal(search.data.length, 2);
});
