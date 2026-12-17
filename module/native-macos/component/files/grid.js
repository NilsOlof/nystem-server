import { useContext } from "react";
import { FilesContext, WorkspaceContext, entryId } from "../../client/workspace";
import FilesEntry from "./entry";
import FilesName from "./name";
import FilesThumbnail from "./thumbnail";

const FilesGrid = ({ rows, style }) => {
  const { config } = useContext(WorkspaceContext);
  const { photos, photoSize, selection, dropTarget } = useContext(FilesContext);
  const size = photos ? photoSize : config.thumbnailSize;
  const imageSize = size > 180 ? 720 : 360;

  return (
    <div
      data-file-list
      role="listbox"
      aria-multiselectable="true"
      aria-label={photos ? "Photos" : "Files"}
      className="grid content-start"
      style={style}
    >
      {rows.map(({ entry }) => {
        const id = entryId(entry);
        const highlight =
          entry.directory && dropTarget.folder === entry.path
            ? "bg-emerald-900"
            : selection.includes(id)
              ? "bg-white/15"
              : "";
        return photos ? (
          <FilesEntry
            key={id}
            entry={entry}
            className={`relative min-h-0 rounded p-0.5 select-none focus-visible:bg-white/15 ${highlight}`}
          >
            <FilesThumbnail entry={entry} size={imageSize} className="h-full w-full object-contain" />
            {entry.directory && (
              <span className="absolute inset-x-1 bottom-1 truncate rounded bg-black/60 px-1.5 py-0.5 text-center text-sm">
                {entry.name}
              </span>
            )}
          </FilesEntry>
        ) : (
          <FilesEntry
            key={id}
            entry={entry}
            className={[
              "group flex max-w-full min-w-0 flex-col self-start justify-self-center items-center gap-1 text-center text-sm select-none",
              entry.name.startsWith(".") && "opacity-50",
            ]}
          >
            <span
              className={`grid aspect-square max-w-full place-items-center rounded-xl p-2 group-focus-visible:bg-white/15 ${highlight}`}
              style={{ width: size + 16 }}
            >
              <FilesThumbnail
                entry={entry}
                size={imageSize}
                className="max-w-full rounded-lg"
                style={{ maxHeight: size }}
              />
            </span>
            <FilesName
              entry={entry}
              className={`line-clamp-2 max-w-full rounded px-1.5 py-0.5 leading-tight wrap-anywhere ${
                selection.includes(id) ? "bg-[#4259cc] text-white" : ""
              }`}
            />
          </FilesEntry>
        );
      })}
    </div>
  );
};

export default FilesGrid;
