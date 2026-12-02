import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const emptyGroups = () => ({ main: [], pages: [], admin: [] });
const groupForUrl = (url) => (url === "/" ? "main" : url.startsWith("/admin") ? "admin" : "pages");

export default () => {
  let fileName;
  let componentGroups = emptyGroups();
  let serve = false;

  const save = () => {
    writeFileSync(`${fileName}.tmp`, `${JSON.stringify(componentGroups, null, 2)}\n`);
    renameSync(`${fileName}.tmp`, fileName);
  };

  return {
    name: "nystem-component-loads",
    configResolved(config) {
      serve = config.command === "serve";
      fileName = join(config.root, "component-groups.json");
      if (existsSync(fileName))
        try {
          componentGroups = { ...componentGroups, ...JSON.parse(readFileSync(fileName, "utf8")) };
        } catch (error) {
          console.error(`Could not read ${fileName}`, error);
        }
    },
    configureServer(server) {
      server.watcher.unwatch([fileName, `${fileName}.tmp`]);
      if (existsSync(fileName))
        try {
          componentGroups = { ...componentGroups, ...JSON.parse(readFileSync(fileName, "utf8")) };
          const main = new Set(componentGroups.main);
          componentGroups.pages = componentGroups.pages.filter((path) => !main.has(path));
          componentGroups.admin = componentGroups.admin.filter((path) => !main.has(path));
          save();
        } catch (error) {
          console.error(`Could not read ${fileName}`, error);
        }
      else save();

      server.ws.on("nystem:component-load", ({ path, url }) => {
        const group = groupForUrl(url);
        if (!existsSync(fileName)) save();
        if (group !== "main" && componentGroups.main.includes(path)) return;
        if (componentGroups[group].includes(path)) return;

        componentGroups[group].push(path);
        componentGroups[group].sort();
        if (group === "main") {
          componentGroups.pages = componentGroups.pages.filter((item) => item !== path);
          componentGroups.admin = componentGroups.admin.filter((item) => item !== path);
        }
        save();
      });
    },
    handleHotUpdate({ file, server }) {
      if (!/\/web\/src\/(core|module)\/[^/]+\/client\//.test(file.replaceAll("\\", "/"))) return;
      server.ws.send({ type: "full-reload" });
      return [];
    },
    transform(code, id) {
      const path = id.split("?", 1)[0].replaceAll("\\", "/").split("/web/src/")[1];
      if (path === "components.js")
        return {
          code: code.replace(
            /const (\w+) = lazy\(\(\) => import\("(\.\/[^\"]+\.js)"\)\);/g,
            (statement, name, importPath) =>
              componentGroups.main.includes(importPath.slice(2).replace(/\.js$/, ".tsx"))
                ? `import ${name} from "${importPath}";`
                : statement,
          ),
          map: null,
        };
      if (!serve || !path || !path.includes("/component/") || !path.endsWith(".tsx")) return;
      return {
        code: `${code}\nif (import.meta.hot) import.meta.hot.send("nystem:component-load", { path: ${JSON.stringify(path)}, url: window.location.pathname + window.location.search });`,
        map: null,
      };
    },
  };
};
