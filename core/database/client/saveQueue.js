export default (app) => {
  if (app.settings.noClientCache) return;

  let writing = Promise.resolve();
  const write = (action) => (writing = writing.then(action));
  const clearDone = () =>
    write(async () => {
      const { data } = await app.database.saveQueue.search({ count: Infinity });
      for (const item of (data || []).filter((item) => item.doneAt < Date.now() - 600000))
        await app.database.saveQueue.delete({ id: item._id });
    });
  app.on("loaded", () => {
    clearDone();
    setInterval(clearDone, 60000);
  });

  app.database.on("init", ({ collection, contentType }) => {
    if (contentType.storage === "client" || contentType.noClientCache) return;
    const { machinename } = contentType;

    const add = async (query, data = query.data) => {
      if (!query.offline || !query.id || !data || query.error) return;
      const { error } = await write(() =>
        app.database.saveQueue.save({
          data: {
            _id: `${machinename}:${query.id}`,
            _crdate: Date.now(),
            contentType: machinename,
            data: JSON.parse(JSON.stringify(data)),
            path: `${window.location.pathname}${window.location.search}`,
          },
        }),
      );
      if (error) return { ...query, error };
    };
    collection.on("save", -1000, (query) => add(query));
    collection.on("delete", -1000, (query) =>
      query.data && !query.error
        ? add(query, { _id: query.id, _chdate: query.oldData?._chdate, deleted: true })
        : undefined,
    );

    collection.on("updates", 500, async (query) => {
      const { data } = await app.database.saveQueue.search({
        filter: { contentType: machinename, __exact: true },
        count: Infinity,
      });
      const queued = (data || []).filter((item) => !item.doneAt);
      if (!queued.length) return { ...query, saveQueueAck: undefined };
      // A new offline record may not have a cursor yet. Still send its queued save.
      return {
        ...query,
        saveQueue: Object.fromEntries(queued.map((item) => [item.data._id, item.data])),
        date: query.date || 1,
        saveQueueAck: undefined,
      };
    });
    collection.on("updates", -500, async (query) => {
      if (query.offline || !query.saveQueueAck) return;
      await write(async () => {
        for (const [id, data] of Object.entries(query.saveQueueAck)) {
          const { data: queued } = await app.database.saveQueue.get({ id: `${machinename}:${id}` });
          // The same ID can have a newer local save while its previous value is in flight.
          if (JSON.stringify(queued?.data) !== JSON.stringify(data)) continue;
          await app.database.saveQueue.delete({
            id: `${machinename}:${id}`,
            expected: JSON.stringify({
              _id: `${machinename}:${id}`,
              _crdate: queued._crdate,
              contentType: machinename,
              data,
              path: queued.path,
            }),
          });
          await app.database.saveQueue.save({
            data: {
              _id: `${machinename}:${id}:done`,
              _crdate: queued._crdate,
              contentType: machinename,
              data: { name: data.name, deleted: data.deleted },
              path: queued.path,
              doneAt: Date.now(),
            },
          });
        }
      });
    });
  });
};
