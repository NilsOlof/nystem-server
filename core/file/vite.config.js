import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import componentLoads from "./vite.nystem.js";

const readJson = (url, fallback) => {
  try {
    return JSON.parse(readFileSync(url, "utf8"));
  } catch {
    return fallback;
  }
};

const componentGroups = readJson(new URL("./component-groups.json", import.meta.url), {
  main: [],
  pages: [],
  admin: [],
});
const vitePort = (readJson(new URL("../data/host.json", import.meta.url), {}).port || 8061) + 5000;
const importers = new Map();
const moduleDependencies = new Map();
const vendorGroups = new Map();
const normalizedId = (id) => id.split("?", 1)[0].replaceAll("\\", "/");
const packageName = (id) => {
  const path = normalizedId(id).split("/node_modules/").pop().split("/");
  return (path[0].startsWith("@") ? `${path[0].slice(1)}-${path[1]}` : path[0]).replaceAll(/[^a-zA-Z0-9_-]/g, "-");
};
const groupForModule = (id) => {
  id = normalizedId(id);
  return Object.entries(componentGroups).find(([, paths]) =>
    paths.some((path) => id.endsWith(`/web/src/${path}`)),
  )?.[0];
};
const callerGroups = (id) => {
  if (vendorGroups.has(id)) return vendorGroups.get(id);
  const groups = new Set();
  const seen = new Set();
  const queue = [id];

  for (let position = 0; position < queue.length; position++) {
    const current = queue[position];
    if (seen.has(current)) continue;
    seen.add(current);
    const group = groupForModule(current);
    if (group) groups.add(group);
    else queue.push(...(importers.get(current) || []));
  }

  vendorGroups.set(id, groups);
  return groups;
};

const dependencyGraph = {
  name: "nystem-dependency-graph",
  apply: "build",
  moduleParsed({ id, importedIds, dynamicallyImportedIds }) {
    for (const dependency of [...importedIds, ...dynamicallyImportedIds]) {
      if (!importers.has(dependency)) importers.set(dependency, new Set());
      importers.get(dependency).add(id);
    }
    moduleDependencies.set(id, { imports: importedIds, dynamicImports: dynamicallyImportedIds });
  },
  generateBundle(_options, bundle) {
    this.emitFile({
      type: "asset",
      fileName: "dependency-graph.json",
      source: JSON.stringify({
        chunks: Object.values(bundle)
          .filter((item) => item.type === "chunk")
          .map(({ fileName, modules }) => ({ fileName, modules: Object.keys(modules).map(normalizedId) })),
        modules: [...moduleDependencies].map(([id, dependencies]) => ({
          id: normalizedId(id),
          imports: dependencies.imports.map(normalizedId),
          dynamicImports: dependencies.dynamicImports.map(normalizedId),
        })),
      }),
    });
  },
};

const noSuspenseThrottle = {
  name: "nystem-no-suspense-throttle",
  transform(code, id) {
    if (!normalizedId(id).includes("/react-dom/cjs/react-dom-client.")) return;
    return {
      code: code
        .replace("FALLBACK_THROTTLE_MS = 300", "FALLBACK_THROTTLE_MS = 0")
        .replace("globalMostRecentFallbackTime + 300", "globalMostRecentFallbackTime + 0")
        .replace("300 > now() - globalMostRecentFallbackTime", "0 > now() - globalMostRecentFallbackTime"),
      map: null,
    };
  },
};

const cssReplacements = new Map();
let mainCssFile;
const mergeSmallCss = {
  name: "nystem-merge-small-css",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    const stylesheets = Object.values(bundle).filter((item) => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!stylesheets.length) return;

    const main = stylesheets.toSorted((a, b) => Buffer.byteLength(b.source) - Buffer.byteLength(a.source))[0];
    const merged = stylesheets.filter((item) => item === main || Buffer.byteLength(item.source) < 10 * 1024);
    mainCssFile = this.getFileName(
      this.emitFile({
        type: "asset",
        name: "main.css",
        originalFileName: "main.css",
        source: merged.map((item) => item.source).join("\n"),
      }),
    );
    cssReplacements.clear();
    for (const item of merged) cssReplacements.set(item.fileName, mainCssFile);
    for (const item of merged) delete bundle[item.fileName];

    for (const item of Object.values(bundle)) {
      const field = item.type === "chunk" ? "code" : "source";
      if (typeof item[field] !== "string") continue;
      for (const [from, to] of cssReplacements) {
        item[field] = item[field].replaceAll(from, to).replaceAll(from.split("/").pop(), to.split("/").pop());
      }
    }
  },
  writeBundle(options) {
    const outputPath = resolve(options.dir || "dist");
    for (const file of ["index.html", ...readdirSync(`${outputPath}/assets`).map((file) => `assets/${file}`)]) {
      if (!/\.(html|js)$/.test(file)) continue;
      const path = `${outputPath}/${file}`;
      let data = readFileSync(path, "utf8");
      for (const [from, to] of cssReplacements)
        data = data.replaceAll(from, to).replaceAll(from.split("/").pop(), to.split("/").pop());
      if (file === "index.html") {
        let foundMainCss = false;
        data = data.replace(/<link[^>]+href="\/assets\/main-[^"]+\.css"[^>]*>\s*/g, (link) => {
          if (foundMainCss) return "";
          foundMainCss = true;
          return link;
        });
      }
      writeFileSync(path, data);
    }
  },
};

const isVendor = (id) => normalizedId(id).includes("/node_modules/") && !/\/@shikijs\/(langs|themes)\//.test(id);

const groups = [
  { name: "settings", test: (id) => normalizedId(id).endsWith("/web/src/settings.json"), priority: 50 },
  {
    name: "editor",
    test: (id) =>
      /\/node_modules\/(?:@codemirror\/|@lezer\/|@uiw\/(?:react-codemirror|codemirror-)|@marijn\/find-cluster-break\/|style-mod\/|w3c-keyname\/|crelt\/)/.test(
        normalizedId(id),
      ),
    priority: 46,
    includeDependenciesRecursively: false,
  },
  ...Object.entries({ main: 40, pages: 30, admin: 25 }).map(([name, priority]) => ({
    name,
    test: (id) => groupForModule(id) === name,
    priority,
    includeDependenciesRecursively: true,
  })),
  {
    name: (id) => {
      const callers = [...callerGroups(id)];
      const scope = !callers.length ? "rest" : callers.length === 1 ? callers[0] : "shared";
      return `vendor-${packageName(id)}-${scope}`;
    },
    test: isVendor,
    priority: 45,
    minSize: 30 * 1024,
    includeDependenciesRecursively: false,
  },
  { name: "vendor-small-shared", test: isVendor, priority: 44, includeDependenciesRecursively: false },
  {
    name: "rest",
    test: (id) => normalizedId(id).includes("/component/"),
    priority: 1,
    includeDependenciesRecursively: false,
  },
];

export default defineConfig({
  plugins: [
    componentLoads(),
    dependencyGraph,
    noSuspenseThrottle,
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    mergeSmallCss,
  ],
  server: { hmr: { port: vitePort }, port: vitePort, host: "127.0.0.1" },
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client"],
    rolldownOptions: { plugins: [noSuspenseThrottle] },
  },
  resolve: {
    dedupe: ["@codemirror/state", "@codemirror/view", "@codemirror/language", "@lezer/common", "@lezer/highlight"],
    alias: {
      "nystem-components": "/src/components",
      nystem: "/src/core/core/client/nystem.js",
      "my-moment": "/src/core/date/client/my-moment",
    },
  },
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: { output: { minifyInternalExports: false, codeSplitting: { groups } } },
  },
});
