import { useContext, useEffect, useState } from "react";
import app from "nystem";
import { Button, Input, Wrapper } from "nystem-components";
import { WorkspaceContext, call, collator, formatBytes } from "../../client/workspace";
import ActivityIcon from "./icon";
import ActivityInspector from "./inspector";

const columns = [
  ["name", "Process", "w-[48%]"],
  ["pid", "PID", "w-[16%]"],
  ["cpu", "CPU", "w-[17%]"],
  ["memory", "Memory", "w-[19%]"],
];

const ActivityView = ({ model }) => {
  const { config, run, updateConfig } = useContext(WorkspaceContext);
  const [processes, setProcesses] = useState([]);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState({ id: "cpu", descending: true });
  const [selected, setSelected] = useState(null);
  const [refreshed, setRefreshed] = useState(0);
  const { activityAutoRefresh } = config;

  useEffect(() => {
    let active = true;
    const update = ({ detail }) => setProcesses(detail);
    call("processes").then(
      (processes) => active && setProcesses(processes),
      (error) => console.error("native-macos: Could not read processes", error),
    );
    if (activityAutoRefresh) call("activityOpen", { open: true });
    window.addEventListener("activityChanged", update);
    return () => {
      active = false;
      window.removeEventListener("activityChanged", update);
      call("activityOpen", { open: false });
    };
  }, [activityAutoRefresh]);

  const visible = processes
    .filter(({ pid, name }) => String(pid).includes(filter) || name.toLowerCase().includes(filter.toLowerCase()))
    .sort((left, right) => {
      const difference = sort.id === "name" ? collator.compare(left.name, right.name) : left[sort.id] - right[sort.id];
      return (sort.descending ? -difference : difference) || left.pid - right.pid;
    });

  return (
    <Wrapper className={model.className}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-700 px-4 py-2.5">
        <h1 className="!text-lg font-semibold">{app.t("Activity")}</h1>
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <Button
            size="xs"
            onClick={() =>
              run(async () => {
                setProcesses(await call("processes"));
                setRefreshed(refreshed + 1);
              })
            }
          >
            {app.t("Refresh")}
          </Button>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={activityAutoRefresh}
              onChange={({ target: { checked } }) =>
                run(async () => {
                  await call("activityOpen", { open: checked, autoRefresh: checked });
                  updateConfig({ activityAutoRefresh: checked });
                })
              }
            />
            {app.t("Auto-refresh")}
          </label>
          <Button size="xs" onClick={() => run(() => call("activityMonitor"))}>
            {app.t("Activity Monitor")}
          </Button>
          <Input
            type="search"
            value={filter}
            onChange={setFilter}
            placeholder={app.t("Find a process")}
            aria-label={app.t("Find a process")}
            className="w-40 appearance-none rounded border border-gray-800 bg-black px-3 py-1 text-sm"
          />
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(250px,0.65fr)]">
        <div className="overflow-auto">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 z-10 bg-gray-800 text-gray-400">
              <tr>
                {columns.map(([id, label, className]) => (
                  <th key={id} className={`${className} px-3 py-1.5 font-medium`}>
                    <button
                      type="button"
                      className="w-full text-left hover:text-white"
                      onClick={() => setSort({ id, descending: sort.id === id ? !sort.descending : id !== "name" })}
                    >
                      {label} {sort.id === id && (sort.descending ? "↓" : "↑")}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((process) => (
                <tr
                  key={process.pid}
                  tabIndex={0}
                  aria-selected={selected?.pid === process.pid}
                  className={
                    selected?.pid === process.pid
                      ? "bg-blue-900"
                      : "even:bg-gray-800/50 hover:bg-gray-700 focus-visible:bg-gray-700"
                  }
                  onClick={() => setSelected(process)}
                  onKeyDown={({ key }) => key === "Enter" && setSelected(process)}
                >
                  <td className="px-3 py-1">
                    <div className="flex items-center gap-1.5">
                      <ActivityIcon key={process.executable} executable={process.executable} />
                      <span className="truncate">{process.name}</span>
                    </div>
                  </td>
                  <td className="px-3 tabular-nums">{process.pid}</td>
                  <td className="px-3 tabular-nums">{process.cpu}%</td>
                  <td className="px-3 tabular-nums">{formatBytes(process.memory)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="overflow-auto border-l border-gray-700">
          {selected ? (
            <ActivityInspector key={selected.pid} process={selected} refresh={refreshed} />
          ) : (
            <p className="p-4 text-gray-400">{app.t("Select a process to inspect it.")}</p>
          )}
        </div>
      </div>
      <footer className="border-t border-gray-700 px-4 py-1 text-sm text-gray-400">
        {`${visible.length} processes`}
      </footer>
    </Wrapper>
  );
};

export default ActivityView;
