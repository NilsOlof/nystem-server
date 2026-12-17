document.addEventListener("siteLogin", ({ detail: session }) => {
  if (chrome.runtime?.id) chrome.storage.local.set({ session });
});
