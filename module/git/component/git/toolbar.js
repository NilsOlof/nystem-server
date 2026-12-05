import React, { useContext, useEffect, useState } from "react";
import { Button, ContentTypeRender, Input, Wrapper, Icon } from "nystem-components";
import { GitContext } from "../../client/context";
const GitToolbar = ({ model, path }) => {
  const {
    search,
    setSearch,
    busy,
    edit,
    error,
    branch,
    branches,
    switchBranch,
    openHistory,
    historyOpen,
    fileBrowserOpen,
    toggleFileBrowser,
    dependenciesOpen,
    toggleDependencies,
    locked,
    removeLock,
  } = useContext(GitContext);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const confirmable = (name, action, icon) => ({
    className: ["inline-flex", "h-8", "items-center", "justify-center", confirming === name ? "px-2" : "w-8"],
    onClick: () => setConfirming(action(confirming === name) ? name : null),
    onMouseLeave: () => setConfirming(null),
    onBlur: () => setConfirming(null),
    children:
      confirming === name ? (
        "Are you sure?"
      ) : (
        <Icon title={false} aria-hidden="true" icon={icon} className={["h-4", "w-4"]} />
      ),
  });
  useEffect(() => {
    if (!busy) {
      setLoading(false);
      return;
    }
    const timeout = setTimeout(() => setLoading(true), 150);
    return () => clearTimeout(timeout);
  }, [busy]);
  return (
    <Wrapper className={model.className}>
      <ContentTypeRender path={path} items={model.item || []} />
      <div className="flex items-center gap-1" role="group" aria-label="Git branches">
        {["master", "develop", ...(branches.includes("stage") ? ["stage"] : [])].map((name) => (
          <Button
            key={name}
            size="xs"
            type={branch === name ? "primary" : "default"}
            aria-pressed={branch === name}
            title={branch === name ? `Current branch: ${name}` : `Switch to ${name}`}
            disabled={Boolean(edit) || !branches.includes(name)}
            aria-disabled={busy || Boolean(edit) || !branches.includes(name)}
            onClick={() => switchBranch(name)}
          >
            {name}
          </Button>
        ))}
        {branch !== undefined && !["master", "develop", "stage"].includes(branch) && (
          <span className="text-gray-400">{branch || "Detached HEAD"}</span>
        )}
      </div>
      <Button
        size="xs"
        title="Git history"
        aria-label={confirming === "history" ? "Discard unsaved changes and open Git history" : "Git history"}
        aria-pressed={historyOpen}
        type={confirming === "history" ? "danger" : historyOpen ? "primary" : "default"}
        disabled={!historyOpen && Boolean(edit)}
        aria-disabled={!historyOpen && (busy || Boolean(edit))}
        {...confirmable("history", openHistory, "code-branch")}
      />
      <Button
        size="xs"
        type={confirming === "files" ? "danger" : fileBrowserOpen ? "primary" : "default"}
        title="Project files"
        aria-label={confirming === "files" ? "Discard unsaved changes and toggle project files" : "Project files"}
        aria-pressed={fileBrowserOpen}
        disabled={Boolean(edit)}
        {...confirmable("files", toggleFileBrowser, "folder")}
      />
      <Button
        size="xs"
        type={dependenciesOpen ? "primary" : "default"}
        title="Dependency checks"
        aria-label="Dependency checks"
        aria-pressed={dependenciesOpen}
        disabled={Boolean(edit)}
        className={["inline-flex", "h-8", "w-8", "items-center", "justify-center"]}
        onClick={toggleDependencies}
      >
        <Icon title={false} aria-hidden="true" icon="cubes" className={["h-4", "w-4"]} />
      </Button>
      {locked && (
        <Button
          size="xs"
          type="warning"
          title="Git left index.lock behind. Removes it when no Git command is running."
          aria-disabled={busy}
          onClick={removeLock}
        >
          Remove stale lock
        </Button>
      )}
      <div className="flex-grow">
        <ContentTypeRender path={path} items={model.actions || []} />
      </div>
      <span role="status" className="w-16 shrink-0 text-xs">
        {busy && loading ? "Loading…" : ""}
      </span>
      <Input
        value={search}
        onChange={setSearch}
        placeholder="Search files"
        aria-label="Search files"
        className="w-32 bg-gray-800 text-gray-200"
      />
      {error && (
        <span role="alert" className="text-red-300">
          {error}
        </span>
      )}
    </Wrapper>
  );
};
export default GitToolbar;
