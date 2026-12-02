import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs-extra";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import eventhandler from "../../core/client/eventhandler.js";
import debounceStorageFile from "../debounceStorageFile.js";
import storage from "../storage.js";
import session from "../../session/session.js";

test("session storage persists and reloads through initStorage without app factories", async () => {
  const directory = await fs.mkdtemp(`${tmpdir()}/nystem-session-storage-`);
  await fs.ensureDir(`${directory}/data/db`);
  const setup = async () => {
    const addeventhandler = eventhandler();
    const app = addeventhandler({
      __dirname: directory,
      settings: { sessionTimeout: -1 },
      fs,
      uuid: randomUUID,
      addeventhandler,
      database: addeventhandler(),
      connection: addeventhandler(),
    });
    await debounceStorageFile(app);
    await storage(app);
    await session(app);
    await app.event("init");
    assert.equal(Object.hasOwn(app, "debounceStorageFile"), false);
    return app;
  };
  let app;
  try {
    app = await setup();
    const login = await app.session.login({ id: "first", type: "login", user: { _id: "one", role: "super" } });
    await app.event("exit");
    assert.equal((await fs.readJson(`${directory}/data/db/sessionStore.json`))[login.sessionid]._id, "one");
    app = await setup();
    const resumed = await app.connection.event("login", { id: "second", sessionid: login.sessionid });
    assert.equal(resumed.user._id, "one");
    assert.equal(resumed.user.role, "super");
  } finally {
    if (app) await app.event("exit");
    await fs.remove(directory);
  }
});
