import { useContext, useEffect, useState } from "react";
import { FilesContext } from "../../client/workspace";

const FilesSelectionBox = ({ list }) => {
  const { selection, selectArea } = useContext(FilesContext);
  const [box, setBox] = useState(null);

  useEffect(() => {
    const { current } = list;
    const start = (event) => {
      const { button, shiftKey, metaKey, target } = event;
      const bounds = current.getBoundingClientRect();
      if (button !== 0 || event.clientX >= bounds.left + current.clientWidth) return;
      if (target.closest(shiftKey ? "button, input, dialog" : "[data-item], button, input, dialog")) return;

      const base = shiftKey || metaKey ? selection : [];
      const { clientX: left, clientY: startY } = event;
      const top = startY + current.scrollTop;
      const hits = new Set();
      const controller = new AbortController();
      const { signal } = controller;
      let pointer = event;
      let frame;
      let selected;

      const update = () => {
        frame = requestAnimationFrame(update);
        const { clientX, clientY } = pointer;
        const overflow = Math.min(0, clientY - bounds.top - 24) + Math.max(0, clientY - bounds.bottom + 24);
        current.scrollTop += Math.max(-40, Math.min(40, overflow / 2));
        const originY = top - current.scrollTop;
        const area = {
          left: Math.min(left, clientX),
          right: Math.max(left, clientX),
          top: Math.min(originY, clientY),
          bottom: Math.max(originY, clientY),
        };
        current.querySelectorAll("[data-item]").forEach((item) => {
          const rect = item.getBoundingClientRect();
          if (rect.left < area.right && rect.right > area.left && rect.top < area.bottom && rect.bottom > area.top)
            hits.add(item.dataset.item);
          else hits.delete(item.dataset.item);
        });
        const items = [...hits];
        if (selected !== items.join("\0")) selectArea(items, base);
        selected = items.join("\0");
        const visible = { left: Math.max(area.left, bounds.left), top: Math.max(area.top, bounds.top) };
        setBox({
          ...visible,
          width: Math.max(0, Math.min(area.right, bounds.left + current.clientWidth) - visible.left),
          height: Math.max(0, Math.min(area.bottom, bounds.bottom) - visible.top),
        });
      };
      const stop = () => {
        controller.abort();
        cancelAnimationFrame(frame);
        setBox(null);
        if (!frame) return;
        const click = new AbortController();
        window.addEventListener("click", (event) => event.stopPropagation(), { capture: true, signal: click.signal });
        setTimeout(() => click.abort());
      };
      window.addEventListener("selectstart", (event) => event.preventDefault(), { signal });
      window.addEventListener(
        "pointermove",
        (event) => {
          pointer = event;
          if (!frame && Math.hypot(event.clientX - left, event.clientY - startY) >= 5) update();
        },
        { signal },
      );
      window.addEventListener("pointerup", stop, { signal });
      window.addEventListener("pointercancel", stop, { signal });
    };
    current.addEventListener("pointerdown", start);
    return () => current.removeEventListener("pointerdown", start);
  });

  return box && <div className="pointer-events-none fixed z-20 border border-sky-400 bg-sky-400/20" style={box} />;
};

export default FilesSelectionBox;
