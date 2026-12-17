(() => {
  if (window.updateManagerLog) return;
  const bridge = window.webkit.messageHandlers.dashboardTools;
  const style = document.createElement("style");
  style.textContent = `
    .fixed.top-0 :has(> .ml-6) { padding-left: 82px; }
  `;
  document.head.append(style);
  let managerLogReaders = 0;
  window.updateManagerLog = (snapshot) => {
    if (managerLogReaders) {
      window.dispatchEvent(
        new CustomEvent("nystemManagerLog", { detail: JSON.stringify({ ...snapshot, managerPaths }) }),
      );
    }
  };
  window.addEventListener("nystemManagerLogRequest", ({ detail }) => {
    if (!managerPaths.includes(detail)) return;
    managerLogReaders++;
    bridge
      .postMessage("managerLog")
      .then(window.updateManagerLog)
      .catch((error) => {
        console.error("native-macos: Could not read manager log", error);
      });
  });
  window.addEventListener("nystemManagerLogClose", ({ detail }) => {
    if (!managerPaths.includes(detail) || !managerLogReaders) return;
    if (--managerLogReaders === 0) {
      bridge.postMessage("closeManagerLog").catch((error) => {
        console.error("native-macos: Could not close manager log", error);
      });
    }
  });
  window.dispatchEvent(new Event("nystemManagerLogReady"));
})();
