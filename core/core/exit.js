const formatBytes = (a, b = 2) => {
  if (a === 0) return "0 Bytes";
  const c = b < 0 ? 0 : b;
  const d = Math.floor(Math.log(a) / Math.log(1024));
  // eslint-disable-next-line no-restricted-properties
  return `${parseFloat((a / Math.pow(1024, d)).toFixed(c))} ${
    ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"][d]
  }`;
};

export default (app) => {
  let exiting;
  const exit = () => (exiting ??= app.event("exit"));

  process.stdin.resume();
  process.stdin.on("data", async (data) => {
    if (data.toString() !== "exit") return;
    exit();
  });

  app.on("exit", -10000, async () => {
    await app.delay(1000);
    exitRouter();
  });

  process.on("unhandledRejection", (reason) => {
    const { name, message } = reason instanceof Error ? reason : {};
    const stack = reason?.stack || message || String(reason ?? "Unknown error");
    console.log(`💥 Rejection ${stack.toString().replace(/\n/g, "")}`);
    app.event("unhandledRejection", { name: name || typeof reason, stack, message: message || stack });
  });

  let prg = "";
  const updateData = () => {
    prg = Object.entries(process.memoryUsage())
      .map(([key, val]) => `${key} ${formatBytes(val)}`)
      .join(", ");
  };

  setInterval(updateData, 60000);
  updateData();

  function exitRouter() {
    updateData();
    process.stdout.write(`Process exit ${new Date().toLocaleString("sv-SE")}, ${prg}\n`, () => process.exit(0));
  }

  [`SIGINT`, `SIGTERM`].forEach((eventType) => process.on(eventType, exit));
  [`SIGUSR1`, `SIGUSR2`].forEach((eventType) => process.on(eventType, exitRouter));

  process.on(`uncaughtException`, (e) => {
    console.log(`💥 Exception ${e.stack.toString().replace(/\n/g, "")}`);
    app.event("uncaughtException", e);
  });

  app.on("start", () => {
    app.connection.on("exitserver", async (query) => {
      app.session.add(query);
      if (query.session?.role !== "super") return;

      const { exitservertoken } = app.settings;
      if (exitservertoken && exitservertoken !== query.value.name) return;

      console.log("Exitserver event");
      exit();
    });
  });
};
