export default (app) => {
  if (app.settings.noClientCache) return;

  app.database.on("init", ({ collection, db, memdb }) => {
    if (collection.contentType.noClientCache) return;
    const id = `dbStorage${collection.contentType.machinename}`;
    if (!memdb) {
      let data = [];
      const save = () => app.storage.setItemDebounce({ id, value: db.getStorageData?.() ?? data, delay: 500 });

      collection.on("save", -1000, (query) => {
        if (!query.data) return;
        const position = data.findIndex(({ _id }) => _id === query.id);
        if (position !== -1) data.splice(position, 1);
        data.push(query.data);
        return save();
      });
      collection.on("delete", -1000, (query) => {
        if (!query.data) return;
        data = data.filter(({ _id }) => _id !== query.id);
        return save();
      });
      collection.on("saveStorage", -1000, save);

      collection.on("init", 1000, (query) =>
        app.storage.getItem({ id }).then(({ value }) => {
          data = value || [];
          return { ...query, storageData: data };
        }),
      );

      collection.on("clearCache", () => {
        data = [];
        return app.storage.setItemDebounce({ id, value: data, delay: 0 });
      });
      return;
    }

    // IDs as last successfully written. A record edited in place is written when a save or saveStorage event names its ID.
    let stored = new Set();
    let storedOrder = [];
    let dirty = new Set();
    let reset = false;
    let writing = Promise.resolve();
    let timer;
    const client = collection.contentType.storage === "client";
    const channel = client && new BroadcastChannel(id);
    let written = {};
    const expectedRemove = {};
    const changed = {};

    const save = () => {
      clearTimeout(timer);
      // Calculate changes after the previous write completes, including writes preceding a clear.
      writing = writing.then(async () => {
        const ids = dirty;
        const resetPending = reset;
        dirty = new Set();
        reset = false;
        const put = [];
        const remove = new Set();
        for (const _id of ids) {
          const item = db.dbIndex[_id];
          if (item) put.push(item);
          else if (stored.has(_id)) remove.add(_id);
        }
        if (resetPending) for (const _id of stored) if (!db.dbIndex[_id]) remove.add(_id);
        if (!put.length && !remove.size) return true;

        // Only ordering needs a collection scan; records come directly from the dirty IDs.
        const order = db.dbArray.map(({ _id }) => _id);
        const orderChanged =
          order.length !== storedOrder.length || order.some((_id, index) => _id !== storedOrder[index]);
        try {
          const snapshot = client && put.map((item) => [item._id, JSON.stringify(item)]);
          const { skipped } = await app.storage.setCollection({
            id,
            put,
            remove: [...remove],
            ...(client
              ? { expected: Object.fromEntries([...remove].map((_id) => [_id, expectedRemove[_id] ?? written[_id]])) }
              : {}),
            ...(orderChanged ? { order } : {}),
          });
          if (!skipped) {
            put.forEach((item) => stored.add(item._id));
            remove.forEach((_id) => stored.delete(_id));
            if (orderChanged) storedOrder = order;
            if (client) {
              written = { ...written, ...Object.fromEntries(snapshot) };
              remove.forEach((_id) => {
                delete written[_id];
                delete expectedRemove[_id];
              });
              channel.postMessage([...put.map((item) => item._id), ...remove]);
            }
            return true;
          }
        } catch (error) {
          console.error(`Storing ${id} failed`, error);
        }
        // Changes that were not written, like while storage is disabled for logged-out users, go with the next save.
        ids.forEach((_id) => dirty.add(_id));
        reset = reset || resetPending;
        return false;
      });
      return writing;
    };

    collection.on(["save", "delete", "saveStorage"], -1000, (query) => {
      if (query.error) return;
      if (query.id !== undefined) {
        dirty.add(query.id);
        changed[query.id] = (changed[query.id] || 0) + 1;
        if (query.expected) expectedRemove[query.id] = query.expected;
      }
      if (query.ids) query.ids.forEach((_id) => dirty.add(_id));
      reset = reset || query.cacheCleared;
      if (!dirty.size && !reset) return;
      clearTimeout(timer);
      if (client)
        return save().then((done) => {
          if (done) return;
          console.error(`database: Storing ${id} failed`);
          return { ...query, error: `Storing ${id} failed` };
        });
      timer = setTimeout(save, 500);
    });

    if (client)
      channel.onmessage = async ({ data: ids }) => {
        for (const _id of ids) {
          const version = changed[_id];
          const { value } = await app.storage.getRecord({ id, _id });
          if (changed[_id] !== version) continue;
          if (db.dbIndex[_id]) db.dbArray.splice(db.dbArray.indexOf(db.dbIndex[_id]), 1);
          delete db.dbIndex[_id];
          delete written[_id];
          stored.delete(_id);
          if (!value) continue;
          db.dbIndex[_id] = value;
          db.dbArray.push(value);
          written[_id] = JSON.stringify(value);
          stored.add(_id);
        }
        collection.event("update", { ids });
      };

    collection.on("get", 900, (query) =>
      query.stored
        ? app.storage.getRecord({ id, _id: query.id }).then(({ value }) => ({ ...query, data: value }))
        : undefined,
    );

    collection.on("init", 1000, (query) =>
      app.storage.getCollection({ id, unordered: client }).then(
        ({ value }) => {
          db.dbArray = value;
          if (client) written = Object.fromEntries(value.map((item) => [item._id, JSON.stringify(item)]));
          storedOrder = value.map(({ _id }) => _id);
          stored = new Set(storedOrder);
          return query;
        },
        // The collection still works from the server when local storage is unavailable.
        (error) => {
          console.error(`Loading ${id} failed`, error);
          return query;
        },
      ),
    );

    collection.on("clearCache", () => {
      db.dbArray = [];
      db.dbIndex = {};
      reset = true;
      return save();
    });
  });
};
