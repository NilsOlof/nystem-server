import { useState } from "react";
import { Wrapper, ContentTypeRender } from "nystem-components";

let overviewWidth = 672;

const StyleGitPanel = ({ model, path }) => {
  const [width, setWidth] = useState(overviewWidth);

  const resize = (value) => {
    overviewWidth = Math.max(384, Math.min(window.innerWidth - 492, value));
    document.documentElement.style.setProperty("--server-overview-width", `${overviewWidth}px`);
    setWidth(overviewWidth);
  };

  return (
    <Wrapper className={model.className}>
      <ContentTypeRender path={path} items={model.item} />
      <div
        role="separator"
        aria-label="Resize project list and workspace"
        aria-orientation="vertical"
        aria-valuemin={384}
        aria-valuemax={window.innerWidth - 492}
        aria-valuenow={width}
        tabIndex={0}
        className="server-overview-divider"
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX);
        }}
        onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          resize(overviewWidth + (event.key === "ArrowLeft" ? -16 : 16));
        }}
      />
    </Wrapper>
  );
};

export default StyleGitPanel;
