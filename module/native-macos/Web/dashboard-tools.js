(() => {
  if (window.workspaceDropPoint) return;
  const bridge = window.webkit.messageHandlers.dashboardTools;
  const menu = document.createElement("nav");
  const style = document.createElement("style");
  menu.id = "nystem-mac-tools-menu";
  menu.setAttribute("aria-label", "Mac Tools");
  style.textContent = `
    .fixed.top-0:has(#nystem-mac-tools-menu) {
      z-index: 50;
      padding-left: 56px;
      background: #000;
    }
    .fixed.top-0 .max-w-4xl > .ml-5.mr-auto,
    .fixed.top-0 .max-w-4xl > .tracking-tight,
    nav[aria-label="Main menu"] a[href="/host/list"],
    body:has(.fixed.top-0 .max-w-4xl > .ml-5.mr-auto.active) nav[aria-label="Main menu"] .active {
      display: none;
    }
    .fixed.top-0 .ml-6:has(+ #nystem-mac-tools-menu) { display: block; }
    .fixed.top-0 .max-w-4xl > * { order: 1; }
    .fixed.top-0 .max-w-4xl > :is(:first-child, a:has(img)) { order: 0; }
    body:has(#nystem-mac-tools-menu) :is(.server-overview-box, .server-overview-divider) { top: 44px; }
    body:has(#nystem-mac-tools-menu) .server-overview-box .git-workspace { height: calc(100vh - 44px); }
    #nystem-mac-tools-menu {
      display: flex;
      gap: clamp(0.5rem, 1.25vw, 1.25rem);
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
      margin-inline: clamp(0.5rem, 1.25vw, 1.25rem) auto;
      white-space: nowrap;
      color: #9ca3af;
      font-size: 0.75rem;
      font-weight: 500;
    }
    #nystem-mac-tools-menu button { cursor: pointer; }
    #nystem-mac-tools-menu button:hover,
    #nystem-mac-tools-menu button:focus-visible,
    #nystem-mac-tools-menu button[aria-pressed="true"] { color: white; }
    #nystem-mac-tools-panel {
      position: fixed;
      inset: 44px 0 0;
      width: 100%;
      height: calc(100% - 44px);
      z-index: 40;
      background: #111821;
      border: 0;
    }
    #nystem-mac-tools-panel.fullscreen {
      inset: 0;
      height: 100%;
      z-index: 51;
    }
  `;
  document.head.append(style);

  let panel;
  let main;
  let pending = 0;
  let managerLogReaders = 0;

  async function select(page, button) {
    const request = ++pending;
    panel?.remove();
    panel = undefined;
    menu.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    if (main) main.inert = false;
    main = undefined;
    try {
      const url = await bridge.postMessage(page);
      if (request !== pending || page === "close" || !menu.isConnected) return;
      panel = document.createElement("iframe");
      panel.id = "nystem-mac-tools-panel";
      panel.title = button.textContent;
      panel.src = url;
      main = document.querySelector("main.h-full-minus:not([inert])");
      if (main) main.inert = true;
      document.body.append(panel);
      button.setAttribute("aria-pressed", "true");
    } catch (error) {
      console.error("native-macos: Could not open Mac Tools", error);
    }
  }

  for (const [page, label] of [
    ["files", "Files"],
    ["activity", "Activity"],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", (event) => {
      if (event.isTrusted) select(button.getAttribute("aria-pressed") === "true" ? "close" : page, button);
    });
    menu.append(button);
  }
  window.setWorkspaceFullScreen = (active) => panel?.classList.toggle("fullscreen", active);

  function mount() {
    const servers = document.querySelector(".fixed.top-0 .max-w-4xl > .ml-6");
    if (servers && servers.nextElementSibling !== menu) servers.after(menu);
    if (!servers && menu.isConnected) menu.remove();
    if (!servers && panel) select("close");
  }
  new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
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
  mount();
  document.addEventListener(
    "click",
    ({ target }) => {
      if (
        panel &&
        !menu.contains(target) &&
        target.closest("a[href], button:not([aria-expanded]), .ml-6.active")?.closest(".fixed.top-0")
      ) {
        select("close");
      }
    },
    true,
  );
  window.addEventListener("popstate", () => {
    if (panel) select("close");
  });
  window.workspaceDropPoint = (x, y) => {
    if (!panel || document.elementFromPoint(x, y) !== panel) return null;
    const bounds = panel.getBoundingClientRect();
    return [x - bounds.left, y - bounds.top];
  };
})();
