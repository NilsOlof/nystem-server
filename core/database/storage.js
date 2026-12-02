import { platform } from "os";

export default async (app) => {
  const { dbPathWin, dbPathMac, dbPath } = app.settings;

  const dbFileBase =
    (platform() === "win32" && dbPathWin) ||
    (platform() === "darwin" && dbPathMac) ||
    dbPath ||
    `${app.__dirname}/data`;

  app.database.on("init", async ({ collection, db, contentType }) => {
    if (db.worker || contentType.storage === "memory") return;

    const dbFile = ["module"].includes(contentType.storage)
      ? `${app.__dirname}/module/${contentType.module}/db/${contentType.machinename}`
      : `${dbFileBase}/db/${contentType.machinename}db`;

    let storageName = contentType.storage;
    if ([storageName].flat()[0] === "rust") {
      console.error(`[database] Rust storage is not available for ${contentType.machinename}, using eventStorageFile`);
      storageName = "eventStorageFile";
    }

    const storage = app[storageName]
      ? app[storageName](dbFile, [], { collection, db, contentType })
      : app.debounceStorageFile(dbFile, []);
    db.storage = storage;

    collection.on("save", -900, async (query) => {
      if (!query.data) return;
      try {
        await storage.save(query.data);
      } catch (error) {
        return { ...query, data: false, error: error.message };
      }
    });
    collection.on("delete", -900, async (query) => {
      if (!query.data) return;
      try {
        await storage.delete(query.id);
      } catch (error) {
        return { ...query, data: false, error: error.message };
      }
    });
    collection.on("saveFile", () => storage.saveFile?.());

    collection.on("init", 1000, async (query) => {
      await storage.ready;
      const data = storage.get();
      if (data !== undefined) db.dbArray = data;
    });
  });
};
