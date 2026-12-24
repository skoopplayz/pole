export function createRobloxPage({ openProxyLogin, getTheme }) {
  const page = document.createElement("section");
  page.className = "roblox-page";
  page.innerHTML = `<header class="roblox-bar">
      <div class="roblox-heading">
        <span class="roblox-mark"><img src="/roblox-logo.png" alt=""></span>
        <div class="roblox-copy">
          <strong>Roblox</strong>
          <span>Sign in through the Polestar proxy. Open the sign-in tab, finish signing in there, then this banner closes by itself.</span>
        </div>
      </div>
      <div class="roblox-actions">
        <button type="button" class="roblox-proxy-login"><i data-lucide="log-in"></i><span>Sign in with proxy</span></button>
        <button type="button" class="roblox-reload"><i data-lucide="refresh-cw"></i><span>Reload</span></button>
      </div>
    </header>
    <iframe class="roblox-frame" title="Roblox" src="/blox/" allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write"></iframe>`;
  const frame = page.querySelector(".roblox-frame");
  const bar = page.querySelector(".roblox-bar");

  function applyTheme(theme) {
    if (!theme) return;
    try {
      const doc = frame.contentDocument;
      if (doc && doc.documentElement) doc.documentElement.dataset.theme = theme;
    } catch {}
    try { frame.contentWindow?.postMessage({ type: "polestar-theme", theme }, location.origin); } catch {}
  }

  frame.addEventListener("load", () => {
    applyTheme(typeof getTheme === "function" ? getTheme() : "aurora");
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && data.type === "blox-session" && data.signedIn) bar.hidden = true;
  });

  page.querySelector(".roblox-proxy-login").addEventListener("click", () => openProxyLogin());
  page.querySelector(".roblox-reload").addEventListener("click", () => {
    try { frame.contentWindow.location.reload(); }
    catch { frame.src = "/blox/"; }
  });
  return { page, applyTheme };
}
