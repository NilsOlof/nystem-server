import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const severities = ["critical", "high", "moderate", "low", "info"];
const plural = (count, text) => `${count} ${text}${count === 1 ? "" : "s"}`;
const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const jsonOutput = (program, args, cwd) =>
  execFileAsync(program, args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 300000 }).then(
    ({ stdout }) => parseJson(stdout),
    (error) => parseJson(error.stdout),
  );

const installedTree = async (dir) => {
  const store = join(dir, "node_modules", ".pnpm");
  const tree = {};
  const parents = {};
  if (!existsSync(store)) return { tree, parents };
  for (const entry of await readdir(store)) {
    const [, found, version] = entry.match(/^(@?[^@]+)@([^_(]+)/) || [];
    if (!found) continue;
    const name = found.replace("+", "/");
    tree[name] = [...new Set([...(tree[name] || []), version])];
    const modules = join(store, entry, "node_modules");
    for (const child of existsSync(modules) ? await readdir(modules) : [])
      for (const dependency of child.startsWith("@")
        ? (await readdir(join(modules, child))).map((scoped) => `${child}/${scoped}`)
        : [child])
        if (dependency !== name) parents[dependency] = [...new Set([...(parents[dependency] || []), name])];
  }
  return { tree, parents };
};

const npmAdvisories = (packages) =>
  fetch("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(packages),
  })
    .then((response) => {
      if (response.ok) return response.json();
      console.error(`nystemServer: npm advisories request failed with status ${response.status}`);
    })
    .catch((error) => console.error(`nystemServer: npm advisories request failed: ${error.message}`));

const resolvedAudit = async (dir) => {
  const temp = await mkdtemp(join(tmpdir(), "nystem-dependencies-"));
  try {
    await copyFile(join(dir, "package.json"), join(temp, "package.json"));
    await execFileAsync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], {
      cwd: temp,
      timeout: 300000,
    });
    return await jsonOutput("npm", ["audit", "--json"], temp);
  } catch (error) {
    console.error(`nystemServer: npm audit could not resolve ${dir}: ${error.message}`);
    return { error: { summary: error.message.split("\n")[0] } };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
};

const declarations = async (projectPath, filename) => {
  const found = [];
  for (const folder of ["core", "module"])
    for (const name of existsSync(join(projectPath, folder)) ? (await readdir(join(projectPath, folder))).sort() : []) {
      const path = `${folder}/${name}/${filename}`;
      if (!existsSync(join(projectPath, path))) continue;
      const { dependencies, devDependencies } = parseJson(await readFile(join(projectPath, path), "utf8")) || {};
      found.push({ path, ranges: { ...devDependencies, ...dependencies } });
    }
  return found;
};

export const checkDependencies = async (projectPath) => {
  const canRegenerate = ["core/core/init.js", "core/core/package.js"].every((path) =>
    existsSync(join(projectPath, path)),
  );
  const manifests = [];
  const findings = [];
  const steps = [];
  const rangeUpdates = [];
  const listed = [];
  for (const dir of ["", "web"]) {
    const cwd = join(projectPath, dir);
    if (!existsSync(join(cwd, "package.json"))) continue;
    const label = dir ? "Web packages" : "Server packages";
    const declared = await declarations(projectPath, dir ? "package.web.json" : "package.json");
    const owners = (name) =>
      declared.filter(({ ranges }) => ranges[name]).map(({ path, ranges }) => ({ path, range: ranges[name] }));
    const outdated = Object.entries((await jsonOutput("npm", ["outdated", "--json"], cwd)) || {})
      .filter(([, { current }]) => current)
      .map(([name, { current, wanted, latest }]) => ({ name, current, wanted, latest, owners: owners(name) }));
    const { dependencies, devDependencies } = parseJson(await readFile(join(cwd, "package.json"), "utf8")) || {};
    const direct = { ...devDependencies, ...dependencies };
    const { tree, parents } = await installedTree(cwd);
    const mains = (name) => {
      const found = new Set();
      const seen = new Set([name]);
      const queue = [name];
      while (queue.length)
        for (const parent of parents[queue.shift()] || [])
          if (!seen.has(parent)) {
            seen.add(parent);
            if (direct[parent]) found.add(parent);
            else queue.push(parent);
          }
      return [...found];
    };
    const advisories = Object.keys(tree).length ? await npmAdvisories(tree) : {};
    if (!advisories) findings.push(`${label}: the npm advisory database could not be reached`);
    const audit = await resolvedAudit(cwd);
    if (!audit?.vulnerabilities)
      findings.push(`${label}: npm audit could not run${audit?.error?.summary ? `: ${audit.error.summary}` : ""}`);
    const vulnerable = Object.entries(advisories || {})
      .map(([name, found]) => {
        const severity = severities.find((severity) => found.some((advisory) => advisory.severity === severity));
        const { fixAvailable } = audit?.vulnerabilities?.[name] || {};
        const fix = !audit?.vulnerabilities
          ? undefined
          : !audit.vulnerabilities[name]
            ? "update"
            : fixAvailable?.isSemVerMajor
              ? "major"
              : undefined;
        return {
          name,
          severity,
          fix,
          fixPackage: fix === "major" ? { name: fixAvailable.name, version: fixAvailable.version } : undefined,
          mains: (direct[name] ? [] : mains(name)).map((main) => ({
            name: main,
            current: tree[main]?.join(", "),
            owners: owners(main),
          })),
          owners: owners(name),
          current: tree[name].join(", "),
          detail: found.map(({ title }) => title).join("; "),
        };
      })
      .sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
    manifests.push({ dir, label, outdated, vulnerable });

    for (const { name, current, wanted } of outdated)
      if (wanted && current !== wanted)
        steps.push({ id: `update:${dir}:${name}`, dir, kind: "update", name, label: `→ ${wanted}` });
    for (const { name, fix } of vulnerable)
      if (fix === "update")
        steps.push({
          id: `fix:${dir}:${name}`,
          dir,
          kind: "fix",
          name,
          all: !direct[name],
          label: "Fix within ranges",
        });

    const majors = new Map();
    for (const { name, current, wanted, latest, owners } of outdated)
      if (wanted !== latest && owners.length) majors.set(name, { name, current, version: latest, owners });
    for (const { fixPackage } of vulnerable)
      if (fixPackage && !majors.has(fixPackage.name) && owners(fixPackage.name).length)
        majors.set(fixPackage.name, { ...fixPackage, owners: owners(fixPackage.name) });
    for (const name of new Set([
      ...outdated.map(({ name }) => name),
      ...vulnerable.flatMap(({ name, mains }) => (mains.length ? mains.map(({ name }) => name) : [name])),
    ]))
      if (!majors.has(name) && owners(name).length)
        listed.push({ name, current: tree[name]?.join(", "), owners: owners(name), label });
    if (!majors.size) continue;
    rangeUpdates.push(...[...majors.values()].map((update) => ({ ...update, label })));
    if (!canRegenerate)
      findings.push(
        `The project has no core/core/init.js and package.js to regenerate package.json, so updates beyond the declared ranges of ${[
          ...majors.keys(),
        ].join(", ")} are not offered here`,
      );
    else
      for (const { name, version, owners } of majors.values())
        steps.push({
          id: `major:${dir}:${name}`,
          dir,
          kind: "major",
          name,
          version,
          label: `→ ^${version}`,
          owners: owners.map(({ path }) => path),
        });
  }
  const vulnerableCount = manifests.reduce((total, { vulnerable }) => total + vulnerable.length, 0);
  const outdatedCount = manifests.reduce((total, { outdated }) => total + outdated.length, 0);
  findings.unshift(
    outdatedCount
      ? `${plural(outdatedCount, "package")} ${outdatedCount === 1 ? "has" : "have"} newer versions`
      : "Packages are at their latest versions",
    vulnerableCount
      ? `${plural(vulnerableCount, "installed package")} with known vulnerabilities`
      : "Installed packages have no known vulnerabilities",
  );
  return { manifests, findings, steps, rangeUpdates, listed };
};
