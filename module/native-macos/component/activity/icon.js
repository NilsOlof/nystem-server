import { useEffect, useRef, useState } from "react";
import { Icon, Tooltip } from "nystem-components";
import { call } from "../../client/workspace";

const appearances = new Map();

const loadAppearance = (path) => {
  if (!appearances.has(path)) {
    if (appearances.size >= 256) appearances.delete(appearances.keys().next().value);
    appearances.set(
      path,
      call("processAppearance", { path }).catch(() => ({})),
    );
  }
  return appearances.get(path);
};

const ActivityIcon = ({ executable }) => {
  const ref = useRef();
  const [{ icon, publisher = "Unknown publisher", publisherIcon = "building" }, setAppearance] = useState({});

  useEffect(() => {
    if (!executable) return;
    let active = true;
    const observer = new IntersectionObserver(([{ isIntersecting }]) => {
      if (!isIntersecting) return;
      observer.disconnect();
      loadAppearance(executable).then((appearance) => active && setAppearance(appearance));
    });
    observer.observe(ref.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [executable]);

  return (
    <span ref={ref} className="flex shrink-0 items-center gap-1.5 text-gray-400">
      {icon ? (
        <img src={icon} alt="" className="size-4.5 object-contain" />
      ) : (
        <Icon title={false} aria-hidden="true" icon="gear" className="mx-0.5 size-3.5" />
      )}
      <Tooltip text={publisher}>
        <span role="img" aria-label={publisher} className="grid size-4.5 place-items-center">
          {publisherIcon === "openai" ? (
            <img src="nystem-workspace://local/openai.png" alt="" className="size-4" />
          ) : publisherIcon === "building" && publisher !== "Unknown publisher" ? (
            <span className="text-[9px] font-semibold">
              {publisher
                .split(/\s+/)
                .slice(0, 2)
                .map(([letter]) => letter)
                .join("")
                .toUpperCase()}
            </span>
          ) : (
            <Icon title={false} aria-hidden="true" icon={publisherIcon} className="size-3" />
          )}
        </span>
      </Tooltip>
    </span>
  );
};

export default ActivityIcon;
