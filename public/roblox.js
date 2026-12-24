export function createRobloxPage({ openProxyLogin, createLoginFrame, getTheme, getWispUrl }) {
  const page = document.createElement("section");
  page.className = "roblox-page";
  page.innerHTML = `<header class="roblox-bar">
      <div class="roblox-heading">
        <span class="roblox-mark"><img src="/roblox-logo.png" alt=""></span>
        <div class="roblox-copy">
          <strong>Roblox</strong>
          <span>Sign in to Roblox here. The game starts as soon as you are signed in.</span>
        </div>
      </div>
      <div class="roblox-actions">
        <button type="button" class="roblox-proxy-login"><i data-lucide="log-in"></i><span>Sign in</span></button>
        <button type="button" class="roblox-reload"><i data-lucide="refresh-cw"></i><span>Reload</span></button>
      </div>
    </header>
    <iframe class="roblox-frame" title="Roblox" allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write"></iframe>
    <div class="roblox-login" hidden>
      <div class="roblox-login-card" role="dialog" aria-modal="true" aria-labelledby="roblox-login-title">
        <header class="roblox-login-head">
          <div>
            <strong id="roblox-login-title">Sign in to Roblox</strong>
            <span>Use your Roblox account. This window closes when you are signed in.</span>
          </div>
          <button type="button" class="roblox-login-close" aria-label="Close sign in" title="Close">×</button>
        </header>
        <iframe class="roblox-login-frame" title="Roblox sign in" allow="autoplay; clipboard-read; clipboard-write"></iframe>
      </div>
    </div>`;
  const frame = page.querySelector(".roblox-frame");
  function hostUrl() {
    let wisp = "";
    try { wisp = typeof getWispUrl === "function" ? String(getWispUrl() || "") : ""; } catch {}
    return /^wss?:\/\//i.test(wisp) ? `/blox/?wisp=${encodeURIComponent(wisp)}` : "/blox/";
  }
  let currentHostUrl = hostUrl();
  frame.src = currentHostUrl;
  function syncWisp() {
    const next = hostUrl();
    if (next === currentHostUrl) return;
    currentHostUrl = next;
    frame.src = next;
  }
  const bar = page.querySelector(".roblox-bar");
  const overlay = page.querySelector(".roblox-login");
  const loginFrameElement = page.querySelector(".roblox-login-frame");
  let loginFrame = null;
  let loginOpen = false;

  function applyTheme(theme) {
    if (!theme) return;
    try {
      const doc = frame.contentDocument;
      if (doc && doc.documentElement) doc.documentElement.dataset.theme = theme;
    } catch {}
    try {
      const loginDoc = loginFrameElement.contentDocument;
      if (loginDoc && loginDoc.documentElement) loginDoc.documentElement.dataset.theme = theme;
    } catch {}
    try { frame.contentWindow?.postMessage({ type: "polestar-theme", theme }, location.origin); } catch {}
  }

  function closeLogin() {
    if (!loginOpen) return;
    loginOpen = false;
    overlay.hidden = true;
  }

  function openLogin() {
    if (loginOpen) return;
    loginOpen = true;
    overlay.hidden = false;
    let started = false;
    try {
      if (!loginFrame && typeof createLoginFrame === "function") {
        loginFrame = createLoginFrame(loginFrameElement);
        if (loginFrame) {
          started = true;
          loginFrame.go("https://www.roblox.com/login");
        }
      } else if (loginFrame) {
        started = true;
        loginFrame.go("https://www.roblox.com/login");
      }
    } catch (error) {
      console.error("Roblox login frame failed", error);
    }
    if (!started) {
      if (typeof openProxyLogin === "function") openProxyLogin();
      closeLogin();
    }
  }

  page.querySelector(".roblox-login-close").addEventListener("click", closeLogin);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) closeLogin(); });
  window.addEventListener("keydown", (event) => { if (event.key === "Escape" && loginOpen) closeLogin(); });

  frame.addEventListener("load", () => {
    applyTheme(typeof getTheme === "function" ? getTheme() : "aurora");
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (event.source === frame.contentWindow && data && data.type === "blox-open-login") {
      openLogin();
      return;
    }
    if (event.source !== frame.contentWindow) return;
    if (data && data.type === "blox-session" && data.signedIn) {
      bar.hidden = true;
      closeLogin();
    }
  });

  page.querySelector(".roblox-proxy-login").addEventListener("click", openLogin);
  page.querySelector(".roblox-reload").addEventListener("click", () => {
    currentHostUrl = hostUrl();
    try { frame.src = currentHostUrl; }
    catch { frame.src = "/blox/"; }
  });
  return { page, applyTheme, openLogin, closeLogin, syncWisp };
}
