import { useContext, useEffect, useState } from "react";
import app from "nystem";
import { ContentTypeRender, useLocation } from "nystem-components";
import {
  FilesContext,
  WorkspaceContext,
  call,
  collator,
  entryId,
  favoriteIndex,
  openPath,
} from "../../client/workspace";

const favoriteTarget = (target, y) => {
  const group = target?.closest("[data-favorites]");
  if (!group) return;
  const bounds = target.closest("[data-folder]")?.getBoundingClientRect();
  if (bounds && y > bounds.top + bounds.height / 4 && y < bounds.bottom - bounds.height / 4) return;
  return { favorite: favoriteIndex(group, y) };
};

const findDropTarget = ({ folders, x, y }) => {
  const target = document.elementFromPoint(x, y);
  return (
    (folders && favoriteTarget(target, y)) || {
      folder: target?.closest("[data-folder]")?.dataset.folder,
      sidebar: Boolean(target?.closest("aside")),
    }
  );
};

const FilesView = ({ model, path: valuePath }) => {
  const { config, run, updateConfig } = useContext(WorkspaceContext);
  const { hash } = useLocation();
  const photos = Boolean(model.photos);
  const page = photos ? "photos" : "files";
  const library = photos && !hash;
  const path = decodeURIComponent(hash.slice(1)) || (library ? "" : config.projects);

  const [listings, setListings] = useState({});
  const [failure, setFailure] = useState("");
  const [assets, setAssets] = useState([]);
  const [expanded, setExpanded] = useState([]);
  const [hidden, setHidden] = useState(true);
  const [visible, setVisible] = useState([0, 0]);
  const [period, setPeriod] = useState("all");
  const [photoSize, setPhotoSize] = useState(236);
  const [favoriteNames, setFavoriteNames] = useState({});
  const [layouts, setLayouts] = useState({});
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState({ id: "name", descending: false });
  const [selection, setSelection] = useState([]);
  const [anchor, setAnchor] = useState("");
  const [lead, setLead] = useState("");
  const [menu, setMenu] = useState(null);
  const [renaming, setRenaming] = useState("");
  const [preview, setPreview] = useState(null);
  const [dropTarget, setDropTarget] = useState({});
  const [folderSizes, setFolderSizes] = useState({});
  const [openedPath, setOpenedPath] = useState(path);

  if (openedPath !== path) {
    setOpenedPath(path);
    setExpanded([]);
    setSelection([]);
    setAnchor("");
    setLead("");
    setFilter("");
    setMenu(null);
    setRenaming("");
    setFolderSizes({});
    setFailure("");
  }

  useEffect(() => {
    app.storage.getItem({ id: "folderLayouts" }).then(({ value }) => value && setLayouts(value));
    app.storage.getItem({ id: "favoriteNames" }).then(({ value }) => value && setFavoriteNames(value));
    app.storage.getItem({ id: "photoSize" }).then(({ value }) => value && setPhotoSize(Number(value)));
  }, []);

  const layoutFolder = Object.keys(layouts)
    .filter((folder) => `${path}/`.startsWith(folder === "/" ? folder : `${folder}/`))
    .sort((left, right) => right.length - left.length)[0];
  const grid = photos || layouts[layoutFolder] === "grid";
  const showHidden = !photos && hidden;
  const watched = library ? "" : [path, ...(grid ? [] : expanded)].join("\0");

  useEffect(() => {
    let active = true;
    const items = watched.split("\0").filter(Boolean);
    const load = (folder) =>
      call("list", { path: folder, hidden: showHidden }).then(
        (entries) => {
          if (!active) return;
          setListings((listings) => ({ ...listings, [folder]: entries }));
          if (folder === items[0]) setFailure("");
        },
        (error) => {
          if (!active) return;
          if (folder === items[0]) setFailure(error.message);
          else setExpanded((expanded) => expanded.filter((open) => open !== folder && !open.startsWith(`${folder}/`)));
        },
      );
    const changed = new Set();
    let timer;
    const directoryChanged = ({ detail }) => {
      changed.add(detail);
      clearTimeout(timer);
      timer = setTimeout(() => {
        changed.forEach(load);
        changed.clear();
      }, 100);
    };
    window.addEventListener("directoryChanged", directoryChanged);
    call("watch", { items }).catch((error) => console.error("native-macos: Could not watch folders", error));
    items.forEach(load);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("directoryChanged", directoryChanged);
    };
  }, [watched, showHidden]);

  const filterEntries = (entries = []) =>
    entries
      .filter(
        ({ name, directory, image, video }) =>
          name.toLowerCase().includes(filter.toLowerCase()) && (!photos || directory || image || video),
      )
      .sort((left, right) => {
        if (left.directory !== right.directory) return left.directory ? -1 : 1;
        const a = left[sort.id];
        const b = right[sort.id];
        const comparison = typeof a === "number" ? a - b : collator.compare(a, b);
        return (sort.descending ? -comparison : comparison) || collator.compare(left.name, right.name);
      });
  const listRows = (folder, depth) =>
    filterEntries(listings[folder]).flatMap((entry) => [
      { entry, depth },
      ...(!grid && expanded.includes(entry.path) ? listRows(entry.path, depth + 1) : []),
    ]);
  const rows = library ? assets.map((entry) => ({ entry, depth: 0 })) : listRows(path, 0);
  const entries = rows.map(({ entry }) => entry);

  const favorites = config.favorites ?? [
    config.projects,
    "/Applications",
    ...["Desktop", "Documents", "Downloads", "Pictures"].map((name) => `${config.home}/${name}`),
  ];
  const saveFavoriteNames = (value) => {
    setFavoriteNames(value);
    app.storage.setItem({ id: "favoriteNames", value });
  };
  const saveFavorites = (items) =>
    run(async () => {
      await call("fileFavorites", { items });
      updateConfig({ favorites: items });
      saveFavoriteNames(Object.fromEntries(Object.entries(favoriteNames).filter(([path]) => items.includes(path))));
    });

  const placeFavorites = (folders, index) => {
    const others = (items) => items.filter((item) => !folders.includes(item));
    saveFavorites([...others(favorites.slice(0, index)), ...folders, ...others(favorites.slice(index))]);
  };

  const open = (entry) => {
    if (entry.directory) openPath(page, entry.path);
    else if (photos) setPreview(entry);
    else run(() => call("open", { path: entry.path }));
  };
  const select = (entry, { shiftKey, metaKey } = {}) => {
    const id = entryId(entry);
    setLead(id);
    const from = shiftKey && anchor ? entries.findIndex((item) => entryId(item) === anchor) : -1;
    if (from >= 0) {
      const to = entries.findIndex((item) => entryId(item) === id);
      const range = entries.slice(Math.min(from, to), Math.max(from, to) + 1).map(entryId);
      setSelection(metaKey ? [...new Set([...selection, ...range])] : range);
      return;
    }
    if (metaKey) setSelection(selection.includes(id) ? selection.filter((item) => item !== id) : [...selection, id]);
    else setSelection([id]);
    setAnchor(id);
  };
  const paste = () => run(() => call("paste", { path }));
  const trash = () => run(() => call("trash", { items: selection }));
  const copy = (move) => run(() => call("copy", { items: selection, move }));

  useEffect(() => {
    const drag = ({ detail }) => {
      const target = !preview && !library && detail.x >= 0 ? findDropTarget(detail) : {};
      if (target.favorite !== dropTarget.favorite || target.folder !== dropTarget.folder) setDropTarget(target);
    };
    const drop = ({ detail: { files, folders, x, y, move } }) => {
      setDropTarget({});
      if (preview || library) return;
      const { favorite, folder, sidebar } = findDropTarget({ folders: folders.length, x, y });
      if (favorite !== undefined) {
        placeFavorites(folders, favorite);
      } else if (folder || !sidebar) {
        const target = folder || path;
        const items = files.filter((file) => (file.slice(0, file.lastIndexOf("/")) || "/") !== target);
        if (items.length && !files.includes(target)) run(() => call("transfer", { path: target, items, move }));
      }
    };
    const keydown = (event) => {
      if (
        event.defaultPrevented ||
        preview ||
        (library && period !== "all") ||
        event.target.closest("input, textarea, select, aside")
      )
        return;
      const index = entries.findIndex((entry) => entryId(entry) === lead);
      if (event.metaKey || event.ctrlKey) {
        if (photos || !["c", "x", "v", "a", "Backspace"].includes(event.key)) return;
        event.preventDefault();
        if (event.key === "v") paste();
        else if (event.key === "a") setSelection(entries.map(entryId));
        else if (!selection.length) return;
        else if (event.key === "Backspace") trash();
        else copy(event.key === "x");
        return;
      }
      if (event.altKey || event.target.closest("button, a")) return;
      if (event.key === "Enter" && entries[index]) {
        event.preventDefault();
        open(entries[index]);
      } else if (event.key === " " && entries[index] && !entries[index].directory) {
        event.preventDefault();
        setPreview(entries[index]);
      } else if (event.key.startsWith("Arrow") && entries.length) {
        const list = document.querySelector("[data-file-list]");
        const columns = grid ? getComputedStyle(list).gridTemplateColumns.split(" ").length : 1;
        const offset = { ArrowUp: -columns, ArrowDown: columns, ...(grid && { ArrowLeft: -1, ArrowRight: 1 }) }[
          event.key
        ];
        if (!offset) return;
        event.preventDefault();
        const next = entries[index < 0 ? 0 : Math.max(0, Math.min(index + offset, entries.length - 1))];
        if (next.pending) return;
        select(next, event);
        list.querySelector(`[data-item="${CSS.escape(entryId(next))}"]`)?.focus();
      }
    };
    window.addEventListener("workspaceDrag", drag);
    window.addEventListener("workspaceDrop", drop);
    document.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("workspaceDrag", drag);
      window.removeEventListener("workspaceDrop", drop);
      document.removeEventListener("keydown", keydown);
    };
  });

  return (
    <FilesContext.Provider
      value={{
        page,
        photos,
        library,
        path,
        failure,
        loading: !library && !listings[path],
        rows,
        entries,
        setAssets,
        visible,
        setVisible,
        expanded,
        toggleExpanded: (folder) =>
          setExpanded(
            expanded.includes(folder)
              ? expanded.filter((open) => open !== folder && !open.startsWith(`${folder}/`))
              : [...expanded, folder],
          ),
        hidden,
        setHidden,
        grid,
        period,
        setPeriod,
        photoSize,
        setPhotoSize,
        setLayout: (layout) => {
          const value = { ...layouts, [path]: layout };
          setLayouts(value);
          app.storage.setItem({ id: "folderLayouts", value });
        },
        filter,
        setFilter,
        sort,
        setSort,
        folderSizes,
        setFolderSizes,
        selection,
        lead,
        select,
        selectArea: (items, base) => {
          setSelection([...new Set([...items, ...base])]);
          setAnchor(items[0] || "");
          setLead(items.at(-1) || "");
        },
        clearSelection: ({ target }) => {
          if (target.closest("[data-item], button, dialog")) return;
          setSelection([]);
          setAnchor("");
          setLead("");
        },
        open,
        copy,
        trash,
        paste,
        favorites,
        saveFavorites,
        favoriteNames,
        saveFavoriteNames,
        placeFavorites,
        menu,
        setMenu,
        renaming,
        setRenaming,
        preview,
        setPreview,
        dropTarget,
        setDropTarget,
      }}
    >
      <ContentTypeRender path={valuePath} items={model.item} />
    </FilesContext.Provider>
  );
};

export default FilesView;
