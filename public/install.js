// "Install as an app" is offered by the browser's own install button, next to
// the refresh button in the address bar. Polestar shows no card for it and
// does not block the browser prompt, so the Chrome install button stays there.
// An installed Polestar opens in standalone mode and uses the Coursera cloak.
export function isInstalledApp() {
  try {
    return Boolean(
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.matchMedia?.("(display-mode: window-controls-overlay)")?.matches ||
      navigator.standalone === true
    );
  } catch {
    return false;
  }
}

// Kept for app.js. Nothing to do: the browser shows its own install button.
export function initInstallPrompt() {}
