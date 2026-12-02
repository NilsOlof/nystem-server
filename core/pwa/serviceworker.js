const regExpVersion = /assets\/(?:index|main)-([0-9a-z-_]+)\.js/im;

export default (app) => {
  app.on("start", () => {
    let appVersion = false;

    app.connection.on("getAppVersion", async (query) => {
      if (!appVersion && app.settings.port && !app.settings.debug) {
        const html = await app.fs.readFile(`${app.__dirname}/build/index.html`, "utf8");
        [, appVersion] = regExpVersion.exec(html) || [];
      }

      return { appVersion, ...query };
    });
  });
};
