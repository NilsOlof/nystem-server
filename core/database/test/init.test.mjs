import test from "node:test";
import assert from "node:assert/strict";
import eventhandler from "../../core/client/eventhandler.js";
import memdb from "../client/memdb/index.js";
import storage from "../storage.js";

for (const memoryInited of [false, true])
  for (const storageInited of [false, true]) {
    test(`memory and storage can be replaced independently: ${memoryInited}/${storageInited}`, async () => {
      const addeventhandler = eventhandler();
      let storageCalls = 0;
      const app = { settings: {}, __dirname: "/unused", addeventhandler, database: addeventhandler({}, ["init"]) };
      memdb(app);
      await storage(app);
      app.database.on("initStorage", (query) => {
        if (query.inited) return;
        storageCalls++;
        return {
          ...query,
          inited: true,
          storage: { get: () => [{ _id: "one", title: "default storage" }], save() {}, delete() {} },
        };
      });
      app.database.on("initMemory", 900, (query) => {
        assert.equal(query.inited, false);
        if (!memoryInited) return;
        query.db.get = () => ({ data: { _id: "one", title: "replacement memory" } });
        query.collection.on("get", 1000, (data) => query.db.get(data));
        return { ...query, inited: true };
      });
      app.database.on("initStorage", 900, (query) => {
        assert.equal(query.inited, false);
        if (!storageInited) return;
        query.collection.on("init", 1000, () => {
          query.db.dbArray = [{ _id: "one", title: "replacement storage" }];
        });
        return { ...query, inited: true };
      });
      const { collection } = await app.database.init({
        contentType: { machinename: "example", storage: "data", item: [{ id: "title", type: "text" }] },
      });
      await collection.init();
      assert.equal(storageCalls, storageInited ? 0 : 1);
      assert.equal(
        (await collection.get({ id: "one" })).data.title,
        memoryInited ? "replacement memory" : storageInited ? "replacement storage" : "default storage",
      );
    });
  }
