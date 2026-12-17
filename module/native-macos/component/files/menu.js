import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import app from "nystem";
import { FilesContext, WorkspaceContext, call } from "../../client/workspace";

const FilesMenu = () => {
  const { run } = useContext(WorkspaceContext);
  const { menu, setMenu, selection, open, copy, trash, setPreview, setRenaming, favorites, saveFavorites } =
    useContext(FilesContext);
  const { x, y, entry, favorite } = menu;
  const ref = useRef();

  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight, firstElementChild } = ref.current;
    style.left = `${Math.max(0, Math.min(x, window.innerWidth - offsetWidth))}px`;
    style.top = `${Math.max(0, Math.min(y, window.innerHeight - offsetHeight))}px`;
    firstElementChild.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const close = (event) => {
      if (event.type === "keydown" ? event.key === "Escape" : !ref.current.contains(event.target)) setMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("scroll", close, true);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("scroll", close, true);
      document.removeEventListener("keydown", close);
    };
  }, [setMenu]);

  const item = "block w-full rounded px-2.5 py-1.5 text-left text-sm hover:bg-gray-700 focus-visible:bg-gray-700";
  const actions = favorite
    ? [
        ["Rename", () => setRenaming(`favorite:${favorite}`)],
        ["Remove from favorites", () => saveFavorites(favorites.filter((item) => item !== favorite)), "!text-red-300"],
      ]
    : [
        ["Open", () => open(entry)],
        ["Preview", () => setPreview(entry)],
        ["Reveal in Finder", () => run(() => call("reveal", { items: selection }))],
        ["Copy", () => copy(false)],
        ["Cut", () => copy(true)],
        ...(entry.directory && !favorites.includes(entry.path)
          ? [["Add to favorites", () => saveFavorites([...favorites, entry.path])]]
          : []),
        ["Rename", () => setRenaming(entry.path)],
        [selection.length === 1 ? "Move to Trash" : `Move ${selection.length} items to Trash`, trash, "!text-red-300"],
      ];

  return (
    <div
      ref={ref}
      className="fixed z-20 min-w-44 rounded-lg border border-gray-600 bg-gray-800 p-1 text-gray-200 shadow-2xl"
    >
      {actions.map(([text, action, className]) => (
        <button
          key={text}
          type="button"
          className={[item, className].filter(Boolean).join(" ")}
          onClick={() => {
            setMenu(null);
            action();
          }}
        >
          {app.t(text)}
        </button>
      ))}
    </div>
  );
};

export default FilesMenu;
