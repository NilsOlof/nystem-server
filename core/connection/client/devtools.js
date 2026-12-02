export default (app) => {
  const listners = {};

  app.on("init", async () => {
    window.addEventListener("message", async ({ data }) => {
      if (data?.nystem !== "to") return;

      let target = data.path ? data.path.split(".").reduce((target, part) => target?.[part], app) : app;
      if (
        (data.on && typeof target?.on !== "function") ||
        (data.off && typeof target?.off !== "function") ||
        (data.event && typeof target?.event !== "function")
      ) {
        window.postMessage(
          { ...data, error: `DevTools target unavailable: ${data.path || "app"}`, nystem: "from" },
          "*",
        );
        return;
      }
      if (data.on) {
        const listnerId = app.uuid();

        const ev = (query) => {
          if (["save", "login"].includes(data.on) && !app.settings.debug) return;

          window.postMessage({ ...data, listnerId, query, nystem: "from" }, "*");
        };

        listners[listnerId] = ev;
        target.on(data.on, data.prio || 0, ev);
        target = { listnerId };
      }
      if (data.off) {
        target.off(data.off, listners[data.listnerId]);
        target = data;
      }

      if (data.event) target = await target.event(data.event, data);
      else target = { data: target };

      window.postMessage({ ...data, ...target, nystem: "from" }, "*");
    });

    window.postMessage({ init: true, nystem: "from" }, "*");
  });
};
