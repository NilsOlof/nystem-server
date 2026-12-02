import { spawn } from "child_process";
import os from "os";
// import init from "../core/init.js";
// import packageM from "../core/package.js";

let fs = await import("fs");

const nodePath = (name) => {
  const nodePath = process.env.NODE_PATH;
  if (!nodePath) return name;

  const { main } = JSON.parse(fs.readFileSync(`${nodePath}/${name}/package.json`));

  return `file://${process.env.NODE_PATH}/${name}/${main.replace("./", "")}`;
};

fs = (await import(nodePath("fs-extra"))).default;

const init = (await import("../core/init.js")).default;
const packageM = (await import("../core/package.js")).default;

const runCommand = (commandLine, cwd) =>
  new Promise((resolve) => {
    console.log("Running ", commandLine, "at", cwd);

    // eslint-disable-next-line prefer-const
    let [command, ...args] = commandLine.split(" ");

    if (os.platform() === "win32" && command === "pnpm") command = "pnpm.cmd";

    const opts = {
      cwd: cwd ? folder + cwd : null,
      stdio: [process.stdin, process.stdout, process.stderr],
      detached: false,
      shell: true,
    };

    const proc = spawn(command, args, opts);
    proc.on("exit", resolve);
  });

const dirname = process.env.NODE__DIRNAME || init.__dirname;
const folder = dirname.replace(/\\/g, "/");
const folderAsUnix = process.platform === "win32" ? folder.replace(/\//g, "\\") : folder;

const webinit = async () => {
  try {
    const app = init;

    if (app.fs.existsSync(`${app.__dirname}/web`)) {
      const webDirectory = fs.lstatSync(`${app.__dirname}/web`).isSymbolicLink()
        ? fs.realpathSync(`${app.__dirname}/web`)
        : `${app.__dirname}/web`;
      await fs.remove(webDirectory);
      await fs.ensureDir(webDirectory);
    }

    await runCommand("pnpm create vite@latest web --template react --no-interactive", "/");

    console.log("Init done, copying");
    await app.writeFileChanged(
      `${folderAsUnix}/web/vite.config.js`,
      fs
        .readFileSync(`${folderAsUnix}/core/file/vite.config.js`, "utf-8")
        .replace(
          '(readJson(new URL("../data/host.json", import.meta.url), {}).port || 8061) + 5000',
          String(app.settings.port + 5000),
        ),
    );
    await fs.copy(`${folderAsUnix}/core/file/vite.js`, `${folderAsUnix}/web/vite.nystem.js`);
    await fs.copy(`${folderAsUnix}/core/file/eslint.json`, `${folderAsUnix}/web/.eslintrc`);
    await fs.copy(`${folderAsUnix}/core/style/tailwind.config.js`, `${folderAsUnix}/web/tailwind.config.js`);
    await fs.remove(`${folderAsUnix}/web/src/assets`);
    await fs.unlink(`${folderAsUnix}/web/src/main.jsx`);
    await fs.unlink(`${folderAsUnix}/web/src/App.css`);
    console.log("Copy done, creating package.js");
    await packageM(app);

    await runCommand("pnpm install", "/web");

    console.log("");
    console.log("Init web done");
  } catch (e) {
    console.log("Error", e);
  }
};

webinit();

/*
rmdir /q/s web

@tailwind base;
@tailwind components;
@tailwind utilities;
*/
