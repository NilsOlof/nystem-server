import compileComponents from "../components/compile.js";
import createManifest from "../file/manifest.js";
import createHtml from "../file/htmlFolder.js";

export default async (app) => {
  const { fs, __dirname: root } = app;
  app.filePaths = app.pathFinder(root);
  const destination = `${root}/web/src`;
  await fs.ensureDir(destination);

  for (const path of app.filePaths) {
    const section = path.split("/")[2];
    if (!["client", "component"].includes(section)) continue;
    const target = section === "component" ? path.replace(/\.js$/, ".tsx") : path;
    await fs.copy(`${root}/${path}`, `${destination}/${target}`);
  }

  await fs.copy(`${root}/core/core/client/entry.js`, `${destination}/index.js`);
  const scripts = app.filePaths.filter((path) => {
    const parts = path.split("/");
    return parts.length === 4 && parts[2] === "client" && parts[3] === "index.js";
  });
  await fs.outputFile(
    `${destination}/indexScripts.js`,
    `${scripts.map((path, index) => `import script${index} from './${path}';`).join("\n")}\n` +
      `export default function(app) {\n${scripts.map((_, index) => `  script${index}(app);`).join("\n")}\n}\n`,
  );
  await fs.outputJson(`${destination}/settings.json`, { debug: app.settings.debug, ...app.settings.client });
  const icons = `${root}/files/icons.json`;
  if (fs.existsSync(icons)) await fs.copy(icons, `${destination}/icons.json`);
  else await fs.outputJson(`${destination}/icons.json`, {});

  const fields = {};
  for (const path of app.filePaths) {
    const match = path.match(/(core|module)\/[^/]+\/component\/([^/]+)\/([^/]+)\.json$/i);
    if (!match) continue;
    const definition = await fs.readJson(`${root}/${path}`);
    const names = (definition.item || [])
      .filter((item) => ["viewCreator", "dynamicField", "dropReference"].includes(item.type))
      .map((item) => item.id);
    const format = match[3];
    fields[`${match[2]}${format[0].toUpperCase()}${format.slice(1)}`] = names.length ? names : false;
  }
  await fs.outputJson(`${destination}/viewCreatorFields.json`, fields);

  compileComponents(app);
  await app.event("getComponents");

  await fs.ensureDir(`${root}/web/public`);
  await createManifest(app);
  await createHtml({
    ...app,
    readFile: (path) => fs.readFile(path.startsWith(root) ? path : `${root}/${path}`, "utf8"),
  });
};
