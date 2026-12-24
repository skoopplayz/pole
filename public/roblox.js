export function createRobloxPage({ getWisp }) {
  const page = document.createElement("section");
  page.className = "roblox-page";
  const frame = document.createElement("iframe");
  frame.className = "roblox-frame";
  frame.title = "Roblox";
  frame.allow = "autoplay; fullscreen; gamepad; clipboard-read; clipboard-write";
  frame.setAttribute("allowfullscreen", "");
  page.append(frame);

  let launch = {};
  let loadedWisp = "";
  let theme = "";

  const currentWisp = () => {
    try { return typeof getWisp === "function" ? String(getWisp() || "") : ""; } catch { return ""; }
  };

  function cleanLaunch(value = {}) {
    const next = {};
    for (const key of ["placeId", "gameInstanceId", "userId"]) {
      const item = value?.[key];
      if (item) next[key] = String(item);
    }
    return next;
  }

  function playerUrl(nextLaunch, wisp) {
    const url = new URL("/blox/", location.origin);
    for (const [key, value] of Object.entries(nextLaunch)) url.searchParams.set(key, value);
    if (/^wss?:\/\//i.test(wisp)) url.searchParams.set("wisp", wisp);
    return url.href;
  }

  function open(next = {}) {
    const nextLaunch = cleanLaunch(next);
    const wisp = currentWisp();
    const nextUrl = playerUrl(nextLaunch, wisp);
    launch = nextLaunch;
    loadedWisp = wisp;
    if (frame.getAttribute("src") && frame.dataset.url === nextUrl) return;
    frame.dataset.url = nextUrl;
    frame.src = nextUrl;
  }

  function ensureOpen(next = {}) {
    if (Object.keys(cleanLaunch(next)).length) { open(next); return; }
    if (!frame.getAttribute("src")) open({});
  }

  function syncWisp() {
    if (!frame.getAttribute("src")) { open(launch); return; }
    if (currentWisp() === loadedWisp) return;
    open(launch);
  }

  function postTheme() {
    if (!theme) return;
    try { frame.contentWindow?.postMessage({ type: "polestar-theme", theme }, location.origin); } catch {}
  }

  frame.addEventListener("load", postTheme);

  function applyTheme(next) {
    theme = next || "";
    page.dataset.theme = theme;
    postTheme();
  }

  return {
    page,
    frame,
    open,
    ensureOpen,
    syncWisp,
    applyTheme
  };
}
