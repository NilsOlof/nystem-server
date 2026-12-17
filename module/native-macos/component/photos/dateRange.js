import { DateView } from "nystem-components";

const PhotosDateRange = ({ entries }) => {
  const dates = entries.filter(({ created }) => created).map(({ created }) => created * 1000);
  if (!dates.length) return null;

  const range = { from: Math.min(...dates), to: Math.max(...dates) };
  const from = new Date(range.from);
  const to = new Date(range.to);
  const sameYear = from.getFullYear() === to.getFullYear();
  const sameMonth = sameYear && from.getMonth() === to.getMonth();

  return (
    <span>
      {" · "}
      {!(sameMonth && from.getDate() === to.getDate()) && (
        <>
          <DateView value={range.from} model={{ renderAs: "span", dateFormat: sameYear ? "MMM D" : "MMM D, YYYY" }} />
          {sameMonth ? "–" : " – "}
        </>
      )}
      <DateView
        value={range.to}
        model={{
          renderAs: "span",
          dateFormat: sameMonth && from.getDate() !== to.getDate() ? "D, YYYY" : "MMM D, YYYY",
        }}
      />
    </span>
  );
};

export default PhotosDateRange;
