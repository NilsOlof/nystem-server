import { useContext } from "react";
import { DateView, Icon } from "nystem-components";
import { FilesContext, formatBytes, openPath } from "../../client/workspace";
import FilesEntry from "./entry";
import FilesFolderSize from "./folderSize";
import FilesName from "./name";
import FilesThumbnail from "./thumbnail";

const columns = [
  ["name", "Name", ""],
  ["size", "Size", "w-32"],
  ["modified", "Modified", "w-44"],
];

const FilesTable = ({ rows, start, before, after }) => {
  const { page, sort, setSort, selection, expanded, toggleExpanded, renaming, dropTarget } = useContext(FilesContext);

  return (
    <table className="w-full table-fixed text-left text-sm">
      <thead className="sticky top-0 z-10 bg-gray-800 text-gray-400">
        <tr className="h-8">
          {columns.map(([id, label, className]) => (
            <th
              key={id}
              className={`${className} px-3 py-1.5 font-medium`}
              aria-sort={sort.id === id ? (sort.descending ? "descending" : "ascending") : undefined}
            >
              <button
                type="button"
                className={`w-full hover:text-white ${id === "size" ? "text-right" : "text-left"}`}
                onClick={() => setSort({ id, descending: sort.id === id && !sort.descending })}
              >
                {label} {sort.id === id && (sort.descending ? "↓" : "↑")}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody data-file-list>
        <tr style={{ height: before }} />
        {rows.map(({ entry, depth }, index) => (
          <FilesEntry
            key={entry.path}
            entry={entry}
            renderAs="tr"
            className={[
              "h-9 select-none outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-sky-500",
              dropTarget.folder === entry.path
                ? "bg-emerald-900"
                : selection.includes(entry.path)
                  ? "bg-blue-900"
                  : `${(start + index) % 2 ? "bg-gray-800/50" : ""} hover:bg-gray-700`,
            ]}
          >
            <td className="px-3 py-1">
              <div className="flex items-center gap-1" style={{ paddingInlineStart: depth * 18 }}>
                {entry.directory ? (
                  <button
                    type="button"
                    aria-label={`${expanded.includes(entry.path) ? "Collapse" : "Expand"} ${entry.name}`}
                    aria-expanded={expanded.includes(entry.path)}
                    className="shrink-0 p-1 text-gray-400 hover:text-white"
                    onPointerDown={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleExpanded(entry.path);
                    }}
                  >
                    <Icon
                      title={false}
                      aria-hidden="true"
                      icon="chevron-right"
                      className={["size-2.5", expanded.includes(entry.path) && "rotate-90"]}
                    />
                  </button>
                ) : (
                  <span className="w-4.5 shrink-0" />
                )}
                <div
                  className={`flex min-h-7 min-w-0 flex-1 items-center gap-2 ${entry.directory ? "cursor-pointer" : ""}`}
                  onClick={(event) => {
                    if (!entry.directory || event.metaKey || event.shiftKey || renaming === entry.path) return;
                    event.stopPropagation();
                    openPath(page, entry.path);
                  }}
                >
                  <span className="grid size-4.5 shrink-0 place-items-center">
                    {entry.image || entry.video ? (
                      <FilesThumbnail entry={entry} className="max-h-full max-w-full" />
                    ) : (
                      <Icon
                        title={false}
                        aria-hidden="true"
                        icon={entry.directory ? "folder" : "file"}
                        className={["size-3.5", entry.directory ? "text-sky-400" : "text-slate-400"]}
                      />
                    )}
                  </span>
                  <FilesName entry={entry} className="truncate" />
                </div>
              </div>
            </td>
            <td className="px-3 text-right tabular-nums text-gray-400">
              {entry.directory ? <FilesFolderSize entry={entry} /> : formatBytes(entry.size)}
            </td>
            <td className="whitespace-nowrap px-3 tabular-nums text-gray-400">
              <DateView value={entry.modified * 1000} model={{ renderAs: "span", dateFormat: "dateTimeLong" }} />
            </td>
          </FilesEntry>
        ))}
        <tr style={{ height: after }} />
      </tbody>
    </table>
  );
};

export default FilesTable;
