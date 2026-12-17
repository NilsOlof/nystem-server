import { useContext, useEffect, useRef, useState } from "react";
import app from "nystem";
import { cachedThumbnail } from "../../client/thumbnails";
import { FilesContext, call, entryId } from "../../client/workspace";
import FilesPages from "./pages";

const FilesPreview = ({ list }) => {
  const { entries, preview, setPreview, select } = useContext(FilesContext);
  const [image, setImage] = useState({});
  const [position, setPosition] = useState({});
  const [enlarged, setEnlarged] = useState(false);
  const dialog = useRef();
  const content = useRef();
  const id = entryId(preview);
  const { asset } = preview;
  const pdf = preview.name.toLowerCase().endsWith(".pdf");
  const page = position.id === id ? position.page : 0;
  const pages = image.id === id ? image.pages : undefined;
  const source = image.id === id && image.source ? image.source : cachedThumbnail(preview, 360);
  const failure = image.id === id && image.error;

  useEffect(() => {
    const { current } = list;
    const { clientWidth } = current;
    const opened = current.querySelector('[data-item][aria-selected="true"]');
    const item = opened && `[data-item="${CSS.escape(opened.dataset.item)}"]`;
    const top = opened?.getBoundingClientRect().top;
    dialog.current.showModal();
    call("photoPreview", { open: true });
    return () => {
      call("photoPreview", { open: false });
      const observer = new ResizeObserver(() => {
        if (current.clientWidth === clientWidth) observer.disconnect();
        const restored = item && current.querySelector(item);
        if (restored) current.scrollTop += restored.getBoundingClientRect().top - top;
        const selected = current.querySelector('[data-item][aria-selected="true"]');
        selected?.scrollIntoView({ block: "nearest" });
        selected?.focus({ preventScroll: true });
      });
      observer.observe(current);
    };
  }, [list]);

  useEffect(() => {
    let active = true;
    const thumbnail = async () => ({
      source: await call(asset ? "libraryThumbnail" : "thumbnail", { path: id, large: true }),
    });
    const timer = setTimeout(
      () =>
        (pdf ? call("pdfPage", { path: id, page }).catch(thumbnail) : thumbnail()).then(
          (image) => active && setImage({ id, ...image }),
          (error) => active && setImage({ id, error: error.message }),
        ),
      80,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, asset, pdf, page]);

  const adjacent = (direction) => {
    const files = entries.filter(({ directory }) => !directory);
    const next = files[files.findIndex((entry) => entryId(entry) === id) + direction];
    if (!next || next.pending) return;
    setEnlarged(false);
    setPreview(next);
    select(next);
  };
  const close = async () => {
    await call("photoPreview", { open: false });
    setPreview(null);
  };

  useEffect(() => {
    const arrow = ({ detail }) => adjacent(detail === "previous" ? -1 : 1);
    window.addEventListener("photoPreviewArrow", arrow);
    window.addEventListener("photoFullScreenEnded", close);
    return () => {
      window.removeEventListener("photoPreviewArrow", arrow);
      window.removeEventListener("photoFullScreenEnded", close);
    };
  });

  return (
    <dialog
      ref={dialog}
      aria-label={preview.name}
      className="m-0 h-screen max-h-none w-screen max-w-none bg-black text-white"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={close}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        const turn = { ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (direction) adjacent(direction);
        else if (turn && pages) {
          const { current } = content;
          const { scrollTop, scrollHeight, clientHeight } = current;
          if (enlarged && (turn < 0 ? scrollTop > 0 : scrollTop + clientHeight < scrollHeight - 1)) return;
          if (pages > page + turn && page + turn >= 0) {
            setPosition({ id, page: page + turn });
            current.scrollTop = turn < 0 ? scrollHeight : 0;
          }
        } else if (event.key === " ") close();
        else if (["+", "="].includes(event.key)) setEnlarged(true);
        else if (["-", "0"].includes(event.key)) setEnlarged(false);
        else return;
        event.preventDefault();
      }}
    >
      <div className="flex h-full">
        <div className="relative min-w-0 flex-1">
          <div ref={content} tabIndex={-1} className="h-full overflow-auto">
            {source ? (
              <img
                src={source}
                alt={preview.name}
                className={enlarged ? "w-[180%] max-w-none" : "h-full w-full object-contain"}
              />
            ) : (
              <p className="p-3 text-gray-400">{failure || app.t("Opening…")}</p>
            )}
          </div>
          {pages > 1 && (
            <p className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-3 py-1 text-sm tabular-nums">
              {page + 1} / {pages}
            </p>
          )}
        </div>
        {pages > 1 && (
          <FilesPages
            key={id}
            path={id}
            pages={pages}
            page={page}
            openPage={(page) => {
              setPosition({ id, page });
              content.current.scrollTop = 0;
            }}
          />
        )}
      </div>
    </dialog>
  );
};

export default FilesPreview;
