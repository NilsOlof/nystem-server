export default async (app) => {
  const destination = `${app.__dirname}/web/public/manifest.json`;
  if (!app.fs.existsSync(destination.substring(0, destination.lastIndexOf("/")))) return;

  app.manifest = false;
  const paths = app.filePaths.filter((path) => {
    const [, , folder, file] = path.split("/");
    return folder === "html" && file === "manifest.json";
  });

  // eslint-disable-next-line no-restricted-syntax
  for (const path of paths) {
    const data = JSON.parse(await app.readFile(`${app.__dirname}/${path}`));
    if (!app.manifest) app.manifest = data;
    else
      Object.keys(data).forEach((key) => {
        app.manifest[key] =
          app.manifest[key] && typeof data[key] !== "string" ? Object.assign(data[key], app.manifest[key]) : data[key];
      });
  }

  await app.writeFileChanged(destination, JSON.stringify(app.manifest, null, "  "));
};
