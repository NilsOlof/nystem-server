import { createHash, timingSafeEqual } from "node:crypto";

export default (app) => {
  const { domain, secure } = app.settings.client;
  if (!domain) return;

  const origin = new URL(`http${secure ? "s" : ""}://${domain}`).origin;
  const localConnections = new Map();
  const browserLogin = Symbol();
  let pending;

  app.connection.on("connect", ({ id, req }) => {
    if (["127.0.0.1", "::1"].includes(app.connection.ip(id))) localConnections.set(id, req.headers.origin);
  });
  app.connection.on("disconnect", (id) => {
    localConnections.delete(id);
  });

  app.connection.on("devLoginCode", async ({ id, type, callbackClient, codeHash }) => {
    const { session } = await app.session.add({ id });
    if (
      !localConnections.has(id) ||
      localConnections.get(id) ||
      session?.contentType !== "adminUser" ||
      session.role !== "super" ||
      typeof codeHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(codeHash)
    )
      return { type, callbackClient, error: "access" };

    const { data } = await app.database.adminUser.get({ id: session._id, session });
    if (data?.role !== "super" || !data.login?.startsWith("codex-")) return { type, callbackClient, error: "access" };

    pending = {
      login: data.login,
      userId: data._id,
      sessionid: session.sessionid,
      codeHash: Buffer.from(codeHash, "hex"),
      expires: Date.now() + 60000,
    };
    return { type, callbackClient, login: data.login, origin };
  });

  app.connection.on("login", 1000, ({ id, data }) => {
    if (
      localConnections.get(id) === origin &&
      typeof data?.password === "string" &&
      /^dev-[0-9a-f]{32}$/.test(data.password)
    )
      data[browserLogin] = true;
  });

  app.on("start", () => {
    app.database.adminUser?.on("checkPassword", -10, async (query) => {
      if (
        !query[browserLogin] ||
        !pending ||
        pending.expires <= Date.now() ||
        pending.login !== query.login ||
        !timingSafeEqual(pending.codeHash, createHash("sha256").update(query.password).digest())
      )
        return;

      const { userId, sessionid } = pending;
      pending = undefined;
      const { session } = await app.session.add({ sessionid });
      if (session?._id !== userId || session.role !== "super") return;

      const { data } = await app.database.adminUser.get({ id: userId, session });
      if (data?.role !== "super" || data.login !== query.login) return;
      query.user = data;
      delete query.password;
      delete query.error;
    });
  });
};
