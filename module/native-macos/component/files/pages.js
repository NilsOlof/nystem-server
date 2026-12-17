import { useEffect, useRef, useState } from "react";
import app from "nystem";
import { call } from "../../client/workspace";

const Page = ({ path, page, selected, onClick }) => {
  const ref = useRef();
  const [source, setSource] = useState();

  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(
      ([{ isIntersecting }]) => {
        if (!isIntersecting) return;
        observer.disconnect();
        call("pdfPage", { path, page, size: 360 }).then(
          ({ source }) => active && setSource(source),
          (error) => console.error("native-macos: Could not read PDF page", error),
        );
      },
      { rootMargin: "300px" },
    );
    observer.observe(ref.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [path, page]);

  useEffect(() => {
    if (selected) ref.current.scrollIntoView({ block: "nearest" });
  }, [selected, source]);

  return (
    <button
      ref={ref}
      type="button"
      aria-label={`${app.t("Page")} ${page + 1}`}
      aria-current={selected ? "page" : undefined}
      className={`block w-full shrink-0 scroll-my-3 overflow-hidden rounded-md bg-white outline-3 outline-offset-2 ${
        selected ? "outline-sky-500" : "outline-transparent hover:outline-gray-500"
      }`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {source ? <img src={source} alt="" draggable={false} className="w-full" /> : <div className="aspect-[1/1.414]" />}
    </button>
  );
};

const FilesPages = ({ path, pages, page, openPage }) => (
  <nav
    aria-label={app.t("Pages")}
    className="flex w-44 shrink-0 cursor-default flex-col gap-3.5 overflow-y-auto border-l border-gray-700 bg-gray-900 p-3.5"
  >
    {Array.from({ length: pages }, (_, index) => (
      <Page key={index} path={path} page={index} selected={index === page} onClick={() => openPage(index)} />
    ))}
  </nav>
);

export default FilesPages;
