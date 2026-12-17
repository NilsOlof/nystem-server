import { useEffect, useState } from "react";

const FilesScrollbar = ({ list, label }) => {
  const [pointer, setPointer] = useState(null);
  const text = pointer && label(pointer.top / pointer.height);

  useEffect(() => {
    const { current } = list;
    const update = () =>
      setPointer((pointer) => {
        const { scrollTop, scrollHeight, clientHeight: height } = current;
        return pointer && { top: ((scrollTop + height / 2) / scrollHeight) * height, height };
      });
    current.addEventListener("scroll", update);
    return () => current.removeEventListener("scroll", update);
  }, [list]);

  return (
    <>
      <div
        className="absolute inset-y-0 right-0 z-10 w-3.5"
        onWheel={({ deltaY }) => list.current.scrollBy(0, deltaY)}
        onMouseMove={({ clientY }) => {
          const { top, height } = list.current.getBoundingClientRect();
          setPointer({ top: clientY - top, height });
        }}
        onMouseLeave={() => setPointer(null)}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const { current } = list;
          const { currentTarget } = event;
          const { top, height } = current.getBoundingClientRect();
          const { scrollTop, scrollHeight } = current;
          const distance = event.clientY - top - ((scrollTop + height / 2) / scrollHeight) * height;
          const grabbed = Math.abs(distance) <= Math.max(12, (height / scrollHeight) * (height / 2)) ? distance : 0;
          const scroll = ({ clientY }) => {
            const position = clientY - top - grabbed;
            current.scrollTop = (position / height) * current.scrollHeight - height / 2;
            setPointer({ top: Math.max(0, Math.min(position, height)), height });
          };
          if (!grabbed) scroll(event);
          const controller = new AbortController();
          window.addEventListener("mousemove", scroll, { signal: controller.signal });
          window.addEventListener(
            "mouseup",
            ({ target }) => {
              controller.abort();
              if (target !== currentTarget) setPointer(null);
            },
            { signal: controller.signal },
          );
        }}
      />
      {text && (
        <div
          className="pointer-events-none absolute right-6 z-10 max-w-[80%] -translate-y-1/2 truncate rounded-full bg-black/80 px-3 py-1 text-sm text-white"
          style={{ top: Math.max(18, Math.min(pointer.top, pointer.height - 18)) }}
        >
          {text}
        </div>
      )}
    </>
  );
};

export default FilesScrollbar;
