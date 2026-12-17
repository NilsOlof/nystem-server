import { createContext } from "react";

export const WorkspaceContext = createContext(null);
export const FilesContext = createContext(null);

export const isAvailable = () => Boolean(window.webkit?.messageHandlers?.workspace);

export const call = (command, body = {}) => window.webkit.messageHandlers.workspace.postMessage({ command, ...body });

export const openPath = (page, path) =>
  window.history.pushState({}, "", `/workspace/${page}#${path.split("/").map(encodeURIComponent).join("/")}`);

const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const formatBytes = (value) => {
  const index = value && Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return `${sizeFormat.format(value / 1024 ** index)} ${["B", "KB", "MB", "GB", "TB"][index]}`;
};

export const favoriteIndex = (group, y) => {
  const rows = [...group.querySelectorAll("[data-folder]")];
  const index = rows.findIndex((row) => {
    const { top, height } = row.getBoundingClientRect();
    return y < top + height / 2;
  });
  return index < 0 ? rows.length : index;
};

export const entryId = ({ asset, path }) => asset || path;
