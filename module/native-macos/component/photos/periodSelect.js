import { useContext } from "react";
import app from "nystem";
import { FilesContext } from "../../client/workspace";

const PhotosPeriodSelect = () => {
  const { period, setPeriod } = useContext(FilesContext);

  return (
    <div role="group" className="flex rounded-full border border-gray-700 bg-gray-800 p-0.5 text-sm">
      {[
        { id: "years", label: "Years" },
        { id: "months", label: "Months" },
        { id: "all", label: "All Photos" },
      ].map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-pressed={period === id}
          className={`rounded-full px-4 py-0.5 ${period === id ? "bg-white/15 text-white" : "hover:text-white"}`}
          onClick={() => setPeriod(id)}
        >
          {app.t(label)}
        </button>
      ))}
    </div>
  );
};

export default PhotosPeriodSelect;
