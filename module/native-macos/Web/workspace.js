const call = (command, body = {}) => window.webkit.messageHandlers.workspace.postMessage({ command, ...body });
const content = document.querySelector("#content");
const error = document.querySelector("#error");

let managerRequest = 0;

const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, action, className, title) => {
  const node = element("button", text, className);
  node.type = "button";
  if (title) node.title = title;
  node.addEventListener("click", action);
  return node;
};
const report = (message = "") => {
  error.textContent = message.message || message;
  error.hidden = !message;
};
const run = async (action) => {
  report();
  try {
    return await action();
  } catch (failure) {
    report(failure);
  }
};
function confirmInline(label, message, action) {
  content.querySelector(".confirmation")?.remove();
  const line = element("div", null, "inline confirmation");
  line.append(
    element("span", message),
    button(
      label,
      () => {
        line.remove();
        run(action);
      },
      "danger",
    ),
    button("Cancel", () => line.remove()),
  );
  content.prepend(line);
  line.lastElementChild.focus();
}

function showProjects(config) {
  const overview = element("section", null, "card");
  const logs = element("pre");
  const label = element("h2", config.name);
  const description = element("p", "Reading manager status…");
  const controls = element("div", null, "actions");
  const start = button("Start server", () => run(() => managerAction("start")), "primary");
  const restart = button("Restart", () =>
    confirmInline("Restart manager", "Restart Nystem Server and its managed processes?", () =>
      managerAction("restart"),
    ),
  );
  const stop = button(
    "Stop",
    () => confirmInline("Stop manager", "Stop Nystem Server and its managed processes?", () => managerAction("stop")),
    "danger",
  );
  controls.append(start, restart, stop);
  overview.append(label, description, controls, logs);
  content.append(overview);
  async function managerAction(command) {
    await call(command);
    await updateManager();
  }

  async function updateManager() {
    const request = ++managerRequest;
    const result = await call("managerState");
    if (request !== managerRequest) return;
    description.textContent = result.status;
    start.disabled = Boolean(result.pid);
    stop.disabled = !result.pid || result.status === "Stopping";
    restart.disabled = stop.disabled;
    const atBottom = logs.scrollTop + logs.clientHeight + 25 >= logs.scrollHeight;
    if (logs.textContent !== result.log) logs.textContent = result.log || "";
    logs.hidden = !result.log;
    if (atBottom) logs.scrollTop = logs.scrollHeight;
  }

  run(updateManager);
  window.addEventListener("managerChanged", () => run(updateManager));
}

window.showNavigationError = report;

run(async () => {
  const config = await call("bootstrap");
  document.querySelector("#workspace-menu").addEventListener("click", ({ target }) => {
    if (target.dataset.dashboard && config.address)
      run(() => call("navigate", { path: new URL(target.dataset.dashboard, config.address).href }));
  });
  showProjects(config);
});
