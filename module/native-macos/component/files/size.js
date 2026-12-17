import { useContext } from "react";
import { flushSync } from "react-dom";
import app from "nystem";
import { FilesContext, WorkspaceContext, call } from "../../client/workspace";

const keepPosition = (update) => {
  const list = document.querySelector("[data-file-list]")?.parentElement;
  const listTop = list?.getBoundingClientRect().top;
  const item =
    list?.scrollTop &&
    [...list.querySelectorAll("[data-item]")].find((item) => item.getBoundingClientRect().bottom > listTop);
  const top = item && item.getBoundingClientRect().top;
  flushSync(update);
  if (item?.isConnected) list.scrollTop += item.getBoundingClientRect().top - top;
};

const FilesSize = () => {
  const { config, run, updateConfig } = useContext(WorkspaceContext);
  const { photos, library, grid, period, photoSize, setPhotoSize } = useContext(FilesContext);

  const size = photos ? photoSize : config.thumbnailSize;
  const minimum = photos ? 48 : 40;
  const maximum = photos ? 720 : 400;
  const spacing = photos ? 10 : 36;
  const zoom = (direction) => {
    const list = document.querySelector("[data-file-list]");
    const { columnGap, paddingLeft } = getComputedStyle(list);
    const width = list.clientWidth - 2 * parseFloat(paddingLeft) + parseFloat(columnGap);
    const columns = Math.max(1, Math.floor(width / (size + spacing)));
    const step = Math.max(1, Math.round(columns * 0.15)) * direction;
    const next = Math.max(minimum, Math.min(maximum, Math.floor(width / (columns - step)) - spacing));
    keepPosition(() => (photos ? setPhotoSize(next) : updateConfig({ thumbnailSize: next })));
    if (photos) app.storage.setItem({ id: "photoSize", value: String(next) });
    else run(() => call("thumbnailSize", { size: next }));
  };

  return (
    <div className="flex divide-x divide-gray-600 overflow-hidden rounded-full border border-gray-700 bg-gray-800">
      {[
        { label: "Zoom out", icon: "−", direction: -1, limit: minimum },
        { label: "Zoom in", icon: "+", direction: 1, limit: maximum },
      ].map(({ label, icon, direction, limit }) => (
        <button
          key={label}
          type="button"
          title={app.t(label)}
          aria-label={app.t(label)}
          disabled={!grid || size === limit || (library && period !== "all")}
          className="px-3.5 py-0.5 text-lg leading-6 hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent"
          onClick={() => zoom(direction)}
        >
          {icon}
        </button>
      ))}
    </div>
  );
};

export default FilesSize;
