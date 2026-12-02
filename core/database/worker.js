import { fileURLToPath } from "node:url";

export default (app) => {
  app.database.on("init", 1100, async ({ contentType, inited, executable, path }) => {
    if (inited) return;
    const { machinename } = contentType;
    const count = app.settings.processes?.database?.[machinename] ?? 0;
    if (!executable && (count === 0 || count === "rust")) return;
    const name = `database.${machinename}`;
    const { dbPath, dbPathMac, dbPathWin, spacelessDb, dbMaxStringLength, debug } = app.settings;
    if (count !== 1 && !executable) throw new Error(`Invalid database worker for ${machinename}: expected 0 or 1`);
    const { handled } = await app.event("processCreate", {
      name,
      module: fileURLToPath(new URL("./workerCollection.js", import.meta.url)),
      executable,
      count: 1,
      options: { contentType, path },
      settings: { client: {}, dbPath, dbPathMac, dbPathWin, spacelessDb, dbMaxStringLength, debug },
    });
    if (!handled) return;

    const collection = app.addeventhandler(
      { contentType },
      ["aggregate", "delete", "find", "get", "init", "save", "saveFile", "search", "size", "update", "updates"],
      `database ${machinename}`,
    );
    const request = async (event, query, signal) => {
      const { handled, result, error } = await app.event("processEvent", { name, event, query, signal });
      if (handled && !error) return result;
      const message = error || `Database worker unavailable: ${machinename}`;
      if (!signal?.aborted) console.error("process:", message);
      return { error: message, data: false };
    };

    for (const event of ["get", "find", "search"]) {
      collection.on(event, 1000, async (query) => {
        if (query.error || query.data === false || (event === "search" ? query.data !== undefined : query.data)) return;
        const serializable = Object.fromEntries(
          Object.entries(query).filter(([key, value]) => typeof value !== "function" && key !== "signal"),
        );
        return { ...query, ...(await request(event, serializable, query.signal)) };
      });
    }
    for (const event of ["aggregate", "size", "saveFile"]) {
      collection.on(event, (query) => request(event, query));
    }
    collection.on("updates", 1000, async (query) => {
      if (!contentType.staticContent && query.date)
        return { ...query, ...(await request("updates", { date: query.date })) };
    });

    collection.on("save", 2000, async (query) => {
      if (!query.data || query.error || query.oldData) return;
      const id = query.id || query.data._id;
      if (!id) return;
      const { data: oldData, error } = await request("get", { id });
      if (error) return { ...query, data: false, error };
      if (!oldData) return;
      if (query.fields) query.data = { ...structuredClone(oldData), ...query.data };
      return { ...query, oldData };
    });
    collection.on("save", 1000, (query) => {
      if (query.data) query.data._id = query.id = query.id || query.data._id || app.uuid();
    });
    collection.on("delete", 1000, async (query) => {
      if (query.data === false || query.error) return;
      const id = query.id || query.data?._id;
      const { data: oldData, error } = await request("get", { id });
      if (error) return { ...query, data: false, error };
      return { ...query, id, oldData, data: query.data || { _id: id } };
    });
    collection.on("save", -100, async (query) => {
      if (!query.data) return;
      const { data, error } = await request("save", { id: query.id, data: query.data });
      if (error) return { ...query, data: false, error };
      if (data) return { ...query, data };
    });
    collection.on("delete", -200, async (query) => {
      if (!query.data || !query.oldData) return;
      const { error } = await request("delete", { id: query.id });
      if (error) return { ...query, data: false, error };
    });

    collection.on("init", -1000, () => collection);
    return { collection, db: { worker: true }, contentType, inited: true, memdb: false };
  });
};
