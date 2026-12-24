export function createRobloxPage({ openPlayer, openProxyLogin }) {
  const page = document.createElement("section");
  page.className = "roblox-page roblox-launch";
  page.innerHTML = `<div class="roblox-launch-card">
      <span class="roblox-mark"><img src="/roblox-logo.png" alt=""></span>
      <h1>Roblox</h1>
      <p>Roblox runs in its own browser tab so the game engine can stay cross-origin isolated. Search games, paste a game link, or sign in with Roblox there.</p>
      <div class="roblox-launch-actions">
        <button type="button" class="roblox-launch-open"><i data-lucide="play"></i><span>Open Roblox</span></button>
        <button type="button" class="roblox-launch-login"><i data-lucide="log-in"></i><span>Sign in</span></button>
      </div>
    </div>`;
  page.querySelector(".roblox-launch-open").addEventListener("click", () => {
    if (typeof openPlayer === "function") openPlayer();
  });
  page.querySelector(".roblox-launch-login").addEventListener("click", () => {
    if (typeof openProxyLogin === "function") openProxyLogin();
  });
  return {
    page,
    applyTheme() {},
    openLogin() { if (typeof openProxyLogin === "function") openProxyLogin(); },
    closeLogin() {},
    syncWisp() {}
  };
}
