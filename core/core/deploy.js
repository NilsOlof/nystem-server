import * as url from "url";
import { exec, spawn } from "child_process";
import os from "os";

let fs = await import("fs");

const nodePath = (name) => {
  const nodePath = process.env.NODE_PATH;
  if (!nodePath) return name;

  const { main } = JSON.parse(fs.readFileSync(`${nodePath}/${name}/package.json`));

  return `file://${process.env.NODE_PATH}/${name}/${main.replace("./", "")}`;
};

fs = (await import(nodePath("fs-extra"))).default;
const __filename = url.fileURLToPath(import.meta.url);
const __dirname = url.fileURLToPath(new URL(".", import.meta.url));

const addPreload = (html) => {
  let out = "";
  const files = /<(link|script)[^>]+"(\/static\/(css|js)[^"]+)/gim;
  let match = files.exec(html);
  while (match != null) {
    const [, type, src] = match;
    out += `<link rel="preload" href="${src}" as="${type === "link" ? "style" : "script"}">`;
    match = files.exec(html);
  }
  return html.replace("<head>", `<head>${out}`);
};

const runCommandExec = (command, env = {}) =>
  new Promise((resolve, reject) =>
    exec(command, { env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout + stderr);
      console.error(`Command failed: ${command}`);
      if (stdout || stderr) console.error([stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join("\n"));
      reject(Object.assign(error, { stdout, stderr }));
    }),
  );

const runCommand = (commandLine, cwd) =>
  new Promise((resolve, reject) => {
    let [command, ...args] = commandLine.split(" ");
    if (os.platform() === "win32" && command === "pnpm") command = "pnpm.cmd";

    const opts = {
      cwd: cwd ? folder + cwd : null,
      stdio: [process.stdin, process.stdout, process.stderr],
      detached: false,
      shell: true,
    };

    const proc = spawn(command, args, opts);
    proc.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${commandLine} exited with code ${code}`))));
  });

const runGitCommand = (command, env) =>
  runCommandExec(`git --git-dir="${gitFolder}.git" --work-tree="${gitFolder}" ${command}`, env);

const dirname = process.env.NODE__DIRNAME || url.fileURLToPath(new URL("../../", import.meta.url));
const folder = dirname.replace(/\\/g, "/");
const folderAsUnix = process.platform === "win32" ? folder.replace(/\//g, "\\") : folder;

const settings = JSON.parse(fs.readFileSync(`${dirname}/data/host.json`, "utf8"));
const { buildBranch = "master", devBranch = "develop" } = settings;
const app = (await import("./init.js")).default;

let gitFolder = __dirname.replace(/\\/g, "/");
gitFolder = `${gitFolder.substring(0, gitFolder.lastIndexOf("/core/core"))}/`;

const getContentTypes = () => {
  function file2Type(file, depthLimit, filename, parent) {
    if (fs.statSync(file).isDirectory()) {
      if (!depthLimit) return;
      const files = fs.readdirSync(file);
      for (let i = 0; i < files.length; i++) file2Type(`${file}/${files[i]}`, depthLimit - 1, files[i], filename);
    } else if (
      parent === "contentType" &&
      file.indexOf(".json") !== -1 &&
      file.indexOf("component/contentType/definition.json") === -1 &&
      file.indexOf("package.") === -1
    ) {
      try {
        out[filename.replace(".json", "")] = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (e) {
        throw new Error(`Invalid content type JSON in ${file}: ${e.message}`);
      }
    }
  }

  const out = {};

  file2Type(`${dirname}/core`, 3);
  file2Type(`${dirname}/module`, 3);

  return out;
};

const delay = (delay) => new Promise((resolve) => setTimeout(resolve, delay));

const builtTreeFile = `${dirname}/web/.builtTree`;

const buildWeb = async () => {
  await fs.remove(builtTreeFile);
  await fs.outputFile(`${dirname}/web/src/contenttype.json`, JSON.stringify(getContentTypes()));
  const { default: prepareWeb } = await import("./prepareWeb.js");
  await prepareWeb(app);
  await runCommand("pnpm run build", "/web");
};

const prebuild = async () => {
  await app.require("./package");
  const index = `${dirname}/tmp/deploy-index`;
  await fs.copy(`${gitFolder}.git/index`, index);
  await runGitCommand("add -A", { GIT_INDEX_FILE: index });
  const tree = (await runGitCommand("write-tree", { GIT_INDEX_FILE: index })).trim();
  await fs.remove(index);
  await buildWeb();
  await fs.outputFile(builtTreeFile, tree);
  console.log(`Prebuild done for tree ${tree}`);
};

const deploy = async () => {
  let switchedToBuild = false;
  try {
    getContentTypes();

    await app.require("./package");
    if ((await runGitCommand("status --porcelain -- :/package.json")).trim()) {
      console.log("package.json was out of date, committing the rebuilt one");
      await runGitCommand('commit -m "Update package.json" -- :/package.json');
    }

    const msg = await runGitCommand("status", gitFolder.replace(/\//g, "\\"));
    if (msg.indexOf("clean") === -1) {
      throw new Error(`Repo not clean: ${msg}`);
    }

    await runGitCommand(`checkout ${buildBranch}`);
    switchedToBuild = true;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await runGitCommand(`merge ${devBranch}`);
        break;
      } catch (error) {
        if (attempt === 4) throw error;
        console.log("Merge failed, trying again");
        await delay(2000);
      }
    }
    if (
      fs.existsSync(builtTreeFile) &&
      (await fs.readFile(builtTreeFile, "utf8")) === (await runGitCommand(`rev-parse ${devBranch}^{tree}`)).trim()
    )
      console.log("Merge done, using prebuilt web build");
    else {
      console.log("Merge done, building");
      await buildWeb();
    }
    for (const path of app.pathFinder(dirname)) {
      const parts = path.split("/");
      if (parts.length !== 3 || parts[0] !== "module" || parts[2] !== "deploy.js") continue;
      const { default: deployModule } = await import(url.pathToFileURL(`${dirname}/${path}`).href);
      await deployModule(app);
    }
    await app.event("deploy");
    console.log("Build done, copying");

    const items = await fs.readdir(`${folderAsUnix}/web/dist`);
    await Promise.all(
      items.map((item) => fs.copy(`${folderAsUnix}/web/dist/${item}`, `${folderAsUnix}/build/${item}`)),
    );
    await fs.copy(`${folderAsUnix}/web/src/contenttype.json`, `${folderAsUnix}/build/contenttype.json`);

    await fs.writeFile(
      `${folderAsUnix}/build/index.html`,
      addPreload(await fs.readFile(`${folderAsUnix}/web/dist/index.html`, "utf8")),
    );

    console.log("Copy done, adding to git");
    await runGitCommand("add .");

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await runGitCommand("commit -m Build");
        break;
      } catch (error) {
        if (error.stdout?.includes("nothing to commit, working tree clean")) {
          console.log("No build changes; continuing to push");
          break;
        }
        if (attempt === 2) throw error;
        console.log("commit -m Build failed, trying again");
        await delay(1000);
      }
    }

    await runGitCommand(
      `push origin ${buildBranch} ${devBranch}`,
      process.platform === "win32" && { GIT_SSH: "C:\\Program Files\\PuTTY\\plink.exe" },
    );
    await runGitCommand(`checkout ${devBranch}`);
    switchedToBuild = false;
    // await runCommand("pnpm run build:css", "/web");
    console.log(`Deploy done, pushed ${buildBranch} and ${devBranch}`);
  } catch (e) {
    console.error("Deployment failed", e);
    process.exitCode = 1;
  } finally {
    if (switchedToBuild) {
      try {
        await runGitCommand(`stash push -m "Preserved failed deployment build" -- build`);
        await runGitCommand(`checkout ${devBranch}`);
      } catch (error) {
        console.error(`Could not return to ${devBranch}; resolve the working tree before switching branches.`, error);
        process.exitCode = 1;
      }
    }
  }
};

if (process.argv[2] === "build") prebuild();
else deploy();
// set GIT_SSH=C:\Program Files\PuTTY\plink.exe
