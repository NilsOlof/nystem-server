export default (app) => {
  const { fs } = app;

  function generate(filename, destination, packages) {
    if (!fs.existsSync(destination)) return;

    packages = [
      ...app.filePaths
        .filter((path) => {
          const pathpart = path.split("/");
          return pathpart.length === 3 && pathpart[2] === filename;
        })
        .map((path) => app.readFile(`${app.__dirname}/${path}`)),
      ...(packages || []),
    ];

    return Promise.all(packages).then((packages) => {
      const packagejson = packages
        .map((data) => (typeof data === "string" ? JSON.parse(data) : data))
        .reduce((prev, data) => {
          if (!prev) return data;
          Object.keys(data).forEach((key) => {
            prev[key] = prev[key] && typeof data[key] !== "string" ? Object.assign(data[key], prev[key]) : data[key];
          });
          return prev;
        }, false);

      if (filename === "package.json" && packagejson) {
        packagejson.dependencies = packagejson.dependencies || {};
        if (app.settings.ffmpeg) packagejson.dependencies["ffmpeg-static"] = "^5.3.0";
        else delete packagejson.dependencies["ffmpeg-static"];
      }

      return app.writeFileChanged(`${destination}/package.json`, JSON.stringify(packagejson, null, "  "));
    });
  }

  const basePackage = generate("package.json", app.__dirname);

  const webPackage = fs.existsSync(`${app.__dirname}/web`)
    ? generate("package.web.json", `${app.__dirname}/web`, [app.readFile(`${app.__dirname}/web/package.json`)])
    : undefined;

  app.packages = { generate };
  return Promise.all([basePackage, webPackage]);
};
