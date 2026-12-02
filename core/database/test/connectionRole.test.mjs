import assert from "node:assert/strict";
import { test } from "node:test";
import eventhandler from "../../core/client/eventhandler.js";
import connection from "../connection.js";

test("database requests use the authenticated role instead of a caller-supplied role", async () => {
  const events = eventhandler();
  const app = {
    database: events({}, ["init"]),
    connection: events({}, ["database", "disconnect", "emit"]),
    session: {
      add: async (query) => {
        query.session = query.id === "authenticated" ? { role: "config" } : undefined;
        return query;
      },
    },
  };
  connection(app);
  const collection = events({ contentType: { machinename: "image" } }, ["search"]);
  collection.on("search", (query) => ({ ...query, data: [] }));
  await app.database.init({ collection });

  const anonymous = await app.connection.database({
    id: "anonymous",
    contentType: "image",
    action: "search",
    query: { role: "super" },
  });
  const authenticated = await app.connection.database({
    id: "authenticated",
    contentType: "image",
    action: "search",
    query: { role: "super" },
  });
  assert.equal(anonymous.query.role, undefined);
  assert.equal(authenticated.query.role, "config");
});
