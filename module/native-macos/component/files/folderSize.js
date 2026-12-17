import { useContext, useState } from "react";
import { Icon, Tooltip } from "nystem-components";
import { FilesContext, WorkspaceContext, call, formatBytes } from "../../client/workspace";

const FilesFolderSize = ({ entry }) => {
  const { run } = useContext(WorkspaceContext);
  const { folderSizes, setFolderSizes } = useContext(FilesContext);
  const size = folderSizes[entry.path];
  const [loading, setLoading] = useState(false);

  return (
    <button
      type="button"
      disabled={loading}
      className="flex w-full items-center justify-end gap-1.5 hover:text-white"
      aria-label={`Calculate size of ${entry.name}`}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={async (event) => {
        event.stopPropagation();
        setLoading(true);
        await run(async () => {
          const size = await call("folderSize", { path: entry.path });
          setFolderSizes((folderSizes) => ({ ...folderSizes, [entry.path]: size }));
        });
        setLoading(false);
      }}
    >
      <span aria-live="polite">{size !== undefined && formatBytes(size)}</span>
      <Tooltip text="Calculate folder contents size">
        <Icon
          title={false}
          aria-hidden="true"
          icon={loading ? "rotate" : "calculator"}
          className={["size-3.5", loading && "animate-spin"]}
        />
      </Tooltip>
    </button>
  );
};

export default FilesFolderSize;
