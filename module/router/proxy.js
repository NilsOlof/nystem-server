import { Agent, createServer, request } from "node:http";

const getHost = (host = "") => host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

export default async (ev) => {
  const { routerPort = 80 } = await ev.event("settings");
  const routes = new Map();
  const retries = new WeakMap();

  const remove = (host) => {
    const route = routes.get(host);
    if (!route) return;
    route.agent.destroy();
    routes.delete(host);
  };

  const upstream = (req, { ip, port, agent }, proto) => {
    const headers = { ...req.headers };
    for (const [key, value] of Object.entries({
      for: req.socket.remoteAddress,
      port: req.headers.host?.match(/:(\d+)$/)?.[1] || "80",
      proto,
    }))
      headers[`x-forwarded-${key}`] = [req.headers[`x-forwarded-${key}`], value].filter(Boolean).join(",");
    headers["x-forwarded-host"] ||= req.headers.host;
    return request({ host: ip, port, agent, method: req.method, path: req.url, headers });
  };
  const statusHead = (status, { rawHeaders }) =>
    `${status}\r\n${rawHeaders.map((value, index) => (index % 2 ? `${value}\r\n` : `${value}: `)).join("")}\r\n`;

  const web = (req, res, route) => {
    const proxyReq = upstream(req, route, "http");
    proxyReq.setTimeout(30000, () =>
      proxyReq.destroy(Object.assign(new Error("Upstream timed out"), { code: "ETIMEDOUT" })),
    );
    const abort = () => {
      if (!res.writableFinished) proxyReq.destroy();
    };
    res.once("close", abort);
    proxyReq.once("close", () => res.off("close", abort));
    proxyReq.on("error", (error) => {
      if (!res.destroyed) route.error(error, req, res);
    });
    proxyReq.on("response", (proxyRes) => {
      const abort = () => {
        if (!proxyRes.complete) proxyRes.destroy();
      };
      res.once("close", abort);
      proxyRes.once("close", () => res.off("close", abort));
      proxyRes.once("error", (error) => route.error(error, req, res));
      proxyRes.once("aborted", () => res.destroy());
      res.writeHead(proxyRes.statusCode, proxyRes.statusMessage, proxyRes.rawHeaders);
      proxyRes.pipe(res);
    });
    req.pipe(proxyReq);
  };

  const ws = (req, socket, head, route) => {
    const proxyReq = upstream(req, route, "ws");
    socket.setTimeout(0);
    socket.setNoDelay(true);
    if (head.length) socket.unshift(head);
    const abort = () => proxyReq.destroy();
    socket.once("close", abort);
    proxyReq.once("close", () => socket.off("close", abort));
    proxyReq.setTimeout(30000, () => proxyReq.destroy(new Error("WebSocket upstream timed out")));
    proxyReq.on("error", (error) => route.error(error, req, socket));
    proxyReq.on("response", (proxyRes) => {
      socket.write(
        statusHead(`HTTP/${proxyRes.httpVersion} ${proxyRes.statusCode} ${proxyRes.statusMessage}`, proxyRes),
      );
      proxyRes.pipe(socket);
    });
    proxyReq.once("upgrade", (proxyRes, proxySocket, proxyHead) => {
      proxyReq.setTimeout(0);
      socket.off("close", abort);
      socket.once("close", () => proxySocket.destroy());
      proxySocket.once("close", () => socket.destroy());
      proxySocket.on("error", (error) => route.error(error, req, socket));
      if (proxyHead.length) proxySocket.unshift(proxyHead);
      socket.write(statusHead("HTTP/1.1 101 Switching Protocols", proxyRes));
      proxySocket.pipe(socket).pipe(proxySocket);
    });
    proxyReq.end();
  };

  const forward = (req, res) => {
    const host = getHost(req.headers.host);
    const route = routes.get(host);
    if (route) web(req, res, route);
    else {
      res.statusCode = host ? 404 : 400;
      res.end(host ? "Missing host " + host : "Missing Host header.");
    }
  };
  const proxyServer = createServer(forward);

  proxyServer.on("upgrade", (req, socket, head) => {
    const route = routes.get(getHost(req.headers.host));
    socket.on("error", (error) => {
      if (route) route.error(error, req, socket);
      else socket.destroy();
    });
    if (route) ws(req, socket, head, route);
    else socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });

  ev.on("router.add", ({ host = [], port, ip = "127.0.0.1" }) => {
    host = (Array.isArray(host) ? host : [host]).filter(Boolean);
    if (!host.length) return;
    port = Number(port);
    ip = ip || "127.0.0.1";
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid router upstream port");
    if (port === Number(routerPort) && ["127.0.0.1", "::1", "localhost"].includes(ip))
      throw new Error("Router upstream points back to the router");

    host.forEach((host) => {
      const route = routes.get(getHost(host));
      if (route?.ip === ip && route.port === port) return;
      remove(getHost(host));

      const agent = new Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 8 });
      const proxyError = (error, req, res) => {
        console.error(`${host} -> ${port} Down`);

        if (!res || res.destroyed || res.writableEnded) return;
        // Only replay reads, before sending any upstream response. Uploads and other
        // writes may already have reached the upstream and must never be repeated.
        if (
          res.writeHead &&
          !res.headersSent &&
          ["GET", "HEAD"].includes(req.method) &&
          !(Number(req.headers["content-length"]) > 0 || req.headers["transfer-encoding"]) &&
          ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPIPE"].includes(error.code)
        ) {
          let retry = retries.get(req);
          if (!retry) {
            retry = { started: Date.now(), attempt: 0, timer: undefined };
            retries.set(req, retry);
            res.once("close", () => {
              clearTimeout(retry.timer);
              retries.delete(req);
            });
          }
          if (Date.now() - retry.started < 30000) {
            clearTimeout(retry.timer);
            retry.timer = setTimeout(
              () => {
                if (!res.destroyed && !res.writableEnded) forward(req, res);
              },
              Math.min(5000, retry.attempt++ * 1000 || 300),
            );
            return;
          }
        }
        if (!res.writeHead || res.headersSent) res.destroy();
        else {
          res.statusCode = 502;
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Retry-After", "3");
          if (
            req.method === "GET" &&
            (req.headers["sec-fetch-dest"] === "document" || req.headers.accept?.includes("text/html"))
          ) {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Reconnecting…</title></head><body><p>Upstream unavailable. Retrying automatically…</p></body></html>',
            );
          } else res.end("Upstream unavailable.");
        }
      };
      routes.set(getHost(host), { ip, port, agent, error: proxyError });
      console.log(`[router] route added ${host} -> ${ip}:${port}`);
    });
  });

  ev.on("router.remove", ({ host = [] }) => {
    host = Array.isArray(host) ? host : [host];
    host.forEach((host) => remove(getHost(host)));
  });
  ev.on("router.clear", () => {
    for (const host of routes.keys()) remove(host);
  });

  proxyServer.on("error", (error) => {
    console.error("[router] listen error", { message: error.message, code: error.code });
  });
  await new Promise((resolve, reject) => {
    proxyServer.once("error", reject);
    proxyServer.listen(routerPort, () => {
      proxyServer.off("error", reject);
      console.log("[router] listening", { port: routerPort });
      resolve();
    });
  });
};
