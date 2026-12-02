import app from "nystem";
import indexScripts from "./indexScripts";

Promise.resolve()
  .then(() => indexScripts(app))
  .then(() => app.event("init"))
  .then(() => app.event("start"))
  .catch(async (error) => {
    await app.event("pageLoading", { error: true });
    console.error("App startup failed", error);
  });
