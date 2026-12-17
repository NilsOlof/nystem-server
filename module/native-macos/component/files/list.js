import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import app from "nystem";
import { Wrapper } from "nystem-components";
import { FilesContext, WorkspaceContext, entryId } from "../../client/workspace";
import FilesGrid from "./grid";
import FilesPreview from "./preview";
import FilesScrollbar from "./scrollbar";
import FilesSelectionBox from "./selectionBox";
import FilesTable from "./table";

const FilesList = ({ model }) => {
  const { config } = useContext(WorkspaceContext);
  const { photos, photoSize, path, rows, grid, loading, failure, preview, lead, clearSelection } =
    useContext(FilesContext);
  const [view, setView] = useState({ width: 0, height: 0, first: 0 });
  const list = useRef();
  const offset = useRef(0);
  const layout = useRef({});
  const { width, height, first } = view;

  const size = photos ? photoSize : config.thumbnailSize;
  const { gapX, gapY, paddingX, paddingY } = !grid
    ? { gapX: 0, gapY: 0, paddingX: 0, paddingY: 0 }
    : photos
      ? { gapX: 10, gapY: 10, paddingX: 14, paddingY: 14 }
      : { gapX: 8, gapY: 16, paddingX: 12, paddingY: 16 };
  const inner = width - 2 * paddingX + gapX;
  const columns = grid ? Math.max(1, Math.floor(inner / (size + (photos ? 0 : 28) + gapX))) : 1;
  const itemHeight = !grid ? 36 : photos ? ((inner / columns - gapX) * 3) / 4 : size + 59;
  const rowHeight = itemHeight + gapY;
  const top = grid ? paddingY : 32;
  const firstRow = Math.floor(Math.max(0, Math.min(first, rows.length - 1)) / columns);
  const start = Math.max(0, firstRow - 3) * columns;
  const end = (firstRow + Math.ceil(height / rowHeight) + 4) * columns;
  const before = (start / columns) * rowHeight;
  const total = Math.ceil(rows.length / columns) * rowHeight;

  useLayoutEffect(() => {
    const { current } = list;
    const measure = () => setView((view) => ({ ...view, width: current.clientWidth, height: current.clientHeight }));
    measure();
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const changed = layout.current.columns !== columns || layout.current.rowHeight !== rowHeight;
    const known = layout.current.path === path;
    layout.current = { columns, rowHeight, path };
    if (changed && known) list.current.scrollTop = firstRow * rowHeight + offset.current;
  });

  useEffect(() => {
    list.current.scrollTop = 0;
    offset.current = 0;
    setView((view) => ({ ...view, first: 0 }));
  }, [path]);

  useLayoutEffect(() => {
    const index = lead ? rows.findIndex(({ entry }) => entryId(entry) === lead) : -1;
    if (index < 0 || (index >= start && index < end)) return;
    list.current.scrollTop = top + Math.floor(index / columns) * rowHeight - (height - itemHeight) / 2;
  }, [lead]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <Wrapper
        ref={list}
        className={model.className}
        style={{ overflowAnchor: "none" }}
        onScroll={() => {
          const { scrollTop } = list.current;
          const row = Math.max(0, Math.floor((scrollTop - top) / rowHeight));
          offset.current = scrollTop - row * rowHeight;
          if (row !== firstRow) setView((view) => ({ ...view, first: row * columns }));
        }}
        onClick={clearSelection}
      >
        {failure && (
          <p role="alert" className="p-4 text-red-300">
            {failure}
          </p>
        )}
        {loading ? (
          !failure && <p className="p-4 text-gray-400">{app.t("Loading folder…")}</p>
        ) : !rows.length ? (
          <p className="p-4 text-gray-400">{app.t("No matching items.")}</p>
        ) : grid ? (
          <FilesGrid
            rows={rows.slice(start, end)}
            style={{
              gap: `${gapY}px ${gapX}px`,
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gridAutoRows: itemHeight,
              height: total - gapY + 2 * paddingY,
              padding: `${paddingY + before}px ${paddingX}px 0`,
            }}
          />
        ) : (
          <FilesTable
            rows={rows.slice(start, end)}
            start={start}
            before={before}
            after={total - Math.min(end, rows.length) * rowHeight}
          />
        )}
        <FilesSelectionBox list={list} />
        {preview && <FilesPreview list={list} />}
      </Wrapper>
      {!loading && top + total > height && (
        <FilesScrollbar
          list={list}
          label={(position) => rows[Math.min(rows.length - 1, Math.floor(position * rows.length))]?.entry.name}
        />
      )}
    </div>
  );
};

export default FilesList;
