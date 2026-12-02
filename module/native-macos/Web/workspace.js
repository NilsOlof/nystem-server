const call = (command, body = {}) => window.webkit.messageHandlers.workspace.postMessage({ command, ...body });
const heading = document.querySelector("#heading");
const actions = document.querySelector("#actions");
const content = document.querySelector("#content");
const status = document.querySelector("#status");
const error = document.querySelector("#error");
const preview = document.querySelector("#preview");
const locations = document.querySelector("#locations");

const state = {
  page: "projects",
  path: "",
  photosPath: "",
  selection: new Set(),
  anchor: "",
  hidden: true,
  view: "list",
  filter: "",
  sort: "name",
  descending: false,
  entries: [],
  expanded: new Map(),
  epoch: 0,
  folderEpoch: 0,
  library: false,
  editingSidebar: false,
};

let config;
let activeAsset;
let activeProcess;
let processInspector;
let pageEvents = new AbortController();
let fileChange;
const changedPaths = new Set();
let previewEpoch = 0;
let photoDetailRequest;
let managerRequest = 0;

const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, action, className, title) => {
  const node = element("button", text, className);
  node.type = "button";
  if (title) node.title = title;
  node.addEventListener("click", action);
  return node;
};
const report = (message = "") => {
  error.textContent = message.message || message;
  error.hidden = !message;
};
const run = async (action) => {
  report();
  try {
    return await action();
  } catch (failure) {
    report(failure);
  }
};
const bytes = (value, showZero = false) => {
  if (!value) return showZero ? "0 B" : "—";
  const index = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return sizeFormat.format(value / 1024 ** index) + " " + ["B", "KB", "MB", "GB", "TB"][index];
};
const parent = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
const folderPath = () => (state.page === "photos" ? state.photosPath : state.path);
const selection = () => [...state.selection];
const navigate = (path) => run(() => call("navigate", { path }));

function search(placeholder, onInput) {
  const input = element("input");
  input.type = "search";
  input.placeholder = placeholder;
  input.setAttribute("aria-label", placeholder);
  input.value = state.filter;
  input.addEventListener("input", () => {
    state.filter = input.value;
    onInput();
  });
  return input;
}

function workspace(page, path) {
  if (state.page === "activity" && page !== "activity") run(() => call("activityOpen", { open: false }));
  if (preview.open) preview.close();
  pageEvents.abort();
  pageEvents = new AbortController();
  pageObserver?.disconnect();
  thumbnails.disconnect();
  state.page = page;
  document.body.dataset.page = page;
  document.querySelector("#workspace-menu [aria-current]")?.removeAttribute("aria-current");
  document
    .querySelector(`#workspace-menu [data-page="${page === "photos" ? "files" : page}"]`)
    ?.setAttribute("aria-current", "page");
  state.epoch += 1;
  state.filter = "";
  state.selection.clear();
  state.anchor = "";
  activeProcess = undefined;
  report();
  content.replaceChildren();
  heading.replaceChildren(
    element("h1", page === "projects" ? "Server controls" : page[0].toUpperCase() + page.slice(1)),
  );
  actions.replaceChildren();
  status.textContent = "";
  locations.parentElement.hidden = page !== "files" && page !== "photos";
  if (page === "projects") showProjects();
  if (page === "files") openFolder(path || state.path);
  if (page === "photos") {
    if (path) openFolder(path);
    else showLibrary();
  }
  if (page === "activity") {
    run(() => call("watch", { items: [] }));
    showActivity();
  }
}

function makeLocations() {
  const favorites = new Map([
    [config.projects, "Projects"],
    ["/Applications", "Applications"],
    [config.home + "/Desktop", "Desktop"],
    [config.home + "/Documents", "Documents"],
    [config.home + "/Downloads", "Downloads"],
    [config.home + "/Pictures", "Pictures"],
  ]);
  config.favorites ??= [...favorites.keys()];
  locations.replaceChildren();

  function section(title, control) {
    const group = element("section", null, "sidebar-group");
    const heading = element("div", null, "sidebar-heading");
    heading.append(element("h2", title));
    if (control) heading.append(control);
    group.append(heading);
    locations.append(group);
    return group;
  }

  function row(group, label, icon, active, action, path) {
    const line = element("div", null, "sidebar-row");
    const link = button(null, action, "sidebar-link");
    link.append(fileIcon(icon), element("span", label));
    if (active) link.setAttribute("aria-current", "page");
    if (path) link.dataset.folder = path;
    line.append(link);
    group.append(line);
    return line;
  }

  function editButton(name, icon, action) {
    const control = button(null, action, "sidebar-icon", name);
    control.setAttribute("aria-label", name);
    control.append(fileIcon(icon));
    return control;
  }

  const editing = button(state.editingSidebar ? "Done" : "Edit", () => {
    state.editingSidebar = !state.editingSidebar;
    makeLocations();
    locations.querySelector(".sidebar-heading button")?.focus();
  });
  editing.setAttribute("aria-label", state.editingSidebar ? "Finish editing favorites" : "Edit favorites");
  const favoriteGroup = section("Favorites", editing);
  for (const [index, path] of config.favorites.entries()) {
    const label = favorites.get(path) ?? (path.split("/").at(-1) || "Computer");
    const line = row(
      favoriteGroup,
      label,
      "folder",
      state.page === "files" && state.path === path,
      () => workspace("files", path),
      path,
    );
    if (state.editingSidebar) {
      line.append(
        editButton("Move " + label + " up", "arrow-up", () => moveFavorite(index, -1)),
        editButton("Move " + label + " down", "arrow-down", () => moveFavorite(index, 1)),
        editButton("Remove " + label + " from favorites", "trash", () =>
          saveFavorites(config.favorites.filter((favorite) => favorite !== path)),
        ),
      );
      line.children[1].disabled = index === 0;
      line.children[2].disabled = index === config.favorites.length - 1;
    }
  }
  if (state.editingSidebar && state.page === "files" && !config.favorites.includes(state.path)) {
    row(favoriteGroup, "Add current folder", "thumbtack", false, () =>
      saveFavorites([...config.favorites, state.path]),
    );
  }

  const locationsGroup = section("Locations");
  const home = config.home;
  const openLocation = (label, icon, path) =>
    row(
      locationsGroup,
      label,
      icon,
      state.page === "files" && state.path === path,
      () => workspace("files", path),
      path,
    );
  if (config.cloud) openLocation("iCloud Drive", "cloud", config.cloud);
  openLocation(home.split("/").at(-1) || "Home", "house", home);
  for (const { name, path, ejectable } of config.volumes) {
    const line = openLocation(name, "hard-drive", path);
    if (ejectable) line.append(editButton("Eject " + name, "eject", () => run(() => call("eject", { path }))));
  }
  openLocation("Trash", "trash", home + "/.Trash");

  const media = section("Media");
  row(media, "Photos library", "images", state.page === "photos" && state.library, () => workspace("photos"));
  row(media, "Photo folders", "folder", state.page === "photos" && !state.library, () =>
    workspace("photos", state.photosPath),
  );
}

function saveFavorites(items) {
  return run(async () => {
    await call("fileFavorites", { items });
    config.favorites = items;
    makeLocations();
  });
}

function moveFavorite(index, offset) {
  const items = [...config.favorites];
  [items[index], items[index + offset]] = [items[index + offset], items[index]];
  saveFavorites(items);
}

function confirmInline(label, message, action, root = content) {
  root.querySelector(".confirmation")?.remove();
  const line = element("div", null, "inline confirmation");
  line.append(
    element("span", message),
    button(
      label,
      () => {
        line.remove();
        run(action);
      },
      "danger",
    ),
    button("Cancel", () => line.remove()),
  );
  root.prepend(line);
  line.lastElementChild.focus();
}

function askName(label, value, action) {
  content.querySelector(".naming")?.remove();
  const form = element("form", null, "inline naming");
  const input = element("input");
  input.type = "text";
  input.required = true;
  input.value = value;
  input.setAttribute("aria-label", label);
  const submit = element("button", label);
  form.append(
    input,
    submit,
    button("Cancel", () => form.remove()),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(async () => {
      await action(input.value);
      form.remove();
      refreshFolder();
    });
  });
  content.prepend(form);
  input.focus();
  input.select();
}

function showProjects() {
  const overview = element("section", null, "card");
  const logs = element("pre");
  const label = element("h2", config.name);
  const description = element("p", "Reading manager status…");
  const controls = element("div", null, "actions");
  const start = button("Start server", () => run(() => managerAction("start")), "primary");
  const restart = button("Restart", () =>
    confirmInline("Restart manager", "Restart Nystem Server and its managed processes?", () =>
      managerAction("restart"),
    ),
  );
  const stop = button(
    "Stop",
    () => confirmInline("Stop manager", "Stop Nystem Server and its managed processes?", () => managerAction("stop")),
    "danger",
  );
  controls.append(start, restart, stop);
  overview.append(label, description, controls, logs);
  content.append(overview);
  async function managerAction(command) {
    await call(command);
    await updateManager();
  }

  async function updateManager() {
    const request = ++managerRequest;
    const result = await call("managerState");
    if (!overview.isConnected || request !== managerRequest) return;
    description.textContent = result.status;
    start.disabled = Boolean(result.pid);
    stop.disabled = !result.pid || result.status === "Stopping";
    restart.disabled = stop.disabled;
    const atBottom = logs.scrollTop + logs.clientHeight + 25 >= logs.scrollHeight;
    if (logs.textContent !== result.log) logs.textContent = result.log || "";
    logs.hidden = !result.log;
    if (atBottom) logs.scrollTop = logs.scrollHeight;
  }

  run(updateManager);
  window.addEventListener(
    "managerChanged",
    () => {
      if (overview.isConnected) run(updateManager);
    },
    { signal: pageEvents.signal },
  );
}

function updateBreadcrumb(path) {
  const crumbs = element("div", null, "crumbs");
  crumbs.setAttribute("aria-label", path);
  crumbs.append(button("Computer", () => openFolder("/")));
  let current = "";
  for (const part of path.split("/").filter(Boolean)) {
    current += "/" + part;
    const directory = current;
    crumbs.append(
      element("span", "/"),
      button(part, () => openFolder(directory)),
    );
  }
  heading.replaceChildren(element("h1", state.page === "photos" ? "Photos" : "Files"), crumbs);
}

function folderActions() {
  const path = folderPath();
  const location = element("input");
  location.placeholder = "Go to folder…";
  location.setAttribute("aria-label", "Go to folder");
  location.addEventListener("keydown", (event) => {
    if (event.key === "Enter") openFolder(location.value.replace(/^~(?=\/|$)/, config.home));
  });
  if (state.page === "photos") {
    actions.replaceChildren(
      button("Photos library", showLibrary, "primary"),
      location,
      search("Filter photos", renderFolder),
    );
    return;
  }
  actions.replaceChildren(
    button("Up", () => openFolder(parent(path))),
    button("New folder", () => askName("Create folder", "", (name) => call("mkdir", { path, name }))),
    button("Paste", pasteFiles),
    button(state.view === "list" ? "Thumbnails" : "List", () => {
      state.view = state.view === "list" ? "grid" : "list";
      folderActions();
      renderFolder();
    }),
    button(state.hidden ? "Hide hidden" : "Show hidden", () => {
      state.hidden = !state.hidden;
      folderActions();
      refreshFolder();
    }),
    location,
    search("Filter files", renderFolder),
  );
}

function openFolder(path) {
  if (!path) return;
  pageObserver?.disconnect();
  thumbnails.disconnect();
  report();
  state.library = false;
  state.filter = "";
  state.anchor = "";
  state.selection.clear();
  state.expanded.clear();
  state.epoch += 1;
  if (state.page === "photos") state.photosPath = path;
  else state.path = path;
  makeLocations();
  updateBreadcrumb(path);
  folderActions();
  content.replaceChildren(element("p", "Loading folder…", "empty"));
  refreshFolder();
}

function refreshFolder(quiet = false) {
  if (state.library || (state.page !== "files" && state.page !== "photos")) return;
  const epoch = ++state.folderEpoch;
  const page = state.epoch;
  const path = folderPath();
  run(async () => {
    let result;
    try {
      result = await call("list", { path, hidden: state.page === "files" && state.hidden });
    } catch (failure) {
      if (epoch === state.folderEpoch && page === state.epoch && !quiet) {
        state.entries = [];
        content.replaceChildren(element("p", "Folder unavailable.", "empty"));
        throw failure;
      }
      return;
    }
    if (epoch !== state.folderEpoch || page !== state.epoch) return;
    state.entries = result;
    if (!quiet) {
      await call("watch", { items: [path, ...state.expanded.keys()] });
      for (const path of state.expanded.keys()) refreshExpandedFolder(path);
    }
    if (epoch === state.folderEpoch && page === state.epoch) renderFolder(quiet);
  });
}

function refreshExpandedFolder(path) {
  const folder = state.expanded.get(path);
  if (!folder) return;
  const request = (folder.request ?? 0) + 1;
  folder.request = request;
  call("list", { path, hidden: state.hidden }).then(
    (entries) => {
      if (state.expanded.get(path) !== folder || folder.request !== request) return;
      folder.entries = entries;
      renderFolder(true);
    },
    (failure) => {
      if (state.expanded.get(path) !== folder || folder.request !== request) return;
      collapseFolder(path);
      renderFolder(true);
      report(failure);
    },
  );
}

function collapseFolder(path) {
  for (const open of state.expanded.keys()) {
    if (open === path || open.startsWith(path + "/")) state.expanded.delete(open);
  }
  for (const selected of state.selection) {
    if (selected.startsWith(path + "/")) state.selection.delete(selected);
  }
  if (state.anchor.startsWith(path + "/")) state.anchor = "";
  run(() => call("watch", { items: [folderPath(), ...state.expanded.keys()] }));
}

const thumbs = new Map();
const photoPreviews = new Map();
const thumbJobs = new Map();
const thumbQueue = [];
let thumbWorkers = 0;

const thumbnailKey = (asset, path, revision) => [asset, path, revision].join(":");

function makeThumbnail(node) {
  const { thumb: path, asset, revision } = node.dataset;
  const key = thumbnailKey(asset, path, revision);
  if (thumbs.has(key)) {
    node.src = thumbs.get(key);
    return;
  }
  if (!thumbJobs.has(key)) {
    thumbJobs.set(key, []);
    thumbQueue.push({ key, path, asset });
  }
  const nodes = thumbJobs.get(key);
  if (!nodes.includes(node)) nodes.push(node);
  pumpThumbnails();
}

const thumbnailVisible = (node) => node.isConnected && node.dataset.offscreen !== "true";

function pumpThumbnails() {
  while (thumbWorkers < 5 && thumbQueue.length) {
    const { key, path, asset } = thumbQueue.shift();
    const nodes = thumbJobs.get(key);
    if (!nodes.some(thumbnailVisible)) {
      thumbJobs.delete(key);
      continue;
    }
    thumbWorkers++;
    call(asset ? "libraryThumbnail" : "thumbnail", { path })
      .then((source) => {
        if (thumbs.size >= 360) thumbs.delete(thumbs.keys().next().value);
        thumbs.set(key, source);
        for (const node of nodes) if (thumbnailVisible(node)) node.src = source;
      })
      .catch(() => {})
      .finally(() => {
        thumbWorkers--;
        thumbJobs.delete(key);
        pumpThumbnails();
      });
  }
}

const thumbnails = new IntersectionObserver(
  (observed) => {
    for (const { target, isIntersecting } of observed) {
      if (target.dataset.asset) {
        target.dataset.offscreen = String(!isIntersecting);
        if (!isIntersecting) target.removeAttribute("src");
      } else if (isIntersecting) {
        thumbnails.unobserve(target);
      }
      if (isIntersecting) makeThumbnail(target);
    }
  },
  { rootMargin: "140px" },
);

function fileImage(entry) {
  const image = element("img");
  image.alt = "";
  image.draggable = false;
  image.dataset.thumb = entry.path || entry.asset;
  image.dataset.revision = entry.modified || "";
  if (entry.asset) image.dataset.asset = "yes";
  thumbnails.observe(image);
  return image;
}

function fileIcon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const [viewBox, shape] = window.fileIcons[name];
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("viewBox", viewBox);
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("class", name);
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", shape);
  icon.append(path);
  return icon;
}

const folderSizes = new WeakMap();

function filterEntries(entries = state.entries) {
  const query = state.filter.toLowerCase();
  return entries
    .filter(
      (entry) =>
        entry.name.toLowerCase().includes(query) &&
        (state.page === "files" || entry.directory || entry.image || entry.video),
    )
    .sort((left, right) => {
      if (left.directory !== right.directory) return left.directory ? -1 : 1;
      const a = left[state.sort];
      const b = right[state.sort];
      const comparison = typeof a === "number" ? a - b : collator.compare(a, b);
      return (state.descending ? -comparison : comparison) || collator.compare(left.name, right.name);
    });
}

function fileRows() {
  const rows = [];
  function append(entries, depth) {
    for (const entry of filterEntries(entries)) {
      rows.push({ entry, depth });
      const expanded = state.expanded.get(entry.path);
      if (expanded?.entries) append(expanded.entries, depth + 1);
    }
  }
  append(state.entries, 0);
  return rows;
}

function selected(entry, event, visible) {
  const key = entry.path || entry.asset;
  if (event.shiftKey && state.anchor) {
    const from = visible.findIndex((item) => (item.path || item.asset) === state.anchor);
    const to = visible.indexOf(entry);
    if (from >= 0) {
      if (!event.metaKey) state.selection.clear();
      visible
        .slice(Math.min(from, to), Math.max(from, to) + 1)
        .forEach((item) => state.selection.add(item.path || item.asset));
    }
  } else if (event.metaKey) {
    if (state.selection.has(key)) state.selection.delete(key);
    else state.selection.add(key);
    state.anchor = key;
  } else {
    state.selection = new Set([key]);
    state.anchor = key;
  }
  content
    .querySelectorAll("[data-item]")
    .forEach((node) => node.setAttribute("aria-selected", String(state.selection.has(node.dataset.item))));
  setFolderStatus(visible.length);
}

function setFolderStatus(count) {
  status.textContent =
    count +
    (count === 1 ? " item" : " items") +
    (state.selection.size ? " · " + state.selection.size + " selected" : "");
}

function activate(entry) {
  if (entry.directory) openFolder(entry.path);
  else if (state.page === "photos") showPreview(entry);
  else run(() => call("open", { path: entry.path }));
}

function decorateEntry(node, entry, visible) {
  node.dataset.item = entry.path || entry.asset;
  if (entry.directory) node.dataset.folder = entry.path;
  node.setAttribute("aria-selected", String(state.selection.has(node.dataset.item)));
  node.tabIndex = 0;
  node.addEventListener("click", (event) => selected(entry, event, visible));
  node.addEventListener("dblclick", () => activate(entry));
  node.addEventListener("keydown", (event) => {
    if (event.target !== node) return;
    if (event.key === "Enter") {
      event.preventDefault();
      activate(entry);
    }
    if (event.key === " " && !entry.directory) {
      event.preventDefault();
      showPreview(entry);
    }
  });
  if (entry.path) {
    node.addEventListener("pointerdown", (event) => {
      if (event.button === 0)
        run(() => call("drag", { items: state.selection.has(entry.path) ? selection() : [entry.path] }));
    });
  }
  if (entry.path && state.page === "files") {
    node.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (!state.selection.has(entry.path)) selected(entry, event, visible);
      fileMenu(entry);
    });
  }
}

function fileMenu(entry) {
  content.querySelector(".file-menu")?.remove();
  const menu = element("div", null, "inline file-menu");
  menu.append(
    button("Open", () => activate(entry)),
    button("Preview", () => showPreview(entry)),
    button("Reveal in Finder", () => run(() => call("reveal", { items: selection() }))),
    button("Copy", () => run(() => call("copy", { items: selection() }))),
    button("Cut", () => run(() => call("copy", { items: selection(), move: true }))),
    ...(entry.directory && !config.favorites.includes(entry.path)
      ? [
          button("Add to favorites", () => {
            saveFavorites([...config.favorites, entry.path]);
            menu.remove();
          }),
        ]
      : []),
    button("Rename", () => askName("Rename", entry.name, (name) => call("rename", { path: entry.path, name }))),
    button("Move to Trash", () => trashSelected(), "danger"),
    button("Close", () => menu.remove()),
  );
  content.prepend(menu);
}

function trashSelected() {
  const items = selection();
  if (!items.length) return;
  confirmInline(
    "Move to Trash",
    "Move " + items.length + " selected item" + (items.length === 1 ? "" : "s") + " to the Trash?",
    async () => {
      await call("trash", { items });
      state.selection.clear();
      refreshFolder();
    },
  );
}

let pageObserver;
function renderFolder(keepScroll = false) {
  if (state.library) return;
  content.querySelectorAll("img[data-thumb]").forEach((node) => thumbnails.unobserve(node));
  pageObserver?.disconnect();
  const scroll = keepScroll ? content.scrollTop : 0;
  const rendered = keepScroll ? content.querySelector(".files-table tbody")?.rows.length : undefined;
  const disclosure = document.activeElement.dataset.disclosure;
  const list = state.page === "files" && state.view === "list";
  const visible = list ? fileRows() : filterEntries();
  content.replaceChildren();
  if (!visible.length) content.append(element("p", "No matching items.", "empty"));
  else if (list) renderFileTable(visible, rendered);
  else renderGrid(visible);
  content.scrollTop = scroll;
  if (disclosure)
    content.querySelector(`[data-disclosure="${CSS.escape(disclosure)}"]`)?.focus({ preventScroll: true });
  setFolderStatus(visible.length);
}

function paginated(visible, root, render, scroll = content, initialCount = 140) {
  let rendered = 0;
  const more = element("div");
  (root.closest("table") || root).after(more);
  const next = (count = 140) => {
    const fragment = document.createDocumentFragment();
    for (const entry of visible.slice(rendered, rendered + count)) fragment.append(render(entry));
    rendered += count;
    root.append(fragment);
    if (rendered >= visible.length) {
      observer.disconnect();
      more.remove();
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((item) => item.isIntersecting)) next();
    },
    { root: scroll, rootMargin: "260px" },
  );
  pageObserver = observer;
  observer.observe(more);
  next(Math.max(140, initialCount));
}

function renderGrid(visible) {
  const gallery = state.page === "photos";
  const grid = element("div", null, gallery ? "grid photo-gallery" : "grid");
  content.append(grid);
  paginated(visible, grid, (entry) => gridTile(entry, visible, gallery));
}

function gridTile(entry, visible, gallery) {
  const tile = element("button", null, "tile");
  tile.type = "button";
  if (gallery) tile.setAttribute("aria-label", entry.name);
  tile.append(entry.directory ? element("span", "Folder", "placeholder") : fileImage(entry));
  if (!gallery || entry.directory) tile.append(element("span", entry.name, "label"));
  decorateEntry(tile, entry, visible);
  return tile;
}

function renderFileTable(visible, rendered) {
  const table = element("table", null, "files-table");
  const header = table.createTHead().insertRow();
  const columns = [
    ["Name", "name", ""],
    ["Size", "size", "8rem"],
    ["Modified", "modified", "13rem"],
  ];
  for (const [label, field, width] of columns) {
    const cell = element("th");
    cell.style.width = width;
    if (state.sort === field) cell.setAttribute("aria-sort", state.descending ? "descending" : "ascending");
    cell.append(
      button(label + (state.sort === field ? (state.descending ? " ↓" : " ↑") : ""), () => {
        state.descending = state.sort === field ? !state.descending : false;
        state.sort = field;
        renderFolder();
      }),
    );
    header.append(cell);
  }
  const rows = table.createTBody();
  content.append(table);
  const entries = visible.map(({ entry }) => entry);
  paginated(
    visible,
    rows,
    ({ entry, depth }) => {
      const row = element("tr");
      const name = entry.directory
        ? button(
            null,
            (event) => {
              if (event.metaKey || event.shiftKey) return;
              event.stopPropagation();
              openFolder(entry.path);
            },
            "name",
          )
        : element("div", null, "name");
      const icon = element("span", null, "file-icon");
      icon.append(entry.image || entry.video ? fileImage(entry) : fileIcon(entry.directory ? "folder" : "file"));
      name.append(icon, element("span", entry.name));
      const nameCell = element("div", null, "file-name");
      nameCell.style.paddingInlineStart = depth * 18 + "px";
      if (entry.directory) {
        const expanded = state.expanded.get(entry.path);
        const disclosure = button(
          null,
          (event) => {
            event.stopPropagation();
            if (state.expanded.has(entry.path)) collapseFolder(entry.path);
            else {
              state.expanded.set(entry.path, {});
              run(() => call("watch", { items: [folderPath(), ...state.expanded.keys()] }));
              refreshExpandedFolder(entry.path);
            }
            renderFolder(true);
          },
          "folder-disclosure",
        );
        disclosure.dataset.disclosure = entry.path;
        disclosure.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") + entry.name);
        disclosure.setAttribute("aria-expanded", String(Boolean(expanded)));
        disclosure.addEventListener("pointerdown", (event) => event.stopPropagation());
        disclosure.addEventListener("dblclick", (event) => event.stopPropagation());
        disclosure.append(fileIcon("chevron-right"));
        nameCell.append(disclosure);
      } else nameCell.append(element("span", null, "folder-disclosure"));
      nameCell.append(name);
      row.insertCell().append(nameCell);
      const size = row.insertCell();
      if (entry.directory) {
        const result = folderSizes.get(entry) ?? {};
        folderSizes.set(entry, result);
        const label = element("span");
        label.setAttribute("aria-live", "polite");
        const calculate = button(
          null,
          (event) => {
            event.stopPropagation();
            if (result.loading) return;
            result.loading = true;
            result.render();
            run(async () => {
              result.size = await call("folderSize", { path: entry.path });
            }).finally(() => {
              result.loading = false;
              result.render();
            });
          },
          "folder-size",
          "Calculate folder contents size",
        );
        calculate.setAttribute("aria-label", "Calculate size of " + entry.name);
        calculate.addEventListener("pointerdown", (event) => event.stopPropagation());
        calculate.addEventListener("dblclick", (event) => event.stopPropagation());
        calculate.append(label, fileIcon("calculator"));
        size.append(calculate);
        result.render = () => {
          calculate.setAttribute("aria-disabled", String(Boolean(result.loading)));
          label.textContent = result.loading
            ? "Calculating…"
            : result.size === undefined
              ? ""
              : bytes(result.size, true);
        };
        result.render();
      } else size.textContent = bytes(entry.size, true);
      row.insertCell().textContent = entry.date;
      decorateEntry(row, entry, entries);
      return row;
    },
    content,
    rendered,
  );
}

function showLibrary() {
  const epoch = ++state.epoch;
  state.library = true;
  state.selection.clear();
  state.anchor = "";
  state.entries = [];
  makeLocations();
  heading.replaceChildren(element("h1", "Photos library"));
  actions.replaceChildren();
  content.replaceChildren(element("p", "Reading Photos library…", "empty"));
  run(() => call("watch", { items: [] }));
  const grid = element("div", null, "grid photo-gallery");
  const sentinel = element("div", null, "photo-page-sentinel");
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((item) => item.isIntersecting)) loadAssets();
    },
    { root: content, rootMargin: "350px 0px 0px" },
  );
  pageObserver = observer;
  let loading = false;
  loadAssets();

  async function loadAssets() {
    if (loading || state.epoch !== epoch) return;
    loading = true;
    observer.unobserve(sentinel);
    report();
    try {
      const offset = state.entries.length;
      const { items, hasMore } = await call("library", { epoch, offset });
      if (state.epoch !== epoch) return;
      if (!offset && !items.length) {
        content.replaceChildren(element("p", "No photos available.", "empty"));
        setFolderStatus(0);
        return;
      }
      const top = content.getBoundingClientRect().top;
      const anchor = Array.prototype.find.call(grid.children, (tile) => tile.getBoundingClientRect().bottom > top);
      const anchorTop = anchor?.getBoundingClientRect().top;
      state.entries.unshift(...items);
      const fragment = document.createDocumentFragment();
      for (const entry of items) fragment.append(gridTile(entry, state.entries, true));
      grid.prepend(fragment);
      sentinel.replaceChildren();
      if (!offset) {
        content.replaceChildren(sentinel, grid);
        content.scrollTop = content.scrollHeight;
      } else if (anchor) {
        content.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
      }
      if (hasMore) observer.observe(sentinel);
      setFolderStatus(state.entries.length);
    } catch (failure) {
      if (state.epoch !== epoch) return;
      report(failure);
      const retry = button("Retry loading photos", loadAssets, "more");
      if (grid.isConnected) sentinel.replaceChildren(retry);
      else content.replaceChildren(retry);
    } finally {
      loading = false;
    }
  }
}

function showPreview(entry) {
  const epoch = ++previewEpoch;
  activeAsset = entry;
  if (state.page === "photos") {
    showPhotoPreview(entry, epoch);
    return;
  }
  const loading = element("p", "Opening " + entry.name + "…");
  const viewer = element("div", null, "viewer");
  viewer.append(loading);
  const controls = element("div", null, "actions");
  const zoom = button("Zoom in", () => {
    const enlarged = viewer.classList.toggle("enlarged");
    zoom.textContent = enlarged ? "Fit" : "Zoom in";
    if (!enlarged) viewer.scrollTo(0, 0);
  });
  zoom.disabled = true;
  controls.append(
    button("Previous", () => adjacentPreview(-1)),
    button("Next", () => adjacentPreview(1)),
    zoom,
    ...(entry.path ? [button("Open in default app", () => run(() => call("open", { path: entry.path })))] : []),
    button("Close", () => preview.close()),
  );
  preview.replaceChildren(viewer, controls);
  if (!preview.open) {
    preview.classList.remove("photo-preview");
    preview.showModal();
  }
  preview.lastElementChild.lastElementChild.focus({ preventScroll: true });
  call(entry.asset ? "libraryThumbnail" : "thumbnail", { path: entry.asset || entry.path, large: true })
    .then((source) => {
      if (epoch !== previewEpoch || !preview.open) return;
      const image = element("img");
      image.alt = entry.name;
      image.src = source;
      loading.replaceWith(image);
      zoom.disabled = false;
    })
    .catch((failure) => {
      if (epoch === previewEpoch) loading.textContent = failure.message;
    });
}

function showPhotoPreview(entry, epoch) {
  clearTimeout(photoDetailRequest);
  if (!preview.open) {
    const viewer = element("div", null, "viewer");
    viewer.tabIndex = -1;
    const image = element("img");
    image.decoding = "async";
    viewer.append(image, element("p"));
    preview.replaceChildren(viewer);
    preview.classList.add("photo-preview");
    preview.showModal();
    viewer.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (preview.open && preview.classList.contains("photo-preview")) run(() => call("photoPreview", { open: true }));
    });
  }
  const viewer = preview.firstElementChild;
  const image = viewer.firstElementChild;
  const status = viewer.lastElementChild;
  const path = entry.asset || entry.path;
  const key = thumbnailKey(entry.asset ? "yes" : undefined, path, entry.modified || "");
  const cached = photoPreviews.get(key);
  const thumb = thumbs.get(key);
  viewer.classList.remove("enlarged");
  viewer.scrollTo(0, 0);
  image.alt = entry.name;
  status.hidden = true;
  if (cached || thumb) image.src = cached || thumb;
  image.hidden = !image.hasAttribute("src");
  if (cached) return;

  photoDetailRequest = setTimeout(
    async () => {
      try {
        const source = await call(entry.asset ? "libraryThumbnail" : "thumbnail", { path, large: true });
        if (epoch !== previewEpoch || !preview.open) return;
        if (photoPreviews.size >= 6) photoPreviews.delete(photoPreviews.keys().next().value);
        photoPreviews.set(key, source);
        image.src = source;
        image.hidden = false;
      } catch (failure) {
        if (epoch !== previewEpoch || !preview.open || thumb) return;
        image.removeAttribute("src");
        image.hidden = true;
        status.textContent = failure.message;
        status.hidden = false;
      }
    },
    thumb ? 80 : 0,
  );
}

function adjacentPreview(direction) {
  const visible = state.library
    ? state.entries
    : (state.page === "files" && state.view === "list" ? fileRows().map(({ entry }) => entry) : filterEntries()).filter(
        (entry) => !entry.directory,
      );
  const index =
    visible.findIndex((entry) => (entry.asset || entry.path) === (activeAsset.asset || activeAsset.path)) + direction;
  if (visible[index]) showPreview(visible[index]);
}

function showActivity() {
  const split = element("div", null, "split");
  const list = element("div");
  processInspector = element("div", null, "inspector");
  processInspector.append(element("p", "Select a process to inspect it.", "empty"));
  split.append(list, processInspector);
  content.append(split);
  let processes = [];
  let sort = "cpu";
  let descending = true;
  let manualPending = false;
  const table = element("table");
  const header = table.createTHead().insertRow();
  const columns = [
    ["Process", "name", "48%"],
    ["PID", "pid", "16%"],
    ["CPU", "cpu", "17%"],
    ["Memory", "memory", "19%"],
  ];
  for (const [label, field, width] of columns) {
    const cell = element("th");
    cell.style.width = width;
    cell.append(
      button(label, () => {
        descending = sort === field ? !descending : field !== "name";
        sort = field;
        render();
      }),
    );
    header.append(cell);
  }
  const rows = table.createTBody();
  list.append(table);
  const appearances = new Map();

  function showAppearance(target, { icon, publisher, publisherIcon }) {
    if (icon) {
      const image = element("img");
      image.alt = "";
      image.src = icon;
      target.firstChild.replaceChildren(image);
    }
    if (!publisher) return;
    const badge = target.children[1];
    badge.title = publisher;
    badge.setAttribute("aria-label", publisher);
    if (publisherIcon === "openai") {
      const image = element("img");
      image.alt = "";
      image.src = "openai.png";
      badge.replaceChildren(image);
    } else if (publisherIcon) badge.replaceChildren(fileIcon(publisherIcon));
    else {
      badge.textContent = publisher
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase();
    }
  }

  const iconObserver = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        iconObserver.unobserve(target);
        const path = target.dataset.executable;
        if (!appearances.has(path)) {
          if (appearances.size >= 256) appearances.delete(appearances.keys().next().value);
          const request = call("processAppearance", { path })
            .catch(() => ({}))
            .then((result) => {
              if (appearances.get(path) === request) appearances.set(path, result);
              return result;
            });
          appearances.set(path, request);
        }
        Promise.resolve(appearances.get(path)).then((result) => {
          if (target.isConnected) showAppearance(target, result);
        });
      }
    },
    { root: list },
  );
  pageEvents.signal.addEventListener("abort", () => iconObserver.disconnect(), { once: true });

  function render() {
    if (!split.isConnected) return;
    const visible = processes
      .filter(
        (process) =>
          String(process.pid).includes(state.filter) || process.name.toLowerCase().includes(state.filter.toLowerCase()),
      )
      .sort((left, right) => {
        const difference = sort === "name" ? collator.compare(left.name, right.name) : left[sort] - right[sort];
        return (descending ? -difference : difference) || left.pid - right.pid;
      });
    columns.forEach(([label, field], index) => {
      const text = label + (sort === field ? (descending ? " ↓" : " ↑") : "");
      const control = header.cells[index].firstElementChild;
      if (control.textContent !== text) control.textContent = text;
    });
    const scroll = list.scrollTop;
    const focused = rows.contains(document.activeElement) ? document.activeElement.dataset.pid : undefined;
    iconObserver.disconnect();
    rows.replaceChildren(
      ...visible.map((process) => {
        const row = element("tr");
        row.tabIndex = 0;
        row.dataset.pid = process.pid;
        const name = element("div", null, "name process-name");
        const appIcon = element("span", null, "process-icon");
        const publisherIcon = element("span", null, "process-icon process-publisher");
        appIcon.append(fileIcon("gear"));
        publisherIcon.append(fileIcon("building"));
        publisherIcon.title = "Unknown publisher";
        publisherIcon.setAttribute("role", "img");
        publisherIcon.setAttribute("aria-label", "Unknown publisher");
        name.append(appIcon, publisherIcon, element("span", process.name));
        const appearance = appearances.get(process.executable);
        if (appearance && !(appearance instanceof Promise)) showAppearance(name, appearance);
        else if (process.executable) {
          name.dataset.executable = process.executable;
          iconObserver.observe(name);
        }
        row.insertCell().append(name);
        for (const text of [process.pid, process.cpu + "%", bytes(process.memory)]) row.insertCell().textContent = text;
        const select = () => {
          rows.querySelector('[aria-selected="true"]')?.removeAttribute("aria-selected");
          row.setAttribute("aria-selected", "true");
          activeProcess = process;
          inspect(process);
        };
        row.addEventListener("click", select);
        row.addEventListener("keydown", (event) => {
          if (event.key === "Enter") select();
        });
        if (activeProcess?.pid === process.pid) row.setAttribute("aria-selected", "true");
        return row;
      }),
    );
    list.scrollTop = scroll;
    if (focused) rows.querySelector(`[data-pid="${focused}"]`)?.focus({ preventScroll: true });
    status.textContent = visible.length + " processes";
  }

  function refresh() {
    if (manualPending) return;
    manualPending = true;
    run(async () => {
      const result = await call("processes");
      if (!split.isConnected) return;
      processes = result;
      render();
      if (activeProcess) inspect(activeProcess);
    }).finally(() => {
      manualPending = false;
    });
  }

  const autoRefresh = element("input");
  autoRefresh.type = "checkbox";
  autoRefresh.checked = config.activityAutoRefresh;
  autoRefresh.addEventListener("change", () => {
    config.activityAutoRefresh = autoRefresh.checked;
    run(() => call("activityOpen", { open: autoRefresh.checked, autoRefresh: autoRefresh.checked }));
    if (autoRefresh.checked) refresh();
  });
  const label = element("label");
  label.append(autoRefresh, "Auto-refresh");
  window.updateActivity = (result) => {
    if (!split.isConnected || !autoRefresh.checked || manualPending) return;
    processes = result;
    render();
  };
  actions.append(
    button("Refresh", refresh),
    label,
    button("Activity Monitor", () => run(() => call("activityMonitor"))),
    search("Find a process", render),
  );
  refresh();
  if (autoRefresh.checked) run(() => call("activityOpen", { open: true }));
}

let inspection = 0;
async function inspect(process, files = false) {
  const request = ++inspection;
  const inspector = processInspector;
  const card = element("section", null, "card");
  card.append(element("h2", process.name), element("p", "PID " + process.pid + " · Reading process details…"));
  inspector.replaceChildren(card);
  try {
    const result = await call("inspect", { pid: process.pid, files });
    if (request !== inspection || !card.isConnected) return;
    const controls = element("div", null, "actions");
    controls.append(button("Refresh details", () => inspect(process, files)));
    if (result.path)
      controls.append(button("Reveal executable", () => run(() => call("reveal", { items: [result.path] }))));
    if (!files) controls.append(button("Open files and sockets", () => inspect(process, true)));
    for (const [label, force] of result.identity
      ? [
          ["Quit", false],
          ["Force quit", true],
        ]
      : []) {
      controls.append(
        button(
          label,
          () =>
            confirmInline(
              label,
              label + " " + process.name + "?",
              async () => {
                await call("signal", { pid: process.pid, identity: result.identity, force });
                card.replaceChildren(
                  element("h2", process.name),
                  element("p", "Signal sent. Refresh the process list to see the result."),
                );
              },
              inspector,
            ),
          "danger",
        ),
      );
    }
    const details = element("dl", null, "process-details");
    for (const [label, value] of [
      ["PID", process.pid],
      ["Parent PID", process.parent],
      ["User ID", process.owner],
      ["CPU", process.cpu + "%"],
      ["Memory", bytes(result.memory) + " · " + result.memoryPercent + "%"],
      ["Virtual memory", bytes(result.virtualMemory)],
      ["State", result.state],
      ["Elapsed", result.elapsed],
      ["Started", result.started],
      ["Executable", result.path],
      ["Command", result.command],
    ]) {
      if (value !== "") details.append(element("dt", label), element("dd", value));
    }
    card.replaceChildren(element("h2", process.name), controls, details);
    if (result.files) card.append(element("pre", result.files, "process-files"));
  } catch (failure) {
    if (request !== inspection || !card.isConnected) return;
    card.replaceChildren(element("h2", process.name), element("p", failure.message));
  }
}

window.showNavigationError = report;

window.dropFiles = async (files, x, y, move) => {
  if (state.page !== "files" && (state.page !== "photos" || state.library)) return;
  if (preview.open) return;
  const path = document.elementFromPoint(x, y)?.closest("[data-folder]")?.dataset.folder || folderPath();
  await run(async () => {
    await call("transfer", { path, items: files, move });
    refreshFolder();
  });
};

function pasteFiles() {
  return run(async () => {
    await call("paste", { path: folderPath() });
    refreshFolder();
  });
}

document.addEventListener(
  "keydown",
  (event) => {
    if (!preview.open || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      adjacentPreview(event.key === "ArrowLeft" ? -1 : 1);
    }
    if (!preview.classList.contains("photo-preview")) return;
    if (event.key === " " || event.key === "Escape") {
      event.preventDefault();
      preview.close();
    } else if (["+", "=", "-", "0"].includes(event.key)) {
      event.preventDefault();
      const viewer = preview.firstElementChild;
      const enlarged = event.key === "+" || event.key === "=";
      viewer.classList.toggle("enlarged", enlarged);
      if (!enlarged) viewer.scrollTo(0, 0);
    }
  },
  true,
);

window.addEventListener("photoPreviewArrow", ({ detail }) => {
  if (preview.open && preview.classList.contains("photo-preview")) adjacentPreview(detail === "previous" ? -1 : 1);
});

preview.addEventListener("close", () => {
  if (preview.open || !preview.classList.contains("photo-preview")) return;
  clearTimeout(photoDetailRequest);
  preview.replaceChildren();
  run(() => call("photoPreview", { open: false }));
  const item = activeAsset.asset || activeAsset.path;
  const tile = content.querySelector(`[data-item="${CSS.escape(item)}"]`);
  if (state.page === "photos" && tile) {
    selected(activeAsset, {}, state.library ? state.entries : filterEntries());
    tile.focus();
  }
});

window.addEventListener("photoFullScreenEnded", () => {
  if (preview.open && preview.classList.contains("photo-preview")) preview.close();
});

window.addEventListener("volumesChanged", () =>
  run(async () => {
    config.volumes = await call("volumes");
    const focus = document.activeElement.closest("[data-folder]")?.dataset.folder;
    if (!locations.parentElement.hidden) {
      makeLocations();
      if (focus) locations.querySelector(`[data-folder="${CSS.escape(focus)}"]`)?.focus();
    }
  }),
);

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || preview.open || event.target.matches("input, textarea, select")) return;
  if (state.page === "photos") {
    if (event.target.closest("aside, header, #workspace-menu") || event.metaKey || event.ctrlKey || event.altKey)
      return;
    const grid = content.querySelector(".photo-gallery");
    if (!grid) return;
    const tiles = [...grid.querySelectorAll(".tile")];
    const index = tiles.findIndex((tile) => tile.dataset.item === state.anchor);
    const visible = state.library ? state.entries : filterEntries();
    if (event.key === " " && index >= 0) {
      const entry = visible[index];
      if (entry && !entry.directory) {
        event.preventDefault();
        showPreview(entry);
      }
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
      const next = index < 0 ? 0 : Math.max(0, Math.min(index + offset, tiles.length - 1));
      if (tiles[next]) {
        selected(visible[next], event, visible);
        tiles[next].focus();
      }
    }
    return;
  }
  if (state.page !== "files") return;
  if ((event.metaKey || event.ctrlKey) && ["c", "v", "x", "a", "Backspace"].includes(event.key)) {
    event.preventDefault();
    if (event.key === "c" || event.key === "x") {
      run(() => call("copy", { items: selection(), move: event.key === "x" }));
    }
    if (event.key === "v") pasteFiles();
    if (event.key === "a") {
      const visible = state.view === "list" ? fileRows().map(({ entry }) => entry) : filterEntries();
      state.selection = new Set(visible.map((entry) => entry.path));
      content.querySelectorAll("[data-item]").forEach((node) => node.setAttribute("aria-selected", "true"));
      setFolderStatus(visible.length);
    }
    if (event.key === "Backspace") trashSelected();
  }
});

window.addEventListener("directoryChanged", ({ detail }) => {
  changedPaths.add(detail);
  clearTimeout(fileChange);
  fileChange = setTimeout(() => {
    for (const path of changedPaths) {
      if (path === folderPath()) refreshFolder(true);
      else refreshExpandedFolder(path);
    }
    changedPaths.clear();
  }, 100);
});

run(async () => {
  config = await call("bootstrap");
  state.path = config.projects;
  state.photosPath = config.home + "/Pictures";
  if (window === window.top) {
    const menu = document.querySelector("#workspace-menu");
    menu.hidden = false;
    menu.addEventListener("click", ({ target }) => {
      if (target.dataset.page && target.dataset.page !== state.page) workspace(target.dataset.page);
      if ("dashboard" in target.dataset && config.address)
        navigate(new URL(target.dataset.dashboard, config.address).href);
    });
  }
  workspace(new URLSearchParams(window.location.search).get("page") || "projects");
});
