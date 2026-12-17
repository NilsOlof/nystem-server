import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import app from "nystem";
import { Button, ContentTypeRender, DateView, Wrapper } from "nystem-components";
import { FilesContext, call, entryId } from "../../client/workspace";
import FilesEntry from "../files/entry";
import FilesPreview from "../files/preview";
import FilesScrollbar from "../files/scrollbar";
import FilesSelectionBox from "../files/selectionBox";
import FilesThumbnail from "../files/thumbnail";
import PhotosPeriods from "./periods";

const pageSize = 120;
const gap = 10;
const padding = 14;
let epoch = 0;

const PhotosLibrary = ({ model, path }) => {
  const {
    library,
    entries,
    setAssets,
    setVisible,
    period,
    setPeriod,
    filter,
    photoSize,
    selection,
    clearSelection,
    preview,
  } = useContext(FilesContext);
  const [state, setState] = useState({});
  const [search, setSearch] = useState("");
  const [periods, setPeriods] = useState({});
  const [view, setView] = useState({ width: 0, height: 0, first: 0 });
  const list = useRef();
  const offset = useRef(0);
  const session = useRef(0);
  const requested = useRef(new Set());
  const { error, loaded } = state;
  const { width, height, first } = view;
  const total = entries.length;

  const inner = width - 2 * padding;
  const columns = Math.max(1, Math.floor((inner + gap) / (photoSize + gap)));
  const tileHeight = (((inner + gap) / columns - gap) * 3) / 4;
  const rowHeight = tileHeight + gap;
  const firstRow = Math.floor(Math.max(0, Math.min(first, total - 1)) / columns);
  const lastRow = firstRow + Math.ceil(height / rowHeight);
  const start = Math.max(0, firstRow - 3) * columns;
  const end = Math.min(total, (lastRow + 4) * columns);
  const selectedIndex = selection.length ? entries.findIndex((entry) => entryId(entry) === selection.at(-1)) : -1;
  const previewIndex = preview ? entries.findIndex((entry) => entryId(entry) === entryId(preview)) : -1;

  const pageOf = (index) => Math.floor((total - 1 - Math.max(0, Math.min(index, total - 1))) / pageSize);
  const pages = new Set([0]);
  if (loaded && total && width) {
    for (let page = pageOf(end - 1); page <= pageOf(start); page++) pages.add(page);
    if (previewIndex >= 0) pages.add(pageOf(previewIndex - 20)).add(pageOf(previewIndex + 20));
  }
  const needed = [...pages].join();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filter.trim()), 250);
    return () => clearTimeout(timer);
  }, [filter]);

  useEffect(() => {
    if (!library) return;
    session.current = ++epoch;
    requested.current = new Set();
    setState({});
  }, [library, search]);

  useEffect(() => {
    if (!library || !loaded) return;
    const current = session.current;
    call("libraryMonths", { epoch: current }).then(
      (months) => session.current === current && setPeriods({ months }),
      (error) => session.current === current && setPeriods({ error: error.message }),
    );
  }, [library, loaded]);

  useEffect(() => {
    if (!library || error) return;
    const timer = setTimeout(
      () =>
        needed.split(",").forEach((page) => {
          if (requested.current.has(page)) return;
          requested.current.add(page);
          const current = session.current;
          call("library", { epoch: current, offset: page * pageSize, search }).then(
            ({ items, total }) => {
              if (session.current !== current) return;
              setAssets((assets) => {
                const next =
                  page > 0
                    ? [...assets]
                    : Array.from({ length: total }, (_, index) => ({ asset: `pending-${index}`, pending: true }));
                next.splice(total - page * pageSize - items.length, items.length, ...items);
                return next;
              });
              setState({ loaded: true });
            },
            (error) => {
              if (session.current !== current) return;
              requested.current.delete(page);
              setState({ loaded, error: error.message });
            },
          );
        }),
      loaded ? 60 : 0,
    );
    return () => clearTimeout(timer);
  }, [library, search, needed, error, loaded, setAssets]);

  useLayoutEffect(() => {
    if (!library) return;
    const { current } = list;
    const measure = () => setView((view) => ({ ...view, width: current.clientWidth, height: current.clientHeight }));
    measure();
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(current);
    return () => observer.disconnect();
  }, [library]);

  const firstVisible = firstRow * columns;
  const lastVisible = (lastRow + 1) * columns;
  useEffect(() => setVisible([firstVisible, lastVisible]), [setVisible, firstVisible, lastVisible]);

  const updateFirst = () => {
    const { scrollTop } = list.current;
    const row = Math.max(0, Math.floor((scrollTop - padding) / rowHeight));
    offset.current = padding + row * rowHeight - scrollTop;
    if (row !== firstRow) setView((view) => ({ ...view, first: row * columns }));
  };

  useLayoutEffect(() => {
    if (!library || !total) return;
    list.current.scrollTop = list.current.scrollHeight;
  }, [library, total]);

  const layout = useRef({});
  useLayoutEffect(() => {
    const changed = layout.current.columns !== columns || layout.current.rowHeight !== rowHeight;
    const known = layout.current.total === total;
    layout.current = { columns, rowHeight, total };
    if (!library || !total) return;
    if (changed && known) list.current.scrollTop = padding + firstRow * rowHeight - offset.current;
    else if (!known) updateFirst();
  });

  useLayoutEffect(() => {
    if (!library || previewIndex < 0) return;
    const top = Math.floor(previewIndex / columns) * rowHeight + padding;
    const { scrollTop, clientHeight } = list.current;
    list.current.scrollTop = Math.max(top + tileHeight - clientHeight, Math.min(scrollTop, top));
  }, [library, previewIndex, columns, rowHeight, tileHeight]);

  useLayoutEffect(() => {
    if (!library || selectedIndex < 0 || (selectedIndex >= start && selectedIndex < end)) return;
    list.current.scrollTop = Math.floor(selectedIndex / columns) * rowHeight + padding - (height - tileHeight) / 2;
  }, [selectedIndex]);

  if (!library) return <ContentTypeRender path={path} items={model.item} />;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <Wrapper
        ref={list}
        inert={period !== "all"}
        className={model.className}
        style={{ overflowAnchor: "none", scrollbarGutter: "stable" }}
        onScroll={updateFirst}
        onClick={clearSelection}
      >
        {error && (
          <div role="alert" className="sticky top-0 z-10 flex items-center gap-3 bg-gray-900 p-4 text-red-300">
            {error}
            <Button size="xs" onClick={() => setState({ loaded })}>
              {app.t("Retry loading photos")}
            </Button>
          </div>
        )}
        {!total && !error && (
          <p className="p-4 text-gray-400">{app.t(loaded ? "No photos available." : "Reading Photos library…")}</p>
        )}
        <div
          data-file-list
          role="listbox"
          aria-multiselectable="true"
          aria-label={app.t("Photos")}
          className="grid content-start"
          style={{
            gap,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridAutoRows: tileHeight,
            height: total && Math.ceil(total / columns) * rowHeight - gap + 2 * padding,
            padding: `${padding + (start / columns) * rowHeight}px ${padding}px 0`,
          }}
        >
          {entries.slice(start, end).map((entry) =>
            entry.pending ? (
              <div key={entry.asset} className="rounded bg-gray-800" />
            ) : (
              <FilesEntry
                key={entry.asset}
                entry={entry}
                className={[
                  "min-h-0 rounded p-0.5 select-none focus-visible:bg-white/15",
                  selection.includes(entry.asset) && "bg-white/15",
                ]}
              >
                <FilesThumbnail
                  entry={entry}
                  size={photoSize > 180 ? 720 : 360}
                  className="h-full w-full object-contain"
                />
              </FilesEntry>
            ),
          )}
        </div>
        <FilesSelectionBox list={list} />
        {preview && <FilesPreview list={list} />}
      </Wrapper>
      {period === "all" && (
        <FilesScrollbar
          list={list}
          label={(position) => {
            const month = periods.months?.findLast(({ index }) => index <= position * total);
            return (
              month && <DateView value={month.created * 1000} model={{ renderAs: "span", dateFormat: "MMM YYYY" }} />
            );
          }}
        />
      )}
      {period !== "all" && (
        <PhotosPeriods
          {...periods}
          position={Math.floor((firstVisible + Math.min(total, lastVisible)) / 2)}
          openMonth={(index) => {
            list.current.scrollTop = padding + Math.floor(index / columns) * rowHeight;
            setPeriod("all");
          }}
        />
      )}
    </div>
  );
};

export default PhotosLibrary;
