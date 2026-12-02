import test, { mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import fsExtra from "fs-extra";
import waitInLine from "../../core/client/waitInLine.js";
import register from "../eventStorageFile.js";

mock.timers.enable({ apis: ["setInterval"] });

let onSnapshotWrite;
const { open } = fsPromises;
mock.method(fsPromises, "open", async (path, ...args) => {
  const handle = await open(path, ...args);
  if (!String(path).endsWith(".json.tmp")) return handle;
  const { writeFile } = handle;
  handle.writeFile = async (...writeArgs) => {
    await writeFile.apply(handle, writeArgs);
    const hook = onSnapshotWrite;
    onSnapshotWrite = undefined;
    hook?.();
  };
  return handle;
});
syncBuiltinESMExports();

const createStorage = async (dir) => {
  const app = { fs: fsExtra, settings: {}, waitInLine, on: () => {} };
  await register(app);
  const storage = app.eventStorageFile(`${dir}/db`);
  await storage.ready;
  return storage;
};

const settled = (dir) => waitInLine.waitInLine(`eventStorageFile${dir}/db`, () => undefined);

const createItems = (count, from = 0) => Array.from({ length: count }, (_, pos) => ({ _id: `id${from + pos}` }));
const ids = (data) => data.map(({ _id }) => _id).sort();

const createDir = async (t) => {
  const dir = await fsExtra.mkdtemp(`${os.tmpdir()}/eventStorageFile`);
  t.after(() => fsExtra.remove(dir));
  return dir;
};

test("full save writes every item and loads them back", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(25000));

  await storage.saveFile();

  assert.deepEqual(ids((await createStorage(dir)).get()), ids(createItems(25000)));
  assert.equal(await fsExtra.pathExists(`${dir}/db.json.tmp`), false);
});

test("appended saves and deletes are applied on load", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(10));
  await storage.saveFile();

  await storage.save({ _id: "id3", value: "changed" });
  await storage.save({ _id: "new" });
  await storage.delete("id5");
  await settled(dir);

  const data = (await createStorage(dir)).get();
  assert.deepEqual(ids(data), ids([...createItems(10).filter(({ _id }) => _id !== "id5"), { _id: "new" }]));
  assert.equal(data.find(({ _id }) => _id === "id3").value, "changed");
});

test("saves made during a full save are kept", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(25000));
  let during;
  onSnapshotWrite = () => {
    storage.get().push({ _id: "during" });
    during = storage.save({ _id: "during" });
  };

  await storage.saveFile();
  assert.ok(during, "the save ran while the snapshot was being written");
  await during;
  await settled(dir);

  assert.ok((await createStorage(dir)).get().some(({ _id }) => _id === "during"));
});

test("overlapping full saves run once and keep the file complete", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(25000));

  await Promise.all([storage.saveFile(), storage.saveFile()]);

  assert.deepEqual(ids((await createStorage(dir)).get()), ids(createItems(25000)));
});

test("updating an item during a full save keeps every other item", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(25000));
  let during;
  onSnapshotWrite = () => {
    const data = storage.get();
    const item = { _id: "id3", value: "changed" };
    data.splice(3, 1);
    data.push(item);
    during = storage.save(item);
  };

  await storage.saveFile();
  assert.ok(during, "the update ran while the snapshot was being written");
  await during;
  await settled(dir);

  const data = (await createStorage(dir)).get();
  assert.deepEqual(ids(data), ids(createItems(25000)));
  assert.equal(data.find(({ _id }) => _id === "id3").value, "changed");
});

test("deleting an item during a full save keeps every other item", async (t) => {
  const dir = await createDir(t);
  const storage = await createStorage(dir);
  storage.get().push(...createItems(25000));
  let during;
  onSnapshotWrite = () => {
    storage.get().splice(3, 1);
    during = storage.delete("id3");
  };

  await storage.saveFile();
  assert.ok(during, "the delete ran while the snapshot was being written");
  await during;
  await settled(dir);

  assert.deepEqual(ids((await createStorage(dir)).get()), ids(createItems(25000).filter(({ _id }) => _id !== "id3")));
});
