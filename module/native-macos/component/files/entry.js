import { useContext } from "react";
import { Wrapper } from "nystem-components";
import { FilesContext, WorkspaceContext, call, entryId } from "../../client/workspace";

const FilesEntry = ({ entry, renderAs, className, children }) => {
  const { run } = useContext(WorkspaceContext);
  const { photos, selection, select, open, setMenu } = useContext(FilesContext);
  const id = entryId(entry);
  const selected = selection.includes(id);

  return (
    <Wrapper
      renderAs={renderAs}
      role={renderAs === "tr" ? undefined : "option"}
      tabIndex={0}
      aria-label={entry.name}
      aria-selected={selected}
      data-item={id}
      data-folder={entry.directory ? entry.path : undefined}
      className={[className, "cursor-default!"]}
      onClick={(event) => select(entry, event)}
      onDoubleClick={() => open(entry)}
      onPointerDown={({ button, shiftKey, clientX, clientY }) => {
        if (button !== 0 || shiftKey || !entry.path) return;
        const controller = new AbortController();
        const { signal } = controller;
        window.addEventListener(
          "pointermove",
          (event) => {
            if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < 5) return;
            controller.abort();
            run(() => call("drag", { items: selected ? selection : [entry.path] }));
          },
          { signal },
        );
        window.addEventListener("pointerup", () => controller.abort(), { signal });
        window.addEventListener("pointercancel", () => controller.abort(), { signal });
      }}
      onContextMenu={(event) => {
        if (photos) return;
        event.preventDefault();
        if (!selected) select(entry);
        setMenu({ x: event.clientX, y: event.clientY, entry });
      }}
    >
      {children}
    </Wrapper>
  );
};

export default FilesEntry;
