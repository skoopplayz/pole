// "Install as an app" prompt. The browser fires beforeinstallprompt when
// Polestar meets its app install rules (manifest + service worker). An
// installed Polestar opens in standalone mode and uses the Coursera cloak.
const DISMISS_KEY = "polestar-install-dismissed";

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

export function initInstallPrompt() {
  if (isInstalledApp()) return;
  let deferred = null;
  let card = null;

  const hide = () => {
    card?.remove();
    card = null;
  };

  const show = () => {
    if (card || !deferred) return;
    card = document.createElement("aside");
    card.className = "install-prompt";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Install Polestar as an app");
    card.innerHTML = `<img src="/cloak/coursera-192.png" alt="" />
      <div class="install-prompt-text">
        <strong>Install as an app</strong>
        <small>Open Polestar in its own window with the Coursera cloak.</small>
      </div>
      <div class="install-prompt-actions">
        <button type="button" class="primary-button" data-install>Install</button>
        <button type="button" class="secondary-button" data-dismiss>Not now</button>
      </div>`;
    card.querySelector("[data-install]").addEventListener("click", async () => {
      const prompt = deferred;
      if (!prompt) { hide(); return; }
      try {
        await prompt.prompt();
        await prompt.userChoice;
      } catch {}
      deferred = null;
      hide();
    });
    card.querySelector("[data-dismiss]").addEventListener("click", () => {
      try { localStorage.setItem(DISMISS_KEY, "1"); } catch {}
      deferred = null;
      hide();
    });
    document.body.append(card);
  };

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event;
    let dismissed = false;
    try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch {}
    if (!dismissed) show();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    hide();
  });
}
