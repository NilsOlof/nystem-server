import { useContext, useEffect, useState } from "react";
import { Button } from "nystem-components";
import { WorkspaceContext, call, formatBytes } from "../../client/workspace";

const ActivityInspector = ({ process: { pid, name, parent, owner, cpu }, refresh }) => {
  const { run } = useContext(WorkspaceContext);
  const [files, setFiles] = useState(false);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState({});
  const [confirming, setConfirming] = useState("");
  const [signalled, setSignalled] = useState(false);
  const { details, error } = result;

  useEffect(() => {
    let active = true;
    call("inspect", { pid, files }).then(
      (details) => active && setResult({ details }),
      (error) => active && setResult({ error: error.message }),
    );
    return () => {
      active = false;
    };
  }, [pid, files, request, refresh]);

  const signal = (label, force) => (
    <Button
      key={label}
      size="xs"
      type="danger"
      onMouseLeave={() => setConfirming("")}
      onBlur={() => setConfirming("")}
      onClick={() => {
        if (confirming !== label) {
          setConfirming(label);
          return;
        }
        setConfirming("");
        run(async () => {
          await call("signal", { pid, identity: details.identity, force });
          setSignalled(true);
        });
      }}
    >
      {confirming === label ? "Are you sure?" : label}
    </Button>
  );

  return (
    <section className="m-4 grid gap-3 rounded-lg border border-gray-700 bg-gray-800 p-4 text-sm">
      <h2 className="text-base font-semibold">{name}</h2>
      {signalled && <p className="text-gray-400">Signal sent. Refresh the process list to see the result.</p>}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {!details && !error && <p className="text-gray-400">{`PID ${pid} · Reading process details…`}</p>}
      {details && (
        <>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" onClick={() => setRequest(request + 1)}>
              Refresh details
            </Button>
            {details.path && (
              <Button size="xs" onClick={() => run(() => call("reveal", { items: [details.path] }))}>
                Reveal executable
              </Button>
            )}
            {!files && (
              <Button size="xs" onClick={() => setFiles(true)}>
                Open files and sockets
              </Button>
            )}
            {details.identity && [signal("Quit", false), signal("Force quit", true)]}
          </div>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            {[
              ["PID", pid],
              ["Parent PID", parent],
              ["User ID", owner],
              ["CPU", `${cpu}%`],
              ["Memory", `${formatBytes(details.memory)} · ${details.memoryPercent}%`],
              ["Virtual memory", formatBytes(details.virtualMemory)],
              ["State", details.state],
              ["Elapsed", details.elapsed],
              ["Started", details.started],
              ["Executable", details.path],
              ["Command", details.command],
            ]
              .filter(([, value]) => value !== "")
              .map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-gray-400">{label}</dt>
                  <dd className="wrap-anywhere">{value}</dd>
                </div>
              ))}
          </dl>
          {details.files && (
            <pre className="max-h-[54vh] overflow-auto rounded bg-gray-900 p-2.5 text-xs whitespace-pre-wrap wrap-anywhere">
              {details.files}
            </pre>
          )}
        </>
      )}
    </section>
  );
};

export default ActivityInspector;
