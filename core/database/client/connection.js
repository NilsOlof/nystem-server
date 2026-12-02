export default (app) => {
  let connected = false;
  let updating = Promise.resolve();
  const runUpdates = (collection) => {
    updating = updating.then(() => collection.updates());
    return updating;
  };
  const collections = [];

  app.on("init", () => {
    ({ connected } = app.connection);
    app.connection.on("connection", async (query) => {
      const reconnect = !connected && query.connected;
      ({ connected } = query);
      if (!connected) return;
      if (app.settings.clearDbOnConnect && reconnect) await app.database.clearCache();
      collections.forEach(runUpdates);
    });
  });

  app.database.on("init", ({ collection, contentType }) => {
    if (contentType.storage === "client") {
      collection.on(["save", "delete", "update"], 2700, (query) => ({ ...query, offline: true }));
      return;
    }
    const send = (action, query) =>
      app.connection
        .emit({ type: "database", action, contentType: contentType.machinename, query })
        .then((event) =>
          event.offline
            ? { ...query, offline: true }
            : event.error
              ? { ...query, data: undefined, error: event.error }
              : event.query,
        );

    ["find", "get", "size"].forEach((event) => {
      collection.on(event, 900, (query) =>
        query.data ? undefined : !connected ? { ...query, offline: true } : send(event, query),
      );
    });

    collection.on("delete", 2700, (query) => (!connected ? { ...query, offline: true } : send("delete", query)));

    collection.on("save", 2700, async (query) => {
      const result = connected ? await send("save", query) : { ...query, offline: true };
      if (result.offline && contentType.noClientCache) {
        result.data = false;
        result.error = "This item can only be updated while connected.";
      }
      return result;
    });

    let offlineSearch = false;
    collection.on("search", 1700, (query) => {
      if (query.inCache) return;
      if (connected) return send("search", query);
      offlineSearch = true;
      return { ...query, offline: true };
    });

    collection.on(
      "updates",
      (query) => query.date && (connected ? send("updates", query) : { ...query, offline: true }),
    );
    collection.on("update", 200, (query) => ({ ...query, offline: !connected }));

    app.connection.on("database", (event) => {
      if (event.contentType !== contentType.machinename || !["update"].includes(event.action)) return;

      collection[event.action](event.query);
    });

    app.connection.on("connection", ({ connected }) => {
      if (!connected || !offlineSearch) return;
      offlineSearch = false;
      collection.update({ ids: [] });
    });

    collections.push(collection);
    collection.on("init", -100, () => {
      if (app.connection.connected) runUpdates(collection);
    });
  });
};
