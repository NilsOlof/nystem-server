export default async (app) => {
  const readAndCopy = async (path, unlink) => {
    const destPath = path.split("/").slice(3).join("/");
    const dest = `${app.__dirname}/web/public/${destPath}`;
    const src = `${app.__dirname}/${path}`;

    if (unlink === true) app.fs.unlink(dest);
    else await app.fs.copy(src, dest);
  };

  const exclude = ["index.html", "manifest.json"];
  const updateFiles = async () => {
    const htmlFiles = app.filePaths.filter((path) => {
      const [, , folder, file] = path.split("/");
      return folder === "html" && !exclude.includes(file);
    });
    // eslint-disable-next-line no-restricted-syntax
    for (const path of htmlFiles) await readAndCopy(path);
  };
  await updateFiles();

  app.on("debugModeFileChange", ({ path, type }) => {
    const [, , , folder, file] = path.split("/");
    if (folder !== "html") return;
    if (file === "index.html" || file === "head.html") {
      updateIndexHTML();
      return;
    }
    if (exclude.includes(file)) return;

    readAndCopy(path.slice(1), type === "unlink");
  });

  const updateIndexHTML = async () => {
    const indexes = app.filePaths.filter((path) => {
      const [, , folder, file] = path.split("/");
      return folder === "html" && file === "index.html";
    });

    let content = await app.readFile(indexes[indexes.length - 1]);
    const headFiles = [];
    const paths = app.filePaths.filter((path) => {
      const [, , folder, file] = path.split("/");
      return folder === "html" && file === "head.html";
    });
    // eslint-disable-next-line no-restricted-syntax
    for (const path of paths) headFiles.push(await app.readFile(path));

    const { background_color, theme_color } = app.manifest;
    const name = (app.settings.client.name || "").replace(
      /[&<>"']/g,
      (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
    );
    const description = (app.settings.client.description || "").replace(
      /[&<>"']/g,
      (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
    );
    const loading = `<div id="nystem-loading" role="status" aria-live="polite" aria-busy="true">
      <div class="nystem-loading-content">
        <strong id="nystem-loading-name">${name}</strong>
        <p id="nystem-loading-description"${!description || description === name ? " hidden" : ""}>${description}</p>
        <span id="nystem-loading-spinner" aria-hidden="true"></span>
        <p id="nystem-loading-status">Loading…</p>
      </div>
    </div>`;
    content = content.replace(/<meta\s+name=["']theme-color["'][^>]*>\s*/i, "");
    const head = [
      ...headFiles,
      `<meta name="theme-color" content="${theme_color}">`,
      '<link rel="stylesheet" href="/nystem-loading.css">',
    ].join("\n");

    await app.writeFileChanged(
      `${app.__dirname}/web/public/nystem-loading.css`,
      `html,body,#root{background-color:${background_color}}
        #nystem-loading{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:${background_color};color:${theme_color};font-family:system-ui,sans-serif;text-align:center}
        html.dark #nystem-loading{color:#fff}
        #nystem-loading[hidden],#nystem-loading [hidden]{display:none}
        .nystem-loading-content{max-width:28rem;padding:2rem}
        #nystem-loading-name{font-size:1.5rem}
        #nystem-loading-description{opacity:.75}
        #nystem-loading-spinner{display:block;width:2rem;height:2rem;margin:1.5rem auto;border:3px solid currentColor;border-right-color:transparent;border-radius:50%;animation:nystem-loading-spin 1s linear infinite}
        @keyframes nystem-loading-spin{to{transform:rotate(360deg)}}
        @media(prefers-reduced-motion:reduce){#nystem-loading-spinner{animation:none}}
        @media(scripting:none){#nystem-loading{display:none}}
      `,
    );

    await app.writeFileChanged(
      `${app.__dirname}/web/index.html`,
      content
        .replace("</head>", `${head}\n</head>`)
        .replace("<body>", `<body>${loading}<script type="module" src="/src/index.js"></script>`)
        .replace(/\{name\}/gi, app.settings.client.name || "")
        .replace(/\{description\}/gi, app.settings.client.description || app.settings.client.name),
    );
  };

  await updateIndexHTML();
};
