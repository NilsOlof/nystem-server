export default (app) => {
  const url = new URL(
    "/httpsfallback",
    window.location.protocol === "chrome-extension:"
      ? `http${app.settings.secure ? "s" : ""}://${app.settings.domain}`
      : window.location.origin,
  ).href;
  const tab = app.uuid();
  let state = "notconnected";
  let receiving = false;
  let admitted = false;

  const onEmit = async (body) => {
    try {
      const response = await fetch(url, {
        method: "post",
        credentials: "include",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      return await response.json();
    } catch (error) {
      app.event("clientLog", { message: "Fallback request failed", type: body.type, error: error.message });
      if (state === "fallback") {
        state = "notconnected";
        app.connection.off("emit", onEmit);
        app.connection.event("connection", { connected: false, fallback: true });
      }
      return { type: body.type, error: "Connection lost", offline: true };
    }
  };

  const receive = async () => {
    if (receiving) return;
    receiving = true;
    while (state === "fallback") {
      try {
        const response = await fetch(url, {
          method: "post",
          credentials: "include",
          body: JSON.stringify({ type: "receive", tab }),
          signal: AbortSignal.timeout(35000),
        });
        if (response.status === 429) {
          if (state === "fallback" && admitted) {
            admitted = false;
            app.event("clientLog", { message: "Fallback tab limit reached" });
            app.connection.off("emit", onEmit);
            app.connection.event("connection", { connected: false, fallback: true });
          }
          continue;
        }
        if (!response.ok) throw new Error(`Fallback receive status ${response.status}`);
        const { messages } = await response.json();
        if (!Array.isArray(messages)) throw new Error("Invalid fallback receive response");
        if (state === "fallback" && !admitted) {
          admitted = true;
          app.connection.on("emit", onEmit);
          app.connection.event("connection", { connected: true, fallback: true });
        }
        for (const message of messages) app.connection.event(message.type, message);
      } catch (error) {
        app.event("clientLog", { message: "Fallback receive failed", error: error.message });
        if (state === "fallback") {
          state = "notconnected";
          app.connection.off("emit", onEmit);
          app.connection.event("connection", { connected: false, fallback: true });
        }
      }
    }
    receiving = false;
  };

  app.connection.on("connection", 60, ({ connected, fallback }) => {
    if (fallback) return;
    if (!connected) {
      if (state === "connected") state = "notconnected";
      return;
    }

    if (state === "fallback") app.connection.off("emit", onEmit);
    state = "connected";
  });

  app.connection.on("error", async () => {
    if (state !== "notconnected") return;
    state = "probing";
    app.event("clientLog", { message: "Trying HTTPS fallback" });

    const available = await fetch(url, {
      method: "post",
      credentials: "include",
      body: "{}",
      signal: AbortSignal.timeout(10000),
    })
      .then(async (response) => (await response.text()) === "{}")
      .catch(() => false);

    if (state !== "probing") return;
    if (!available) {
      state = "notconnected";
      return app.event("clientLog", { message: "HTTPS fallback unavailable" });
    }

    state = "fallback";
    admitted = false;
    receive();
  });
};
