export default (app) => {
  const { fs } = app;
  const componentsSourceLine = "componentsSource";

  app.waitInLine.init(componentsSourceLine);

  if (!app.fs.existsSync(`${app.__dirname}/web`)) return;

  app.on("componentImport", (component) => {
    const { name } = component;
    if (name.startsWith("use") || name.includes("Context") || name.endsWith("Validate")) component.lazy = false;
  });

  app.on("componentImport", -100, (component) => {
    const { name, path, lazy } = component;
    component.importsString = lazy
      ? `const ${name} = lazy(() => import("./${path}"));`
      : `import ${name} from "./${path}";`;
  });

  function capFirst(text) {
    if (!text) return "";
    return text.substring(0, 1).toUpperCase() + text.substring(1);
  }

  function changeComponentNames(components, setStrings) {
    setStrings.forEach((key) => {
      const path = components[key];
      let src = fs.readFileSync(`${app.__dirname}/${path}`, "utf-8");
      const match = /export default ([a-z0-9]+);/gim.exec(src);
      if (
        match &&
        match[1] &&
        (src.indexOf(`class ${match[1]} extends `) !== -1 || src.indexOf(`const ${match[1]} = `) !== -1)
      ) {
        src = src.replace(`export default ${match[1]};`, `export default ${key};`);
        src = src.replace(`class ${match[1]} extends `, `class ${key} extends `);
        src = src.replace(`const ${match[1]} = `, `const ${key} = `);
        app.fs.writeFileSync(`${app.__dirname}/${path}`, src);
      }
    });
  }

  app.on("getComponents", () => {
    const paths = app.filePaths;
    const components = { core: {}, module: {} };
    paths.forEach((fullpath) => {
      const path = fullpath.split("/");
      const component = {};
      const type = path.shift();
      if (path[1] !== "component" || !/.js$/.test(path[path.length - 1])) return;

      component.name = capFirst(path[path.length - 1].replace(".js", ""));
      component.path = fullpath;

      if (component.name.startsWith("Use") && !component.name.startsWith("User")) {
        component.name = component.name.substring(3);
        if (path.length === 4) component.name = `${capFirst(path[2])}${component.name}`;
        component.name = `use${component.name}`;
      } else if (path.length === 4) component.name = capFirst(path[2]) + component.name;

      components[type][component.name] = component.path;
    });
    return components;
  });

  const compile = () =>
    app.event("getComponents").then((components) => {
      components = { ...components.core, ...components.module };
      let setStrings = Object.keys(components);
      setStrings = setStrings.filter((key) => components[key].indexOf(".native.js") === -1);
      changeComponentNames(components, setStrings);
    });

  app.on("init", compile);

  let lastTime = Date.now();

  app.on("debugModeUpdateOnChange", (update) => {
    if (update.event !== "componentChange" || (update.fileEvent === "change" && lastTime + 1000 * 10 > Date.now()))
      return;

    lastTime = Date.now();
    console.log("compile");
    compile();
  });

  app.on("getComponents", -100, async (components) => {
    components = { ...components.core, ...components.module };
    let setStrings = Object.keys(components);
    setStrings = setStrings.filter((key) => {
      if (key.includes(".")) {
        delete components[key];
        return false;
      }
      return true;
    });

    const imports = [];
    for (const name of setStrings) {
      const { importsString } = await app.event("componentImport", { name, path: components[name], lazy: true });
      imports.push(importsString);
    }
    let importsString = imports.join("\n");
    ({ importsString } = await app.event("formatComponentImports", { components, importsString, setStrings }));
    const importsString2 = setStrings.join(", ");

    importsString = `/* eslint-disable */\nimport { lazy } from "react";\n${importsString}\nexport { ${importsString2} }`;
    const jsconfigImportsString = `/* eslint-disable */\n${setStrings
      .map((key) => `import ${key} from "../../${components[key]}";`)
      .join("\n")}\nexport { ${importsString2} }`;

    await app.waitInLine.waitInLine(componentsSourceLine, async () => {
      await app.writeFileChanged(`${app.__dirname}/web/src/components.js`, importsString);
      await app.writeFileChanged(`${app.__dirname}/web/src/components.jsconfig.js`, jsconfigImportsString);
    });
  });
};
