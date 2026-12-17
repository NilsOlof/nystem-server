import { useEffect, useRef, useState } from "react";
import { cachedThumbnail, isCached, loadThumbnail } from "../../client/thumbnails";

const FilesThumbnail = ({ entry, size = 360, className, style }) => {
  const ref = useRef();
  const [source, setSource] = useState(() => cachedThumbnail(entry, size));
  const { asset, path, modified } = entry;

  useEffect(() => {
    const entry = { asset, path, modified };
    let cancel = () => {};
    const observer = new IntersectionObserver(
      ([{ isIntersecting }]) => {
        cancel();
        if (isIntersecting) {
          const cached = cachedThumbnail(entry, size);
          if (cached) setSource(cached);
          if (!isCached(entry, size)) cancel = loadThumbnail(entry, size, setSource);
        } else if (asset) setSource(undefined);
      },
      { rootMargin: "140px" },
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      cancel();
    };
  }, [asset, path, modified, size]);

  return <img ref={ref} alt="" draggable={false} src={source} className={className} style={style} />;
};

export default FilesThumbnail;
