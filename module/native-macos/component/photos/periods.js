import { useContext, useLayoutEffect, useRef, useState } from "react";
import app from "nystem";
import { DateView } from "nystem-components";
import { FilesContext } from "../../client/workspace";
import FilesThumbnail from "../files/thumbnail";

const PhotosPeriods = ({ months, error, position, openMonth }) => {
  const { period, setPeriod } = useContext(FilesContext);
  const [anchor, setAnchor] = useState(position);
  const list = useRef();
  const years = period === "years";
  const groups = years
    ? Object.values(Object.groupBy(months || [], ({ created }) => new Date(created * 1000).getFullYear())).map(
        (months) => ({
          ...months.reduce((largest, month) => (month.count > largest.count ? month : largest)),
          index: months[0].index,
          count: months.reduce((sum, { count }) => sum + count, 0),
        }),
      )
    : months || [];
  const current = groups.findLast(({ index }) => index <= anchor)?.index;

  useLayoutEffect(() => {
    list.current.querySelector("[data-current]")?.scrollIntoView({ block: "center" });
  }, [period, current]);

  return (
    <div
      ref={list}
      className="absolute inset-0 grid auto-rows-max grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] content-start gap-4 overflow-auto bg-gray-900 p-3.5"
    >
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {!error && !groups.length && (
        <p className="text-gray-400">{app.t(months ? "No photos available." : "Reading Photos library…")}</p>
      )}
      {groups.map(({ index, created, count, asset, modified }) => (
        <button
          key={index}
          type="button"
          data-current={index === current || undefined}
          className="relative aspect-4/3 overflow-hidden rounded-xl bg-gray-800 text-left hover:brightness-110"
          onClick={() => {
            setAnchor(index);
            if (years) setPeriod("months");
            else openMonth(index);
          }}
        >
          <FilesThumbnail entry={{ asset, modified }} size={720} className="h-full w-full object-cover" />
          <span className="absolute inset-x-0 top-0 flex items-baseline justify-between bg-linear-to-b from-black/60 to-transparent px-4 pt-3 pb-8 text-white">
            <DateView
              value={created * 1000}
              model={{ renderAs: "span", className: "text-xl font-semibold", dateFormat: years ? "YYYY" : "MMM YYYY" }}
            />
            <span className="text-sm">{count}</span>
          </span>
        </button>
      ))}
    </div>
  );
};

export default PhotosPeriods;
