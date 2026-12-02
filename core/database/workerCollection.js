import memdb from "./client/memdb/index.js";
import storage from "./storage.js";
import updates from "./updates.js";
import debounceStorageFile from "./debounceStorageFile.js";
import circulatingStorageFile from "./circulatingStorageFile.js";
import eventStorageFile from "./eventStorageFile.js";

export default async (app, { contentType }) => {
  const started = performance.now();
  app.database = app.addeventhandler({}, ["init"]);
  await eventStorageFile(app);
  await circulatingStorageFile(app);
  await debounceStorageFile(app);
  await storage(app);
  updates(app);
  memdb(app);
  const { collection } = await app.database.init({ contentType });
  await collection.init();
  for (const event of ["aggregate", "delete", "find", "get", "save", "saveFile", "search", "size", "updates"])
    app.on(event, (query) => collection[event](query));
  console.log(`Database ${contentType.machinename} ready in ${(performance.now() - started).toFixed(2)}ms`);
};
