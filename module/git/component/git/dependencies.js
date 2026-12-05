import React, { useContext, useEffect, useRef, useState } from "react";
import app from "nystem";
import { GitContext } from "../../client/context";

const severityClass = { critical: "text-red-400", high: "text-red-300", moderate: "text-amber-300" };

const Owners = ({ owners }) =>
  owners.length > 0 && (
    <span className="ml-2 font-sans text-gray-400">
      (
      {owners
        .map(({ path, range }) => `${path.split("/").slice(0, 2).join("/")}${range === "*" ? "" : ` ${range}`}`)
        .join(", ")}
      )
    </span>
  );

const recommendationClass = {
  update: "text-emerald-300",
  remove: "text-amber-300",
  replace: "text-amber-300",
  keep: "text-gray-400",
};

const Analysis = ({ analysis, columns }) =>
  analysis ? (
    <tr>
      <td colSpan={columns} className="pb-3 pl-4">
        <div className="space-y-1 border-l-2 border-gray-700 pl-3">
          <div>
            Claude:{" "}
            <span className={analysis.problems ? "text-red-300" : "text-emerald-300"}>
              {analysis.problems ? "Problems found" : "No problems found"}
            </span>
            {" · "}
            <span className={analysis.codeChanges ? "text-amber-300" : "text-emerald-300"}>
              {analysis.codeChanges ? "Code changes needed" : "No code changes needed"}
            </span>
            {analysis.removable && (
              <>
                {" · "}
                <span className="text-amber-300">Can be removed</span>
              </>
            )}
            {" · "}
            <span className={recommendationClass[analysis.recommendation]}>{analysis.recommendation}</span>
          </div>
          <p className="line-clamp-4 whitespace-pre-wrap text-gray-300">{analysis.summary}</p>
          <details>
            <summary className="cursor-pointer text-gray-400 hover:text-gray-200">Details</summary>
            <p className="mt-1 whitespace-pre-wrap text-gray-300">{analysis.consequences}</p>
            <p className="mt-2 whitespace-pre-wrap text-gray-400">{analysis.changes}</p>
          </details>
        </div>
      </td>
    </tr>
  ) : null;

const Choices = ({ steps, selected, setSelected, disabled }) =>
  steps.map(({ id, label }) => (
    <label key={id} className="mr-3 inline-flex cursor-pointer items-center gap-1 whitespace-nowrap">
      <input
        type="checkbox"
        checked={selected.includes(id)}
        disabled={disabled}
        onChange={(event) =>
          setSelected(event.target.checked ? [...selected, id] : selected.filter((item) => item !== id))
        }
      />
      {label}
    </label>
  ));

const GitDependencies = ({ view }) => {
  const [checkCount, setCheckCount] = useState(0);
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState([]);
  const [confirming, setConfirming] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState({});
  const wasRunning = useRef(false);
  const { taskLog, showTaskLog } = useContext(GitContext);

  useEffect(() => {
    let active = true;
    setChecking(true);
    setError("");
    app.connection.emit({ type: "serverDependencies", serverId: view.id, action: "check" }).then((response) => {
      if (!active) return;
      setChecking(false);
      if (response.error) setError(response.error);
      else {
        setResult(response.dependencies);
        setAnalysis(Object.fromEntries((response.analysis || []).map((item) => [item.name, item])));
        if (response.analyzing && !taskLog.open) showTaskLog(true, "Dependency analysis");
        setSelected(response.dependencies.steps.filter(({ kind }) => kind !== "major").map(({ id }) => id));
      }
    });
    return () => {
      active = false;
    };
  }, [view.id, checkCount]);

  useEffect(() => {
    const update = ({ running, action }) => {
      if (action === "Dependency analysis") setAnalyzing(running);
      if (action !== "Dependencies") return;
      if (wasRunning.current && !running) setCheckCount((count) => count + 1);
      wasRunning.current = running;
      setUpdating(running);
    };
    const analyzed = ({ packages }) => setAnalysis(Object.fromEntries(packages.map((item) => [item.name, item])));
    app.connection.on(`serverTaskLog${view.id}`, update);
    app.connection.on(`serverDependencyAnalysis${view.id}`, analyzed);
    return () => {
      app.connection.off(`serverTaskLog${view.id}`, update);
      app.connection.off(`serverDependencyAnalysis${view.id}`, analyzed);
    };
  }, [view.id]);

  const run = async () => {
    setConfirming(false);
    setError("");
    const response = await app.connection.emit({
      type: "serverDependencies",
      serverId: view.id,
      action: "run",
      steps: selected,
    });
    if (response.error) setError(response.error);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-gray-700 bg-gray-800 px-3 py-2">
        <span className="flex-1">Dependencies</span>
        <span role="status" className="text-xs text-gray-400">
          {updating ? "Updating…" : analyzing ? "Analyzing…" : checking ? "Checking packages…" : ""}
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-auto p-3 text-sm scrollbar scrollbar-dark">
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        {!result && checking && <p className="text-gray-400">Running npm outdated and npm audit in the project…</p>}
        {result && (
          <>
            <ul className="space-y-1">
              {result.findings.map((finding) => (
                <li key={finding}>{finding}</li>
              ))}
            </ul>
            {result.manifests.map(({ dir, label, outdated, vulnerable }) => {
              const rows = new Map(outdated.map((item) => [item.name, { ...item, subs: [] }]));
              for (const item of vulnerable)
                if (!item.mains.length)
                  rows.set(item.name, { ...rows.get(item.name), ...item, subs: rows.get(item.name)?.subs || [] });
                else
                  for (const main of item.mains) {
                    if (!rows.has(main.name)) rows.set(main.name, { ...main, subs: [] });
                    rows.get(main.name).subs.push(item);
                  }
              const choices = (name, fixPackage) => (
                <Choices
                  steps={result.steps.filter(
                    (step) =>
                      step.dir === dir &&
                      (step.name === name || (step.kind === "major" && step.name === fixPackage?.name)),
                  )}
                  selected={selected}
                  setSelected={setSelected}
                  disabled={updating}
                />
              );
              return (
                <section key={dir} className="space-y-3">
                  <h3 className="font-bold text-white">{label}</h3>
                  {rows.size > 0 && (
                    <table className="w-full text-left text-xs">
                      <thead className="text-gray-400">
                        <tr>
                          <th className="py-1 pr-3 font-normal">Package</th>
                          <th className="py-1 pr-3 font-normal">Current</th>
                          <th className="py-1 pr-3 font-normal">Wanted</th>
                          <th className="py-1 pr-3 font-normal">Latest</th>
                          <th className="py-1 pr-3 font-normal">Security</th>
                          <th className="py-1 pr-3 font-normal">Update</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...rows.values()].map(
                          ({ name, current, wanted, latest, severity, detail, fixPackage, owners, subs }) => (
                            <React.Fragment key={name}>
                              <tr className="border-t border-gray-700 align-top">
                                <td className="py-1 pr-3">
                                  <div className="font-mono text-white">
                                    {name}
                                    <Owners owners={owners} />
                                  </div>
                                  {detail && <div className="text-gray-500">{detail}</div>}
                                </td>
                                <td className="py-1 pr-3">{current}</td>
                                <td className={`py-1 pr-3 ${wanted && current !== wanted ? "text-emerald-300" : ""}`}>
                                  {wanted}
                                </td>
                                <td className={`py-1 pr-3 ${latest && wanted !== latest ? "text-amber-300" : ""}`}>
                                  {latest}
                                </td>
                                <td className={`py-1 pr-3 ${severityClass[severity] || ""}`}>{severity}</td>
                                <td className="py-1 pr-3">{choices(name, fixPackage)}</td>
                              </tr>
                              <Analysis analysis={analysis[name] || analysis[fixPackage?.name]} columns={6} />
                              {subs.map((sub) => (
                                <React.Fragment key={sub.name}>
                                  <tr className="align-top">
                                    <td className="py-1 pl-5 pr-3">
                                      <div className="font-mono">↳ {sub.name}</div>
                                      <div className="text-gray-500">{sub.detail}</div>
                                    </td>
                                    <td className="py-1 pr-3">{sub.current}</td>
                                    <td colSpan={2} />
                                    <td className={`py-1 pr-3 ${severityClass[sub.severity] || ""}`}>{sub.severity}</td>
                                    <td className="py-1 pr-3">{choices(sub.name, sub.fixPackage)}</td>
                                  </tr>
                                  {!rows.has(sub.fixPackage?.name) && (
                                    <Analysis analysis={analysis[sub.fixPackage?.name]} columns={6} />
                                  )}
                                </React.Fragment>
                              ))}
                            </React.Fragment>
                          ),
                        )}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })}
            {result.steps.length > 0 && (
              <section>
                <button
                  type="button"
                  disabled={!selected.length || checking || updating || analyzing}
                  className={`rounded px-3 py-1 text-white disabled:opacity-50 ${confirming ? "bg-red-600 hover:bg-red-500" : "bg-blue-600 hover:bg-blue-500"}`}
                  onMouseLeave={() => setConfirming(false)}
                  onBlur={() => setConfirming(false)}
                  onClick={() => (confirming ? run() : setConfirming(true))}
                >
                  {confirming
                    ? "Are you sure?"
                    : `Run ${selected.length} selected ${selected.length === 1 ? "step" : "steps"}`}
                </button>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default GitDependencies;
