import React from "react";
import { Wrapper } from "nystem-components";

const Tooltip = ({ text, children }) => (
  <Wrapper className={["group/tooltip", "inline-flex", "[anchor-name:--tooltip]", "[anchor-scope:--tooltip]"]}>
    {children}
    <span
      role="tooltip"
      className="pointer-events-none fixed [position-anchor:--tooltip] [position-area:bottom_span-right] [position-try-fallbacks:flip-inline,flip-block,flip-inline_flip-block] z-50 my-1 hidden whitespace-nowrap rounded border border-gray-600 bg-gray-950 px-2 py-1 text-xs font-normal text-gray-100 shadow-lg group-hover/tooltip:block group-has-[:focus-visible]/tooltip:block"
    >
      {text}
    </span>
  </Wrapper>
);

export default Tooltip;
