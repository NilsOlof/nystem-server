export default (app) => {
  const { fs } = app;

  const readAndCopy = (path, unlink) => {
    let dest = `${app.__dirname}/web/src/${path}`;
    if (dest.endsWith(".js")) dest = dest.replace(/\.js$/, ".tsx");

    if (unlink === true) return app.fs.unlink(dest);
    return app.writeFileChanged(dest, fs.readFile(`${app.__dirname}/${path}`, "utf8"));
  };
  app.on("start", async () => {
    await Promise.all(
      app.filePaths.filter((path) => path.split("/")[2] === "component").map((path) => readAndCopy(path)),
    );
  });

  app.on("debugModeFileChange", ({ path, type }) => {
    const pathSplit = path.split("/");
    if (pathSplit[3] !== "component") return;

    readAndCopy(path, type === "unlink");
  });
};
