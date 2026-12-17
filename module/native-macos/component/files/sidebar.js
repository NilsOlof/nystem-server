import { useContext } from "react";
import app from "nystem";
import { Icon, Tooltip, Wrapper } from "nystem-components";
import { FilesContext, WorkspaceContext, call, favoriteIndex, openPath } from "../../client/workspace";
import FilesMenu from "./menu";
import FilesName from "./name";

const SidebarRow = ({ label, icon, active, path, dropTarget, before, children, ...props }) => (
  <div className={["flex items-center gap-0.5", before && "shadow-[0_-2px_#34d399]"].filter(Boolean).join(" ")}>
    <button
      type="button"
      data-folder={path}
      aria-current={active ? "page" : undefined}
      className={[
        "flex min-w-0 flex-1 items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm select-none",
        path && dropTarget.folder === path
          ? "bg-emerald-900"
          : active
            ? "bg-gray-700 font-semibold text-white"
            : "text-gray-200 hover:bg-gray-800",
      ].join(" ")}
      {...props}
    >
      <Icon title={false} aria-hidden="true" icon={icon} className="size-3.5 shrink-0 text-sky-400" />
      <span className="truncate">{label}</span>
    </button>
    {children}
  </div>
);

const SidebarAction = ({ label, icon, onClick }) => (
  <Tooltip text={label}>
    <button type="button" aria-label={label} className="rounded p-1 text-gray-400 hover:bg-gray-700" onClick={onClick}>
      <Icon title={false} aria-hidden="true" icon={icon} className="size-2.5" />
    </button>
  </Tooltip>
);

const SidebarHeading = ({ children }) => <h2 className="px-2 py-1 text-xs font-semibold text-gray-400">{children}</h2>;

const FilesSidebar = ({ model }) => {
  const { config, run } = useContext(WorkspaceContext);
  const {
    page,
    path,
    library,
    favorites,
    favoriteNames,
    saveFavoriteNames,
    renaming,
    placeFavorites,
    dropTarget,
    setDropTarget,
    menu,
    setMenu,
  } = useContext(FilesContext);
  const { home, cloud, projects, volumes } = config;
  const active = (folder) => page === "files" && path === folder;
  const name = (folder) => (folder === projects ? "Projects" : folder.split("/").at(-1) || "Computer");
  const sortFavorite = (favorite, { button, clientX, clientY }) => {
    if (button !== 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    let dragging = false;
    let target = {};
    const end = () => {
      controller.abort();
      setDropTarget({});
    };
    window.addEventListener(
      "pointermove",
      (event) => {
        dragging ||= Math.hypot(event.clientX - clientX, event.clientY - clientY) >= 5;
        if (!dragging) return;
        const group = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-favorites]");
        target = group ? { favorite: favoriteIndex(group, event.clientY) } : {};
        setDropTarget(target);
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      () => {
        end();
        if (!dragging) return;
        const ignoreClick = (event) => event.stopPropagation();
        window.addEventListener("click", ignoreClick, true);
        setTimeout(() => window.removeEventListener("click", ignoreClick, true));
        if (target.favorite !== undefined) placeFavorites([favorite], target.favorite);
      },
      { signal },
    );
    window.addEventListener("pointercancel", end, { signal });
  };
  const folder = (label, icon, path) => ({
    label,
    icon,
    path,
    dropTarget,
    active: active(path),
    onClick: () => openPath("files", path),
  });

  return (
    <Wrapper renderAs="aside" aria-label="Files sidebar" className={model.className}>
      <section data-favorites className={dropTarget.favorite === favorites.length ? "shadow-[0_2px_#34d399]" : ""}>
        <SidebarHeading>{app.t("Favorites")}</SidebarHeading>
        {favorites.map((favorite, index) => {
          const id = `favorite:${favorite}`;
          const label = favoriteNames[favorite] || name(favorite);
          return renaming === id ? (
            <div key={favorite} className="flex items-center gap-2.5 px-2 py-0.5">
              <Icon title={false} aria-hidden="true" icon="folder" className="size-3.5 shrink-0 text-sky-400" />
              <FilesName
                entry={{ name: label }}
                id={id}
                save={(name) => saveFavoriteNames({ ...favoriteNames, [favorite]: name })}
              />
            </div>
          ) : (
            <SidebarRow
              key={favorite}
              {...folder(label, "folder", favorite)}
              before={dropTarget.favorite === index}
              onPointerDown={(event) => sortFavorite(favorite, event)}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ x: event.clientX, y: event.clientY, favorite });
              }}
            />
          );
        })}
      </section>
      <section className="mt-4">
        <SidebarHeading>{app.t("Locations")}</SidebarHeading>
        {cloud && <SidebarRow {...folder("iCloud Drive", "cloud", cloud)} />}
        <SidebarRow {...folder(name(home), "house", home)} />
        {volumes.map(({ name, path, ejectable }) => (
          <SidebarRow key={path} {...folder(name, "hard-drive", path)}>
            {ejectable && (
              <SidebarAction label={`Eject ${name}`} icon="eject" onClick={() => run(() => call("eject", { path }))} />
            )}
          </SidebarRow>
        ))}
        <SidebarRow {...folder("Trash", "trash", `${home}/.Trash`)} />
      </section>
      <section className="mt-4">
        <SidebarHeading>{app.t("Media")}</SidebarHeading>
        <SidebarRow
          label={app.t("Photos library")}
          icon="images"
          active={library}
          onClick={() => window.history.pushState({}, "", "/workspace/photos")}
        />
        <SidebarRow
          label={app.t("Photo folders")}
          icon="folder"
          active={page === "photos" && !library}
          onClick={() => openPath("photos", `${home}/Pictures`)}
        />
      </section>
      {menu && <FilesMenu key={`${menu.x},${menu.y}`} />}
    </Wrapper>
  );
};

export default FilesSidebar;
