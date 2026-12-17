import { useContext, useState, useSyncExternalStore } from "react";
import app from "nystem";
import { Button, ContentTypeRender, Input, Wrapper } from "nystem-components";
import { FilesContext, WorkspaceContext, call, openPath } from "../../client/workspace";
import PhotosPeriodSelect from "../photos/periodSelect";
import FilesSize from "./size";

const subscribeHistory = (update) => {
  window.navigation.addEventListener("currententrychange", update);
  return () => window.navigation.removeEventListener("currententrychange", update);
};

const FilesToolbar = ({ model, path: valuePath }) => {
  const { config, run } = useContext(WorkspaceContext);
  const { page, photos, library, path, hidden, setHidden, grid, setLayout, filter, setFilter, paste } =
    useContext(FilesContext);
  const [location, setLocation] = useState(null);
  const [folderName, setFolderName] = useState(null);
  const canGoBack = useSyncExternalStore(subscribeHistory, () => window.navigation.canGoBack);
  const canGoForward = useSyncExternalStore(subscribeHistory, () => window.navigation.canGoForward);
  const parts = path.split("/").filter(Boolean);
  const openLocation = () => {
    if (location) openPath(page, location.replace(/^~(?=\/|$)/, config.home));
    setLocation(null);
  };

  return (
    <Wrapper renderAs="header" className={model.className}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {!library && (
          <div className="flex items-center gap-1">
            {location === null ? (
              <>
                <Button size="xs" icon="copy" onClick={() => run(() => navigator.clipboard.writeText(path))}>
                  {app.t("Copy path")}
                </Button>
                <Button size="xs" icon="pen" onClick={() => setLocation(path)}>
                  {app.t("Edit path")}
                </Button>
                <nav aria-label="Current folder" className="flex flex-wrap items-center gap-1 py-1 text-sm">
                  <button type="button" className="px-1 hover:underline" onClick={() => openPath(page, "/")}>
                    {app.t("Computer")}
                  </button>
                  {parts.map((part, index) => (
                    <span key={index} className="flex items-center gap-1">
                      <span className="text-gray-500">/</span>
                      <button
                        type="button"
                        className="px-1 hover:underline"
                        onClick={() => openPath(page, `/${parts.slice(0, index + 1).join("/")}`)}
                      >
                        {part}
                      </button>
                    </span>
                  ))}
                </nav>
              </>
            ) : (
              <>
                <Input
                  focus
                  selectAllOnFocus
                  value={location}
                  onChange={setLocation}
                  aria-label={app.t("Go to folder")}
                  className="w-96 max-w-full text-sm"
                  onBlur={() => document.hasFocus() && setLocation(null)}
                  onKeyDown={({ key }) => {
                    if (key === "Enter") openLocation();
                    if (key === "Escape") setLocation(null);
                  }}
                />
                <Button
                  size="xs"
                  icon="arrow-right"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={openLocation}
                >
                  {app.t("Go to folder")}
                </Button>
              </>
            )}
          </div>
        )}
        <ContentTypeRender path={valuePath} items={model.item} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!library && (
          <>
            <Button
              size="xs"
              icon="chevron-left"
              disabled={!canGoBack}
              aria-disabled={!canGoBack}
              onClick={() => canGoBack && window.history.back()}
            >
              {app.t("Back")}
            </Button>
            <Button
              size="xs"
              icon="chevron-right"
              disabled={!canGoForward}
              aria-disabled={!canGoForward}
              onClick={() => canGoForward && window.history.forward()}
            >
              {app.t("Forward")}
            </Button>
            {photos ? (
              <Button size="xs" icon="images" onClick={() => window.history.pushState({}, "", "/workspace/photos")}>
                {app.t("Photos library")}
              </Button>
            ) : (
              <>
                <Button size="xs" icon="arrow-up" onClick={() => openPath(page, `/${parts.slice(0, -1).join("/")}`)}>
                  {app.t("Up")}
                </Button>
                {folderName === null ? (
                  <Button size="xs" icon="folder-plus" onClick={() => setFolderName("")}>
                    {app.t("New folder")}
                  </Button>
                ) : (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      run(async () => {
                        await call("mkdir", { path, name: folderName });
                        setFolderName(null);
                      });
                    }}
                  >
                    <Input
                      focus
                      required
                      value={folderName}
                      onChange={setFolderName}
                      placeholder={app.t("New folder")}
                      aria-label={app.t("New folder")}
                      className="w-36 text-sm"
                      onBlur={() => document.hasFocus() && setFolderName(null)}
                      onKeyDown={({ key }) => key === "Escape" && setFolderName(null)}
                    />
                  </form>
                )}
                <Button size="xs" icon="paste" onClick={paste}>
                  {app.t("Paste")}
                </Button>
                <Button
                  size="xs"
                  icon={grid ? "list" : "table-cells-large"}
                  onClick={() => setLayout(grid ? "list" : "grid")}
                >
                  {app.t(grid ? "List" : "Thumbnails")}
                </Button>
                <Button size="xs" icon={hidden ? "eye-slash" : "eye"} onClick={() => setHidden(!hidden)}>
                  {app.t(hidden ? "Hide hidden" : "Show hidden")}
                </Button>
              </>
            )}
          </>
        )}
        <FilesSize />
        {library && <PhotosPeriodSelect />}
        <Input
          type="search"
          value={filter}
          onChange={setFilter}
          placeholder={app.t(library ? "Search photos" : photos ? "Filter photos" : "Filter files")}
          aria-label={app.t(library ? "Search photos" : photos ? "Filter photos" : "Filter files")}
          title={library ? app.t("Search by date, album, video, screenshot or favorite") : undefined}
          className="w-36 appearance-none rounded border border-gray-800 bg-black px-3 py-1 text-sm"
        />
      </div>
    </Wrapper>
  );
};

export default FilesToolbar;
