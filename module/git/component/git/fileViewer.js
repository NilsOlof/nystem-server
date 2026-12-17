import { useEffect, useState } from "react";
import { Button, CodeEditor, Icon } from "nystem-components";

const toEditor = ({ value, token }) => ({ value: value.replace(/\r\n?/g, "\n"), token, crlf: value.includes("\r\n") });

const GitFileViewer = ({ file, request, close, changed, setViewerBusy, setDirty }) => {
  const [saved, setSaved] = useState(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(null);
  const confirmed = (name, needed) => {
    if (!needed || confirming === name) {
      setConfirming(null);
      return true;
    }
    setConfirming(name);
  };
  const resetConfirm = { onMouseLeave: () => setConfirming(null), onBlur: () => setConfirming(null) };
  const dirty = Boolean(saved && value !== saved.value);

  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);

  useEffect(() => {
    let active = true;
    request({ action: "previewFile", path: file })
      .then(({ edit }) => {
        if (!active) return;
        const content = toEditor(edit);
        setSaved(content);
        setValue(content.value);
      })
      .catch((error) => active && setError(error.message))
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [file, request]);

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setViewerBusy(true);
    setError("");
    try {
      const { edit } = await request({
        action,
        path: file,
        value: saved?.crlf ? value.replaceAll("\n", "\r\n") : value,
        token: saved?.token,
      });
      if (action === "deleteBrowserFile") close();
      else {
        const content = toEditor(edit);
        setValue(content.value);
        if (action !== "formatBrowserFile") setSaved(content);
      }
      if (action === "saveBrowserFile" || action === "deleteBrowserFile") changed();
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
      setViewerBusy(false);
    }
  };

  return (
    <section aria-label="File editor" className="flex min-h-0 min-w-0 flex-col overflow-auto border-l border-gray-700">
      <div className="flex flex-wrap items-center gap-2 bg-gray-800 px-3 py-2">
        <span title={file} className="min-w-0 truncate font-semibold">
          {file.split("/").at(-1)}
        </span>
        <Button
          size="xs"
          type="primary"
          disabled={busy || !saved || value === saved.value}
          onClick={() => run("saveBrowserFile")}
        >
          Save
        </Button>
        <Button
          size="xs"
          disabled={busy || !saved || value === saved.value}
          onClick={() => {
            setValue(saved.value);
            setError("");
          }}
        >
          Cancel
        </Button>
        <Button
          size="xs"
          type={confirming === "refresh" ? "danger" : "default"}
          disabled={busy}
          {...resetConfirm}
          onClick={() => {
            if (confirmed("refresh", saved && value !== saved.value)) run("previewFile");
          }}
        >
          {confirming === "refresh" ? "Are you sure?" : "Refresh"}
        </Button>
        <Button size="xs" disabled={busy || !saved} onClick={() => run("formatBrowserFile")}>
          Pretty print
        </Button>
        <Button
          size="xs"
          type="danger"
          disabled={busy || !saved}
          {...resetConfirm}
          onClick={() => {
            if (confirmed("delete", true)) run("deleteBrowserFile");
          }}
        >
          {confirming === "delete" ? "Are you sure?" : "Delete"}
        </Button>
        <Button
          size="xs"
          className="ml-auto"
          type={confirming === "close" ? "danger" : "default"}
          aria-label={
            confirming === "close" ? "Discard unsaved changes and close the file editor" : "Close file editor"
          }
          title="Close file editor"
          disabled={busy}
          {...resetConfirm}
          onClick={() => {
            if (confirmed("close", saved && value !== saved.value)) close();
          }}
        >
          {confirming === "close" ? (
            "Are you sure?"
          ) : (
            <Icon icon="xmark" title={false} aria-hidden="true" className="size-4" />
          )}
        </Button>
      </div>
      {error && (
        <p role="alert" className="px-3 py-2 text-red-300">
          {error}
        </p>
      )}
      {busy && !saved && (
        <p role="status" className="p-3">
          Loading file…
        </p>
      )}
      {saved && (
        <div className="min-h-0 flex-1">
          <CodeEditor
            value={value}
            path={file}
            readOnly={busy}
            ariaLabel={`Edit ${file}`}
            onChange={setValue}
            onSave={() => {
              if (value !== saved.value) run("saveBrowserFile");
            }}
          />
        </div>
      )}
    </section>
  );
};

export default GitFileViewer;
