import { useState } from "react";
import { Wrapper } from "nystem-components";

const TextErrorDot = ({ model, value }) => {
  const [open, setOpen] = useState(false);

  return (
    <Wrapper className={["group relative inline-flex", model.className]}>
      <button
        type="button"
        aria-label={value}
        aria-expanded={open}
        className="h-3 w-3 cursor-pointer rounded-full bg-red-500 ring-2 ring-red-500/30"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
        onBlur={() => setOpen(false)}
      />
      <span
        role="tooltip"
        className={`absolute top-full left-0 z-20 mt-2 w-max max-w-64 rounded-lg border border-red-900 bg-gray-900 px-3 py-2 text-sm whitespace-pre-line break-words text-red-300 shadow-lg ${open ? "block" : "hidden group-hover:block"}`}
      >
        {value}
      </span>
    </Wrapper>
  );
};

export default TextErrorDot;
