import { randomBytes } from "node:crypto";

const cookieName = "requesttoken";
const maxIdle = 1000 * 60 * 60 * 24;
const maxTokens = 10000;
const maxTabs = 20;

export default (app) => {
  app.on("start", (app) => {
    const reqs = {};
    // Random secret token in the cookie, mapped to the request id here so a client can't pick one
    const tokens = {};
    const queues = {};
    const cancelPolls = new Map();

    const maxSizeAnonymous = app.settings.maxMessageSizeAnonymous || 1024 * 1024;
    const maxSizeLoggedIn = app.settings.maxMessageSize || 512 * 1024 * 1024;

    setInterval(
      () => {
        const limit = Date.now() - maxIdle;
        Object.keys(tokens).forEach((token) => {
          if (tokens[token].used >= limit) return;
          delete queues[tokens[token].requestId];
          delete tokens[token];
        });
      },
      1000 * 60 * 60,
    );

    const readToken = (cookie = "") => {
      const item = cookie
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${cookieName}=`));
      const token = item?.substring(cookieName.length + 1);
      return token && tokens[token] ? token : undefined;
    };

    const pruneTabs = (tabs) => {
      for (const [tab, queue] of tabs) if (!queue.wake && Date.now() - queue.received > 60000) tabs.delete(tab);
    };

    app.connection.on("emit", (data) => {
      const tabs = queues[data.id];
      if (!tabs) return;
      pruneTabs(tabs);
      if (!tabs.size) return;
      for (const queue of tabs.values()) {
        if (queue.messages.length >= 1000) queue.messages.shift();
        queue.messages.push(data);
        queue.wake?.();
      }
      return { ...data, missing: false };
    });

    app.file.on("response", ({ id, close, abort }) => {
      if (close || abort) cancelPolls.get(id)?.();
    });

    app.file.on("post", async ({ id, url = "", headers }) => {
      if (!url.startsWith("/httpsfallback")) return;
      reqs[id] = { body: "", token: readToken(headers?.cookie), headers };
    });

    app.file.on("post", async ({ id, data, closed, abort }) => {
      const req = reqs[id];
      if (req === undefined) return;
      if (abort) {
        delete reqs[id];
        return;
      }

      if (data) {
        req.body += data.toString();
        if (req.body.length > (req.token ? maxSizeLoggedIn : maxSizeAnonymous)) {
          delete reqs[id];
          app.file.event("response", { id, data: "{}", statusCode: 413, closed: true });
          return;
        }
      }

      if (!closed) return;
      delete reqs[id];

      let event;
      try {
        event = JSON.parse(req.body);
      } catch (e) {
        event = undefined;
      }

      const headers = {};
      let token = tokens[req.token] && req.token;
      if ((req.body === "{}" || ["login", "receive"].includes(event?.type)) && !token) {
        const active = Object.keys(tokens);
        if (active.length >= maxTokens) {
          const anonymous = active.filter((key) => !tokens[key].loggedIn);
          const oldest = (anonymous.length ? anonymous : active).reduce((a, b) =>
            tokens[a].used <= tokens[b].used ? a : b,
          );
          delete queues[tokens[oldest].requestId];
          delete tokens[oldest];
        }
        token = randomBytes(32).toString("hex");
        tokens[token] = { requestId: id };
        queues[id] = new Map();
        const secure = app.settings.client.secure || req.headers?.["x-forwarded-proto"] === "https";
        headers["Set-Cookie"] = `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
      }
      if (token) tokens[token].used = Date.now();

      if (req.body === "{}") {
        app.file.event("response", { id, headers, data: "{}", closed: true });
        return;
      }

      if (event?.type === "receive") {
        const tabs = queues[tokens[token].requestId];
        const tab = String(event.tab);
        pruneTabs(tabs);
        if (!tabs.has(tab)) {
          if (tabs.size >= maxTabs) {
            const timer = setTimeout(() => {
              cancelPolls.delete(id);
              app.file.event("response", {
                id,
                headers,
                data: JSON.stringify({ type: "receive", error: "Too many tabs" }),
                statusCode: 429,
                closed: true,
              });
            }, 25000);
            cancelPolls.set(id, () => {
              clearTimeout(timer);
              cancelPolls.delete(id);
            });
            return;
          }
          tabs.set(tab, { messages: [] });
        }
        const queue = tabs.get(tab);
        if (event.tab !== undefined) queue.wake?.();
        const respond = () => {
          cancelPolls.get(id)?.();
          queue.received = Date.now();
          const messages = queue.messages.splice(0);
          app.file.event("response", {
            id,
            headers,
            data: JSON.stringify({ type: "receive", messages }),
            closed: true,
          });
        };
        if (!queue.received || queue.messages.length) respond();
        else {
          queue.received = Date.now();
          const timer = setTimeout(respond, 25000);
          queue.wake = respond;
          cancelPolls.set(id, () => {
            clearTimeout(timer);
            if (queue.wake === respond) queue.wake = undefined;
            cancelPolls.delete(id);
          });
        }
        return;
      }

      const query = app.connection.fromClient(event, token ? tokens[token].requestId : id);
      if (!query) {
        app.file.event("response", { id, data: "{}", statusCode: 400, closed: true });
        return;
      }
      const result = await app.connection.event(query.type, query);
      if (query.type === "logout" && tokens[token]) {
        delete queues[tokens[token].requestId];
        delete tokens[token];
      } else if (["login", "loginToken"].includes(query.type) && tokens[token]) {
        const { session } = await app.session.add({ id: tokens[token].requestId });
        tokens[token].loggedIn = !!session;
      }

      app.file.event("response", { id, headers, data: JSON.stringify(result), closed: true });
    });
  });
};
