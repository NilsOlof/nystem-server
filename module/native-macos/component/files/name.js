import { useContext, useState } from "react";
import { FilesContext, WorkspaceContext, call } from "../../client/workspace";

const FilesName = ({
  entry,
  className,
  id = entry.path,
  save = (name) => call("rename", { path: entry.path, name }),
}) => {
  const { run } = useContext(WorkspaceContext);
  const { renaming, setRenaming } = useContext(FilesContext);
  const [name, setName] = useState(entry.name);

  if (!id || renaming !== id) return <span className={className}>{entry.name}</span>;

  const stop = (event) => event.stopPropagation();
  const close = () => {
    setRenaming("");
    setName(entry.name);
  };
  return (
    <form
      className="w-full min-w-0"
      onClick={stop}
      onDoubleClick={stop}
      onPointerDown={stop}
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          if (name !== entry.name) await save(name);
          setRenaming("");
        });
      }}
    >
      <input
        autoFocus
        required
        value={name}
        aria-label={`Rename ${entry.name}`}
        className="w-full rounded border border-sky-500 bg-black px-1.5 py-0.5 text-sm text-white"
        onFocus={({ target }) => target.select()}
        onChange={({ target }) => setName(target.value)}
        onBlur={() => document.hasFocus() && close()}
        onKeyDown={({ key }) => key === "Escape" && close()}
      />
    </form>
  );
};

export default FilesName;
