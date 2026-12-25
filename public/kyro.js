const OTTAPLAY = "https://www.ottaplay.com";
const LOGIN_URL = OTTAPLAY + "/login?redirect_uri=" + encodeURIComponent(OTTAPLAY + "/#/platform/cloudgame");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STEPS = [
  { id: "open", label: "Connecting", title: "Preparing your game", text: "Getting everything ready…" },
  { id: "account", label: "Setting up", title: "Setting up your game", text: "This can take a moment…" },
  { id: "verify", label: "Checking", title: "Checking your session", text: "This can take a moment…" },
  { id: "email", label: "Waiting", title: "Waiting for your game", text: "This can take up to a minute." },
  { id: "register", label: "Finishing", title: "Finishing setup", text: "Almost ready…" },
  { id: "queue", label: "Queue", title: "In the queue", text: "Waiting for a free slot…" },
  { id: "launch", label: "Starting", title: "Starting the game", text: "Loading your game…" }
];

// Ottaplay does not give a wait time, so estimate it from how the queue moves.
const QUEUE_ESTIMATE_WINDOW = 8 * 60 * 1000;
const QUEUE_MAX_WAIT = 30 * 60 * 1000;

function createQueueTracker(now = () => Date.now()) {
  const startedAt = now();
  const samples = [];
  let position = 0;
  let lastChangeAt = startedAt;
  return {
    startedAt,
    update(pos) {
      const value = Math.max(1, Math.round(Number(pos)) || 1);
      if (value !== position) {
        position = value;
        lastChangeAt = now();
      }
      samples.push({ at: lastChangeAt, pos: position });
      while (samples.length > 2 && now() - samples[0].at > QUEUE_ESTIMATE_WINDOW) samples.shift();
    },
    get position() { return position; },
    get lastChangeAt() { return lastChangeAt; },
    estimate() {
      if (position <= 1) return { kind: "queued", position, readyIn: 0, readyAt: null, rate: 0 };
      let readyIn = null;
      let readyAt = null;
      let rate = 0;
      // Use the first and last samples: the position moved from first to last over that time.
      if (samples.length > 1 && samples[samples.length - 1].pos < samples[0].pos) {
        const moved = samples[0].pos - samples[samples.length - 1].pos;
        const minutes = (samples[samples.length - 1].at - samples[0].at) / 60000;
        if (moved > 0 && minutes > 0.05) {
          rate = moved / minutes;
          readyIn = Math.max(1, Math.ceil((position - 1) / rate));
          readyAt = now() + readyIn * 60000;
        }
      }
      return { kind: "queued", position, readyIn, readyAt, rate };
    }
  };
}

function fatal(message) {
  const error = new Error(message);
  error.kyroFatal = true;
  return error;
}

function randomHex(bytes) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, (value) => value.toString(16).padStart(2, "0")).join("");
}

function frameDocument(iframe) {
  try {
    const doc = iframe.contentDocument;
    if (!doc || doc.URL === "about:blank") return null;
    return doc;
  } catch {
    return null;
  }
}

// The Ottaplay player has a settings button, an FPS/ping info pill and tip
// popups (the "Tip" notifications and gaming tips). The Polestar stream hides
// them.
const PLAYER_HIDE_STYLE_ID = "polestar-ottahide";
const PLAYER_HIDE_STYLE = `
.setting_icon, #videoSetting, .play_info, .gamingtips, .el-notification, .el-message { display:none !important; }
.cloudplay { background:#000 !important; }
.videoContent { display:block !important; visibility:visible !important; opacity:1 !important; z-index:1 !important; }
#remoteVideo { display:block !important; visibility:visible !important; opacity:1 !important; z-index:1 !important; }
`;

function injectPlayerTheme(iframe) {
  const doc = frameDocument(iframe);
  if (!doc || !doc.documentElement) return;
  if (!doc.getElementById(PLAYER_HIDE_STYLE_ID)) {
    const style = doc.createElement("style");
    style.id = PLAYER_HIDE_STYLE_ID;
    style.textContent = PLAYER_HIDE_STYLE;
    (doc.head || doc.documentElement).append(style);
  }
}

function findCloudPlayVm(doc) {
  try {
    const app = doc.querySelector("#app");
    const root = app && app.__vue__;
    if (!root) return null;
    const queue = [root];
    const seen = new Set();
    while (queue.length) {
      const vm = queue.shift();
      if (!vm || seen.has(vm)) continue;
      seen.add(vm);
      const name = vm.$options && vm.$options.name;
      if ((name === "cloudplay" || (vm.display_grade !== undefined && vm.pixels && typeof vm.setDisplayGrade === "function")) &&
          typeof vm.setDisplayGrade === "function") return vm;
      for (const child of vm.$children || []) queue.push(child);
    }
  } catch {}
  return null;
}

// Ottaplay leaves the play route and closes its player after the stream ends
// (cloud play time used up, quit, game taken over or hang up). Polestar then
// leaves the live overlay so the Cloud catalog shows again.
export function cloudPlayEnded(doc) {
  try {
    const vm = findCloudPlayVm(doc);
    if (vm && (vm.has_backed || vm.is_stopping)) return true;
    const app = doc.querySelector("#app");
    const root = app && app.__vue__;
    const route = (vm && vm.$route && vm.$route.name) || (root && root.$route && root.$route.name) || "";
    if (route && route !== "play") return true;
    if (doc.querySelector("#remoteVideo")) return false;
    // A missing video element is not an ended session while the player is still active.
    if (vm && (vm.is_playing || (Number(vm.sc_id) > 0 && !vm.has_backed && !vm.is_stopping))) return false;
    return true;
  } catch {
    return false;
  }
}

function pageError(doc) {
  try {
    return Array.from(doc.querySelectorAll(".erro_msg .box_mes"))
      .filter((el) => el.getClientRects().length)
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean)
      .join(" | ");
  } catch {
    return "";
  }
}

function setField(win, field, value) {
  if (!field) return;
  if (win && win.HTMLInputElement) {
    const descriptor = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value");
    if (descriptor && descriptor.set) descriptor.set.call(field, value);
    else field.value = value;
  } else {
    field.value = value;
  }
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  field.dispatchEvent(new win.Event("change", { bubbles: true }));
  field.dispatchEvent(new win.Event("blur", { bubbles: true }));
}

function launchError(doc) {
  try {
    const toast = doc.querySelector(".el-message");
    const text = toast ? (toast.textContent || "").trim() : "";
    if (text) return text;
  } catch {}
  return pageError(doc);
}

// Fast cloud sign-up: one spare Ottaplay account is made in the background and
// kept for a short time. Credentials stay in this browser only.
const ACCOUNT_POOL_KEY = "polestar-otta-accounts";
const ACCOUNT_POOL_MAX = 1;
const ACCOUNT_POOL_TTL = 20 * 60 * 1000;

// Keep the running game in this browser tab so a refresh restarts it.
const ACTIVE_GAME_KEY = "polestar-cloud-active-game";
function rememberActiveGame(game) {
  if (!game || game.id === undefined || game.id === null || game.id === "") return;
  try {
    sessionStorage.setItem(ACTIVE_GAME_KEY, JSON.stringify({
      id: game.id,
      name: game.name || "Cloud game",
      provider: "ottaplay",
      cover: game.cover || game.img || game.icon || ""
    }));
  } catch {}
}
function forgetActiveGame() {
  try { sessionStorage.removeItem(ACTIVE_GAME_KEY); } catch {}
}
function readActiveGame() {
  try {
    const data = JSON.parse(sessionStorage.getItem(ACTIVE_GAME_KEY) || "null");
    if (data && data.id !== undefined && data.id !== null && data.id !== "" && (data.provider || "ottaplay") === "ottaplay") {
      return { ...data, provider: "ottaplay" };
    }
  } catch {}
  return null;
}

function readAccountPool() {
  try {
    const now = Date.now();
    const list = JSON.parse(localStorage.getItem(ACCOUNT_POOL_KEY) || "[]");
    if (!Array.isArray(list)) return [];
    const fresh = list.filter((account) => account && typeof account.email === "string" && typeof account.password === "string" && now - Number(account.createdAt || 0) < ACCOUNT_POOL_TTL);
    if (fresh.length !== list.length) localStorage.setItem(ACCOUNT_POOL_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    return [];
  }
}

function writeAccountPool(list) {
  try {
    localStorage.setItem(ACCOUNT_POOL_KEY, JSON.stringify(list.slice(0, ACCOUNT_POOL_MAX)));
  } catch {}
}

export function createKyroLauncher({ createFrame, releaseFrame, getHost, request, getSettings }) {
  const loader = document.createElement("div");
  loader.className = "kyro-loader";
  loader.hidden = true;
  loader.innerHTML = `<img class="kyro-loader-bg" alt="" hidden>
    <div class="kyro-loader-page" role="status" aria-label="Loading game">
      <span class="kyro-loader-spinner" aria-hidden="true"></span>
      <p class="kyro-loader-text" aria-live="polite"></p>
      <div class="kyro-loader-actions">
        <button type="button" class="kyro-loader-cancel">Cancel</button>
        <button type="button" class="kyro-loader-retry" hidden>Try again</button>
      </div>
    </div>
    <div class="kyro-live-bar" hidden>
      <img class="kyro-live-logo" src="/ottaplay-logo.png" alt="" />
      <span class="kyro-live-title"></span>
      <span class="kyro-live-hint" role="status" aria-live="polite"></span>
      <button type="button" class="kyro-live-exit">Exit game</button>
    </div>`;
  const endedAlert = document.createElement("div");
  endedAlert.className = "kyro-ended-alert";
  endedAlert.hidden = true;
  endedAlert.setAttribute("role", "alertdialog");
  endedAlert.innerHTML = `<div class="kyro-ended-card"><h2 class="kyro-ended-title"></h2><p class="kyro-ended-text"></p><button type="button" class="kyro-ended-close">Got it</button></div>`;
  endedAlert.querySelector(".kyro-ended-close").onclick = () => { endedAlert.hidden = true; };
  endedAlert.addEventListener("click", (event) => { if (event.target === endedAlert) endedAlert.hidden = true; });
  window.addEventListener("keydown", (event) => { if (event.key === "Escape" && !endedAlert.hidden) endedAlert.hidden = true; });
  document.body.append(endedAlert);
  const endedTitle = endedAlert.querySelector(".kyro-ended-title");
  const endedText = endedAlert.querySelector(".kyro-ended-text");
  function showEndedAlert(title, text) {
    endedTitle.textContent = title;
    endedText.textContent = text;
    endedAlert.hidden = false;
    endedAlert.querySelector(".kyro-ended-close")?.focus({ preventScroll: true });
  }
  const bgEl = loader.querySelector(".kyro-loader-bg");
  const textEl = loader.querySelector(".kyro-loader-text");
  const cancelButton = loader.querySelector(".kyro-loader-cancel");
  const retryButton = loader.querySelector(".kyro-loader-retry");
  const liveBar = loader.querySelector(".kyro-live-bar");
  const liveTitle = loader.querySelector(".kyro-live-title");
  const liveHint = loader.querySelector(".kyro-live-hint");
  const liveExit = loader.querySelector(".kyro-live-exit");

  function hostElement() {
    try { return typeof getHost === "function" ? getHost() : null; } catch { return null; }
  }
  // The loader is a fixed overlay, so it measures the internal panel to stay
  // centered over the page area while the sidebar is open, closed or resized.
  let leftObserver = null;
  let observedPanel = null;
  function pagePanel() {
    const host = hostElement();
    return (host && (host.closest(".internal-panel") || host.parentElement)) || host;
  }
  function syncPanelBox() {
    const panel = pagePanel();
    const rect = panel ? panel.getBoundingClientRect() : null;
    loader.style.setProperty("--kyro-left", `${Math.max(0, Math.round(rect ? rect.left : 0))}px`);
    loader.style.setProperty("--kyro-top", `${Math.max(0, Math.round(rect ? rect.top : 0))}px`);
  }
  function observePanel() {
    const panel = pagePanel();
    if (!panel || panel === observedPanel || typeof ResizeObserver !== "function") return;
    try { leftObserver?.disconnect(); } catch {}
    observedPanel = panel;
    leftObserver = new ResizeObserver(syncPanelBox);
    leftObserver.observe(panel);
  }
  window.addEventListener("resize", syncPanelBox);
  function syncMount() {
    const host = hostElement();
    if (host) host.classList.toggle("is-playing", !loader.hidden);
    // Keep the overlay on the page body so the live game stays visible and
    // above the sidebar even when another internal view is opened.
    if (loader.parentElement !== document.body) document.body.append(loader);
    observePanel();
    syncPanelBox();
  }

  let loading = null;
  let frame = null;
  let currentFrame = null;
  let pixelTimer = null;
  let playerThemeTimer = null;
  let playerThemeObserver = null;
  let busy = false;
  let generation = 0;
  let currentGame = null;
  let coverUrl = "";
  let coverToken = 0;
  let poolFrame = null;
  let poolJob = 0;
  let poolBusy = false;
  let liveStartedAt = 0;

  // ---------- loader ----------
  function setText(text) {
    if (text) textEl.textContent = text;
  }
  function setStep(id) {
    const step = STEPS.find((entry) => entry.id === id) || STEPS[0];
    setText(step.text);
  }
  function queueLabel(tracker) {
    const info = tracker && typeof tracker.estimate === "function" ? tracker.estimate() : { position: tracker?.position || 1, readyIn: null };
    const position = Math.max(1, Number(info.position) || Math.max(1, Number(tracker?.position) || 1));
    let text = position > 1 ? `Position ${position} in the queue.` : "You are next in the queue.";
    if (position > 1) {
      if (Number.isFinite(info.readyIn) && info.readyIn > 0) text += ` Ready in about ${Math.max(1, Math.round(info.readyIn))} min.`;
      else text += " Working out the wait time…";
    } else {
      text += " A game slot will open soon.";
    }
    setText(text);
  }
  function queueTurn() {
    setText("It is your turn. Starting your game…");
  }
  function clearCover() {
    coverToken += 1;
    bgEl.hidden = true;
    bgEl.removeAttribute("src");
    if (coverUrl) {
      try { URL.revokeObjectURL(coverUrl); } catch {}
      coverUrl = "";
    }
  }
  function setCover(game) {
    clearCover();
    const source = game && (game.cover || game.img || game.icon);
    if (!source || typeof request !== "function") return;
    const token = ++coverToken;
    (async () => {
      try {
        const response = source.startsWith("/api/kyro/cover/") || source.startsWith("/") ? await fetch(source) : await request(source);
        if (!response.ok) return;
        const blob = await response.blob();
        if (token !== coverToken) return;
        coverUrl = URL.createObjectURL(blob);
        bgEl.src = coverUrl;
        bgEl.hidden = false;
      } catch {}
    })();
  }

  function resetLoader(game) {
    loader.hidden = false;
    loader.classList.remove("is-live", "has-error");
    liveBar.hidden = true;
    retryButton.hidden = true;
    cancelButton.textContent = "Cancel";
    liveTitle.textContent = game ? game.name : "Cloud game";
    textEl.textContent = "Preparing your game…";
    setCover(game);
    syncMount();
  }

  function startPlayerStyling(iframe) {
    stopPlayerStyling();
    const apply = () => { if (!liveFrame) return; try { injectPlayerTheme(iframe); watchFrameFullscreenKeys(iframe); } catch {} };
    apply();
    playerThemeTimer = setInterval(apply, 900);
    playerThemeObserver = new MutationObserver(apply);
    playerThemeObserver.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
  }

  function stopPlayerStyling() {
    if (playerThemeTimer) { clearInterval(playerThemeTimer); playerThemeTimer = null; }
    playerThemeObserver?.disconnect();
    playerThemeObserver = null;
  }

  function detachFrame() {
    stopPlayerStyling();
    cleanupFullscreenRetry();
    if (pixelTimer) {
      clearInterval(pixelTimer);
      pixelTimer = null;
    }
    liveFrame = null;
    if (currentFrame) {
      try { currentFrame.src = "about:blank"; } catch {}
      if (frame && typeof releaseFrame === "function") {
        try { releaseFrame(frame); } catch {}
      }
      frame = null;
      try { currentFrame.remove(); } catch {}
      currentFrame = null;
    }
  }

  function fail() {
    detachFrame();
    exitCloudFullscreen();
    loader.classList.remove("is-live");
    loader.classList.add("has-error");
    liveBar.hidden = true;
    retryButton.hidden = false;
    cancelButton.textContent = "Close";
    textEl.textContent = "Could not start the game. Try again.";
    syncMount();
  }

  function stop() {
    generation += 1;
    liveStartedAt = 0;
    detachFrame();
    exitCloudFullscreen();
    forgetActiveGame();
    endedAlert.hidden = true;
    loader.hidden = true;
    loader.classList.remove("is-live", "has-error");
    liveBar.hidden = true;
    busy = false;
    clearCover();
    syncMount();
    if (poolEnabled()) window.setTimeout(() => { try { void prepareAccount(); } catch {} }, 700);
  }

  cancelButton.onclick = () => stop();
  liveExit.onclick = () => stop();
  retryButton.onclick = () => {
    const game = currentGame;
    stop();
    if (game) void start(game);
  };

  // ---------- keyboard ----------
  let liveFrame = null;

  // Full screen during a live Cloud game needs two Escape presses to leave,
  // so one accidental press does not drop the game out of full screen. Keyboard
  // Lock keeps the browser from leaving full screen on the first Escape.
  const FULLSCREEN_ESC_PRESSES = 2;
  const FULLSCREEN_ESC_WINDOW_MS = 2500;
  let fsPresses = 0;
  let fsPressTimer = 0;
  let fsLocked = false;
  let fsFrameDoc = null;
  let fsRetryCleanup = null;

  function fullscreenOn() {
    try { return Boolean(document.fullscreenElement); } catch { return false; }
  }
  function livePlaying() {
    return !loader.hidden && loader.classList.contains("is-live");
  }
  function resetFullscreenPresses() {
    fsPresses = 0;
    clearTimeout(fsPressTimer);
    fsPressTimer = 0;
    if (liveHint) liveHint.textContent = "";
  }
  function lockFullscreenEscape() {
    if (fsLocked) return;
    try {
      const keyboard = navigator.keyboard;
      if (!keyboard || typeof keyboard.lock !== "function") return;
      fsLocked = true;
      Promise.resolve(keyboard.lock(["Escape"])).catch(() => { fsLocked = false; });
    } catch { fsLocked = false; }
  }
  function unlockFullscreenEscape() {
    try { if (fsLocked && navigator.keyboard && typeof navigator.keyboard.unlock === "function") navigator.keyboard.unlock(); } catch {}
    fsLocked = false;
  }
  function releaseFullscreenGuard() {
    resetFullscreenPresses();
    unlockFullscreenEscape();
  }
  function syncFullscreenGuard() {
    if (fullscreenOn() && livePlaying()) {
      resetFullscreenPresses();
      lockFullscreenEscape();
    } else {
      releaseFullscreenGuard();
    }
  }
  function exitCloudFullscreen() {
    releaseFullscreenGuard();
    try { if (document.fullscreenElement) void document.exitFullscreen(); } catch {}
  }
  // Make the game fill the screen automatically. The browser only allows this
  // from a click or key press, so try now and retry on the first input if needed.
  function requestCloudFullscreen() {
    if (loader.hidden || fullscreenOn()) return;
    try {
      const result = loader.requestFullscreen({ navigationUI: "hide" });
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {}
  }
  function cleanupFullscreenRetry() {
    const cleanup = fsRetryCleanup;
    fsRetryCleanup = null;
    if (cleanup) cleanup();
  }
  function armFullscreenRetry(iframe) {
    cleanupFullscreenRetry();
    if (fullscreenOn()) return;
    let doc = null;
    try { doc = frameDocument(iframe); } catch {}
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.removeEventListener("pointerdown", retry, true);
      window.removeEventListener("keydown", retry, true);
      try {
        doc?.removeEventListener("pointerdown", retry, true);
        doc?.removeEventListener("keydown", retry, true);
      } catch {}
      if (fsRetryCleanup === cleanup) fsRetryCleanup = null;
    };
    const retry = (event) => {
      if (event && event.target && event.target.closest && event.target.closest(".kyro-live-exit")) return;
      if (!livePlaying() || fullscreenOn()) { cleanup(); return; }
      cleanup();
      requestCloudFullscreen();
    };
    window.addEventListener("pointerdown", retry, true);
    window.addEventListener("keydown", retry, true);
    try {
      if (doc) {
        doc.addEventListener("pointerdown", retry, true);
        doc.addEventListener("keydown", retry, true);
      }
    } catch {}
    fsRetryCleanup = cleanup;
  }
  function handleFullscreenEscape(event) {
    if (event.type !== "keydown" || event.key !== "Escape") return false;
    if (!fullscreenOn() || !livePlaying()) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return true;
    fsPresses += 1;
    clearTimeout(fsPressTimer);
    if (fsPresses >= FULLSCREEN_ESC_PRESSES) {
      exitCloudFullscreen();
      return true;
    }
    const left = FULLSCREEN_ESC_PRESSES - fsPresses;
    if (liveHint) liveHint.textContent = `Press Esc ${left} more time${left === 1 ? "" : "s"} to exit full screen`;
    fsPressTimer = setTimeout(resetFullscreenPresses, FULLSCREEN_ESC_WINDOW_MS);
    return true;
  }
  function watchFrameFullscreenKeys(iframe) {
    let doc = null;
    try { doc = frameDocument(iframe); } catch { return; }
    if (!doc || doc === fsFrameDoc) return;
    fsFrameDoc = doc;
    doc.addEventListener("keydown", handleFullscreenEscape, true);
  }
  document.addEventListener("fullscreenchange", syncFullscreenGuard);

  function focusGame(iframe) {
    try { iframe.focus({ preventScroll: true }); } catch {}
    try { iframe.contentWindow.focus(); } catch {}
  }

  function typingInField() {
    const active = document.activeElement;
    if (!active) return false;
    return Boolean(active.isContentEditable) || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
  }

  // Send keys pressed on the Polestar page into the game when the game frame does not hold focus.
  function forwardKey(event) {
    if (handleFullscreenEscape(event)) return;
    if (!liveFrame || loader.hidden || !loader.classList.contains("is-live")) return;
    if (typingInField()) return;
    if (event.target && event.target.closest && event.target.closest(".kyro-live-exit")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    let win;
    try { win = liveFrame.contentWindow; } catch { return; }
    if (!win) return;
    try {
      win.dispatchEvent(new win.KeyboardEvent(event.type, {
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        which: event.which,
        charCode: event.charCode,
        location: event.location,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        bubbles: true,
        cancelable: true,
        composed: true
      }));
      win.focus();
    } catch {}
  }
  window.addEventListener("keydown", forwardKey, true);
  window.addEventListener("keyup", forwardKey, true);
  liveBar.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    if (liveFrame && loader.classList.contains("is-live")) focusGame(liveFrame);
  });

  // ---------- page probes ----------
  function waitFor(probe, timeout, label, stale) {
    const end = Date.now() + timeout;
    let lastProbeError = null;
    return (async () => {
      for (;;) {
        if (stale()) throw fatal("Cancelled");
        try {
          const value = probe();
          if (value) return value;
        } catch (error) {
          if (error && error.kyroFatal) throw error;
          lastProbeError = error;
        }
        if (Date.now() >= end) {
          throw new Error("Timed out waiting for " + label + (lastProbeError && lastProbeError.message ? " (" + lastProbeError.message + ")" : ""));
        }
        await sleep(150);
      }
    })();
  }

  // ---------- puzzle ----------
  function solvePuzzle(bgImg, pieceImg) {
    const doc = bgImg.ownerDocument;
    const W = bgImg.naturalWidth;
    const H = bgImg.naturalHeight;
    const bgRect = bgImg.getBoundingClientRect();
    const pieceRect = pieceImg.getBoundingClientRect();
    const pieceSize = Math.max(8, Math.round((pieceRect.width * W) / bgRect.width));
    const pieceY = Math.max(0, Math.round(((pieceRect.top - bgRect.top) * H) / bgRect.height));
    const canvas = doc.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bgImg, 0, 0);
    const pixels = ctx.getImageData(0, 0, W, H).data;
    const gray = new Float32Array(W * H);
    for (let i = 0; i < W * H; i += 1) gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
    const edges = new Float32Array(W * H);
    let maxEdge = 0;
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const gx = gray[y * W + x + 1] - gray[y * W + x - 1];
        const gy = gray[(y + 1) * W + x] - gray[(y - 1) * W + x];
        const e = Math.sqrt(gx * gx + gy * gy);
        edges[y * W + x] = e;
        if (e > maxEdge) maxEdge = e;
      }
    }
    if (maxEdge) for (let i = 0; i < edges.length; i += 1) edges[i] /= maxEdge;
    const pieceCanvas = doc.createElement("canvas");
    pieceCanvas.width = pieceSize;
    pieceCanvas.height = pieceSize;
    const pctx = pieceCanvas.getContext("2d", { willReadFrequently: true });
    pctx.drawImage(pieceImg, 0, 0, pieceSize, pieceSize);
    const pd = pctx.getImageData(0, 0, pieceSize, pieceSize).data;
    const alpha = new Float32Array(pieceSize * pieceSize);
    for (let i = 0; i < pieceSize * pieceSize; i += 1) alpha[i] = pd[i * 4 + 3] > 20 ? 1 : 0;
    const mask = new Float32Array(pieceSize * pieceSize);
    for (let y = 0; y < pieceSize; y += 1) {
      for (let x = 0; x < pieceSize; x += 1) {
        const i = y * pieceSize + x;
        const right = x + 1 < pieceSize ? alpha[i + 1] : 0;
        const down = y + 1 < pieceSize ? alpha[i + pieceSize] : 0;
        if (alpha[i] !== right || alpha[i] !== down) mask[i] = 1;
      }
    }
    let best = -1;
    let bestX = 8;
    const yStart = Math.max(0, pieceY - 14);
    for (let x = 8; x <= W - pieceSize - 4; x += 1) {
      let score = 0;
      for (let dy = 0; dy < 29; dy += 1) {
        const y0 = yStart + dy;
        if (y0 < 0 || y0 + pieceSize > H) continue;
        for (let py = 0; py < pieceSize; py += 1) {
          const row = (y0 + py) * W + x;
          const mrow = py * pieceSize;
          for (let px = 0; px < pieceSize; px += 1) {
            if (mask[mrow + px]) score += edges[row + px];
          }
        }
      }
      if (score > best) {
        best = score;
        bestX = x;
      }
    }
    return { offset: bestX, width: W, pieceSize, pieceY };
  }

  async function slidePuzzle(iframe, root, offset, pieceSize, width, stale) {
    const win = iframe.contentWindow;
    const doc = root.ownerDocument;
    const track = root.querySelector(".registration-puzzle-track");
    const thumb = root.querySelector(".registration-puzzle-thumb");
    if (!track || !thumb) throw new Error("The security check controls are missing.");
    const maximum = Math.max(0, track.clientWidth - thumb.offsetWidth);
    const progress = Math.max(0, Math.min(1, offset / Math.max(1, width - pieceSize)));
    const target = Math.max(5, Math.min(maximum, Math.round(progress * maximum)));
    const rect = thumb.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    const startY = rect.top + rect.height / 2;
    const send = (node, type, x) => node.dispatchEvent(new win.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: x,
      clientY: startY,
      screenX: x,
      screenY: startY,
      button: 0,
      buttons: type === "mouseup" ? 0 : 1
    }));
    send(thumb, "mousedown", startX);
    await sleep(40);
    for (let i = 1; i <= 20; i += 1) {
      if (stale()) throw fatal("Cancelled");
      send(doc, "mousemove", startX + (target * i) / 20);
      await sleep(16);
    }
    await sleep(40);
    send(doc, "mouseup", startX + target);
  }

  // Find the game key that the site's Play button sends to its launch API.
  function readGameKey(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      if (!root) return null;
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const vm = queue.shift();
        if (!vm || seen.has(vm)) continue;
        seen.add(vm);
        const game = vm.game;
        if (game && typeof game === "object") {
          const key = game.game_key || game.gameKey;
          if (typeof key === "string" && key) return key;
        }
        for (const child of vm.$children || []) queue.push(child);
      }
    } catch {}
    return null;
  }

  // The site loads its game SDK on each page before it can start a game.
  function sdkReady(iframe) {
    try {
      const win = iframe.contentWindow;
      const sdk = win && win.sdk;
      return Boolean(sdk && typeof sdk.isInitialized === "function" && sdk.isInitialized());
    } catch {
      return false;
    }
  }

  // Ottaplay's grades are 6 Speed, 7 Standard, 8 High, 9 Very-High and 10 Top.
  // The Settings choice sets the target grade; higher grades use more cloud
  // bandwidth and server resources. Ottaplay may refuse them on new accounts.
  const STANDARD_PIXELS = 7;
  const QUALITY_TARGETS = { standard: 7, high: 8, veryhigh: 9, top: 10 };
  const QUALITY_LABELS = { 6: "Speed", 7: "Standard", 8: "High", 9: "Very-High", 10: "Top" };

  function preferredCloudGrade() {
    try {
      const key = String(getSettings?.()?.cloudStreamQuality || "standard");
      return QUALITY_TARGETS[key] || STANDARD_PIXELS;
    } catch { return STANDARD_PIXELS; }
  }

  // Keep the Ottaplay player at the selected grade and hide its quality menu.
  function lockCloudPixels(doc, allowSet) {
    const vm = findCloudPlayVm(doc);
    if (!vm) return;
    const target = preferredCloudGrade();
    const label = (vm.pixels && vm.pixels[target]) || QUALITY_LABELS[target] || "Standard";
    if (!vm.__polestarLock) {
      const original = vm.setDisplayGrade;
      vm.__polestarLock = { original, target, scId: 0, attempts: 0, lastTry: 0 };
      vm.setDisplayGrade = function () {
        vm.display_grade = vm.__polestarLock.target;
        return original();
      };
    }
    const state = vm.__polestarLock;
    if (state.target !== target) {
      state.target = target;
      state.attempts = 0;
      state.lastTry = 0;
    }
    if (Number(vm.display_grade) !== target) vm.display_grade = target;
    const keys = Object.keys(vm.pixels || {});
    if (keys.length !== 1 || keys[0] !== String(target) || vm.pixels[target] !== label) {
      vm.pixels = { [target]: label };
    }
    if (!allowSet) return;
    const video = doc.querySelector("#remoteVideo");
    const ready = Boolean((video && video.videoWidth > 0) || vm.is_playing);
    const scId = Number(vm.sc_id) || 0;
    if (!ready || scId <= 0 || Number(vm.org_display_grade) === target) return;
    if (state.scId !== scId) {
      state.scId = scId;
      state.attempts = 0;
      state.lastTry = 0;
    }
    const now = Date.now();
    if (state.attempts >= 3 || now - state.lastTry < 1500) return;
    state.lastTry = now;
    state.attempts += 1;
    try { vm.setDisplayGrade(); } catch {}
  }

  // Adaptive stream quality (optional). Start at the selected grade, lower it
  // when the video drops frames, and raise it back up when the stream is smooth.
  function adaptiveQuality() {
    try { return Boolean(getSettings?.()?.cloudAdaptiveQuality); } catch { return false; }
  }

  function adaptiveState(vm) {
    const target = preferredCloudGrade();
    let state = vm.__polestarAdaptive;
    if (!state || state.target !== target) {
      let grades = Object.keys(vm.pixels || {}).map(Number).filter((grade) => Number.isFinite(grade) && grade <= target).sort((a, b) => a - b);
      if (!grades.length) grades = [6, 7, 8, 9, 10].filter((grade) => grade <= target);
      state = { target, grades, total: 0, dropped: 0, ratio: 0, sampled: false, lastSample: 0, lastChange: 0, low: 0, high: 0, lastSc: 0, seeded: false };
      vm.__polestarAdaptive = state;
    }
    return state;
  }

  function applyGrade(vm, state, grade) {
    try {
      vm.display_grade = grade;
      vm.setDisplayGrade();
      state.lastChange = Date.now();
      state.low = 0;
      state.high = 0;
    } catch {}
  }

  function adaptStreamQuality(doc, allowSet) {
    const vm = findCloudPlayVm(doc);
    if (!vm) return;
    const state = adaptiveState(vm);
    const video = doc.querySelector("#remoteVideo");
    const ready = Boolean((video && video.videoWidth > 0) || vm.is_playing);
    const scId = Number(vm.sc_id) || 0;
    const now = Date.now();
    if (state.lastSc !== scId) {
      state.lastSc = scId;
      state.total = 0;
      state.dropped = 0;
      state.ratio = 0;
      state.sampled = false;
      state.lastSample = 0;
      state.lastChange = 0;
      state.low = 0;
      state.high = 0;
      state.seeded = false;
    }
    if (!allowSet || !ready || scId <= 0) return;
    const current = Number(vm.display_grade) || STANDARD_PIXELS;
    if (!state.seeded) {
      state.seeded = true;
      const startGrade = state.grades.includes(state.target) ? state.target : state.grades[state.grades.length - 1];
      if (Number.isFinite(startGrade) && current !== startGrade) applyGrade(vm, state, startGrade);
      state.lastSample = now;
      return;
    }
    if (now - state.lastSample < 1000) return;
    state.lastSample = now;
    let dt = 0;
    let dd = 0;
    try {
      const quality = video && typeof video.getVideoPlaybackQuality === "function" ? video.getVideoPlaybackQuality() : null;
      if (quality) {
        const totalNow = Number(quality.totalVideoFrames) || 0;
        const droppedNow = Number(quality.droppedVideoFrames) || 0;
        if (totalNow >= state.total) {
          dt = totalNow - state.total;
          dd = Math.max(0, droppedNow - state.dropped);
        }
        state.total = totalNow;
        state.dropped = droppedNow;
      }
    } catch {}
    if (dt <= 4) return;
    state.ratio = dd / dt;
    state.sampled = true;
    const worse = state.ratio > 0.08;
    const better = state.ratio < 0.02;
    state.low = worse ? state.low + 1 : 0;
    state.high = better ? state.high + 1 : 0;
    if (now - state.lastChange < 5000) return;
    const below = state.grades.filter((grade) => grade < current);
    const above = state.grades.filter((grade) => grade > current);
    if (state.low >= 3 && below.length) {
      applyGrade(vm, state, below[below.length - 1]);
    } else if (state.high >= 5 && above.length) {
      applyGrade(vm, state, above[0]);
    }
  }

  // Keep the game video visible if its wrapper loses size or visibility.
  function ensurePlayerWindow(doc) {
    try {
      const video = doc.querySelector("#remoteVideo");
      if (!video) return;
      const win = doc.defaultView || window;
      for (let node = video; node && node !== doc.documentElement; node = node.parentElement) {
        const style = win.getComputedStyle(node);
        if (style.display === "none") node.style.setProperty("display", "block", "important");
        if (style.visibility === "hidden") node.style.setProperty("visibility", "visible", "important");
        if (Number(style.opacity) === 0) node.style.setProperty("opacity", "1", "important");
      }
      const rect = video.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        const wrap = video.parentElement;
        if (wrap) {
          wrap.style.setProperty("position", "fixed", "important");
          wrap.style.setProperty("inset", "0", "important");
          wrap.style.setProperty("width", "100%", "important");
          wrap.style.setProperty("height", "100%", "important");
          wrap.style.setProperty("z-index", "1", "important");
        }
        video.style.setProperty("width", "100%", "important");
        video.style.setProperty("height", "100%", "important");
      }
    } catch {}
  }

  function startPixelLock(iframe, stale) {
    if (pixelTimer) clearInterval(pixelTimer);
    let endedChecks = 0;
    const apply = () => {
      if (stale()) {
        if (pixelTimer) clearInterval(pixelTimer);
        pixelTimer = null;
        return;
      }
      const current = frameDocument(iframe);
      // A blank frame after the stream started means Ottaplay closed the player.
      if (!current || cloudPlayEnded(current)) {
        endedChecks += 1;
        // Wait a moment so a short re-render or quality change does not close a live game.
        if (endedChecks < 3) return;
        const elapsed = liveStartedAt ? Date.now() - liveStartedAt : 0;
        const limited = elapsed >= 18 * 60 * 1000;
        stop();
        if (limited) showEndedAlert("20 minute limit reached", "Ottaplay closed this game because the 20 minute cloud play limit was reached. Pick a game to start a new 20 minute session.");
        else showEndedAlert("Game session ended", "Ottaplay closed this game session. Pick a game to play again.");
        return;
      }
      endedChecks = 0;
      ensurePlayerWindow(current);
      if (liveStartedAt) {
        const left = 20 * 60 * 1000 - (Date.now() - liveStartedAt);
        if (left > 0 && left <= 60 * 1000) liveHint.textContent = "Less than 1 minute left in this 20-minute session";
      }
      if (adaptiveQuality()) adaptStreamQuality(current, true);
      else lockCloudPixels(current, true);
    };
    apply();
    pixelTimer = setInterval(apply, 1000);
  }

  // Find the site's queue component that holds the live queue state.
  function findQueueVm(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      if (!root) return null;
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const vm = queue.shift();
        if (!vm || seen.has(vm)) continue;
        seen.add(vm);
        const name = vm.$options && vm.$options.name;
        // The queue component is global: check that it also has the queue fields.
        if (name === "queue" && "play_queue_id" in vm && typeof vm.playQueue === "function") return vm;
        for (const child of vm.$children || []) queue.push(child);
      }
    } catch {}
    return null;
  }

  // Read the queue state from the Ottaplay page: the queue component or the visible queue popup.
  function readQueue(doc) {
    const vm = findQueueVm(doc);
    const queued = Boolean(vm && Number(vm.play_queue_id) > 0);
    if (queued) {
      const pos = Math.max(1, Number(vm.pos) || 1);
      if (vm.success_pup && Number(vm.time) > -1) return { state: "turn", position: pos, vm };
      return { state: "waiting", position: pos, vm };
    }
    const popup = doc.querySelector(".play_queue .pos_text");
    if (popup && popup.getClientRects().length) {
      const match = (popup.textContent || "").match(/\d+/);
      return { state: "waiting", position: match ? Number(match[0]) : 1, vm };
    }
    return null;
  }

  // Click the site's "play" button when our turn comes. Do not let the site auto-cancel it.
  function takeTurn(doc, vm) {
    if (vm && vm.success_pup) {
      // Keep the site's 30 second turn window from closing while the play click is sent.
      if (vm.time !== null && vm.time !== undefined) {
        try { vm.time = Math.max(Number(vm.time) || 0, 30); } catch {}
      }
      try { if (typeof vm.playGame === "function") vm.playGame(vm.play_queue_id); } catch {}
      return;
    }
    const button = doc.querySelector(".queue_pup .primary-btn");
    if (button && button.getClientRects().length) button.click();
  }

  // Wait for the site's own player to start the stream, following its progress text.
  // When Ottaplay puts the launch in a queue, show the position and an estimate.
  async function waitForPlayer(iframe, stale, onStep) {
    const start = Date.now();
    let deadline = start + 90000;
    const readyAt = start + 8000;
    const tracker = createQueueTracker();
    let queued = false;
    let turn = false;
    let stopped = false;
    let lastToast = "";
    let lastWait = null;
    let lastCancelAt = 0;
    while (Date.now() < deadline) {
      if (stale()) throw fatal("Cancelled");
      const current = frameDocument(iframe);
      if (!current) {
        await sleep(300);
        continue;
      }
      if (adaptiveQuality()) adaptStreamQuality(current, false);
      else lockCloudPixels(current, false);
      const video = current.querySelector("#remoteVideo");
      if (video && video.videoWidth > 0 && !video.paused) return true;
      // Wait until the site's queue state is known (it starts with /jyapi/myqueue).
      if (!queued && Date.now() < readyAt) {
        await sleep(200);
        continue;
      }
      const queue = readQueue(current);
      if (queue) {
        if (!queued) {
          queued = true;
          if (onStep) onStep("queue");
        }
        // Keep waiting while Ottaplay holds the queue; stop when the queue is gone.
        stopped = false;
        lastWait = Date.now();
        deadline = lastWait + 30000;
        if (Date.now() - start > QUEUE_MAX_WAIT) {
          throw new Error("The queue is too long right now. Try again later.");
        }
        tracker.update(queue.position || 1);
        if (queue.state === "turn") {
          if (!turn) {
            turn = true;
            queueTurn(tracker);
          }
          takeTurn(current, queue.vm);
        } else {
          turn = false;
          queueLabel(tracker);
        }
        // If the site shows the queue but has no queue record yet, keep our queue for up to 30 s.
        if (!queue.vm && lastWait && Date.now() - lastWait > 30000) {
          stopped = true;
          deadline = Math.min(deadline, Date.now() + 8000);
          await sleep(400);
          continue;
        }
        await sleep(250);
        continue;
      }
      if (queued && !stopped) {
        // The queue is gone (the site may have moved this launch to the player page). Give it a moment.
        stopped = true;
        deadline = Math.min(deadline, Date.now() + 8000);
      }
      // Show the site's own error, but ignore old toasts that are still on the page.
      const toast = launchError(current);
      if (toast && toast !== lastToast) {
        lastToast = toast;
        if (!queued || !/already in the queue/i.test(toast)) throw new Error(toast);
      }
      await sleep(400);
    }
    return false;
  }

  async function openMailbox() {
    const response = await fetch("/api/kyro/mail/session", { method: "POST", signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.address || !data.token) throw new Error((data && data.error) || "Temporary mail is unavailable. Try again in a moment.");
    return data;
  }

  // ---------- fast sign-up: keep one spare Ottaplay account ready ----------
  function poolEnabled() {
    try { return Boolean(getSettings?.()?.cloudAccountPool); } catch { return false; }
  }
  function takePooledAccount() {
    const list = readAccountPool();
    const account = list.shift();
    if (account) writeAccountPool(list);
    return account || null;
  }
  function cleanupPoolFrame() {
    if (!poolFrame) return;
    const entry = poolFrame;
    poolFrame = null;
    try { entry.iframe.src = "about:blank"; } catch {}
    try { if (entry.frame && typeof releaseFrame === "function") releaseFrame(entry.frame); } catch {}
    try { entry.iframe.remove(); } catch {}
  }
  function cancelPoolJob() {
    poolJob += 1;
    poolBusy = false;
    cleanupPoolFrame();
  }
  async function prepareAccount() {
    if (!poolEnabled() || poolBusy || busy || liveFrame || !getHost?.()) return false;
    if (readAccountPool().length >= ACCOUNT_POOL_MAX) return true;
    poolJob += 1;
    const id = poolJob;
    poolBusy = true;
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-pool-frame";
    iframe.title = "Cloud account setup";
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.allow = "autoplay";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:700px;visibility:hidden;pointer-events:none;";
    document.body.append(iframe);
    let frameObj = null;
    try {
      frameObj = await createFrame(iframe);
      if (id !== poolJob) return false;
      poolFrame = { iframe, frame: frameObj };
      const account = await signUp(frameObj, iframe, () => id !== poolJob, {});
      if (id !== poolJob || !account) return false;
      const list = readAccountPool();
      if (list.length < ACCOUNT_POOL_MAX) writeAccountPool([{ ...account, createdAt: Date.now() }, ...list]);
      return true;
    } catch (error) {
      console.warn("[kyro] spare account was not made:", error?.message || error);
      return false;
    } finally {
      if (id === poolJob) {
        cleanupPoolFrame();
        poolBusy = false;
      } else {
        try { if (frameObj && typeof releaseFrame === "function") releaseFrame(frameObj); } catch {}
        try { iframe.remove(); } catch {}
      }
    }
  }

  // Sign in with an account made earlier in the background.
  async function loginAccount(frameObj, iframe, stale, account, { onStep, onText } = {}) {
    const doc = () => frameDocument(iframe);
    if (onStep) onStep("open");
    if (onText) onText("Preparing your game…");
    frameObj.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const email = current.querySelector("#email");
      const password = current.querySelector("#password");
      const button = current.querySelector('button[onclick="login()"]');
      return email && password && button && email.getClientRects().length ? current : null;
    }, 45000, "the sign-in page", stale);
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) throw new Error("The sign-in page closed. Try again.");
    setField(frameWindow, loginDoc.querySelector("#email"), account.email);
    setField(frameWindow, loginDoc.querySelector("#password"), account.password);
    await sleep(150);
    const loginButton = loginDoc.querySelector('button[onclick="login()"]');
    if (!loginButton) throw new Error("The sign-in button was not found.");
    loginButton.click();
    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      if (!current.querySelector("#email")) return current;
      const toast = current.querySelector(".el-message");
      const message = toast ? (toast.textContent || "").trim() : "";
      if (message) throw new Error(message);
      const popup = pageError(current);
      if (popup) throw new Error(popup);
      return null;
    }, 45000, "the saved account to sign in", stale);
    if (onText) onText("Preparing your game…");
  }

  async function start(game) {
    if (busy) return;
    cancelPoolJob();
    busy = true;
    currentGame = game;
    const session = ++generation;
    detachFrame();
    resetLoader(game);
    rememberActiveGame(game);
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-frame";
    iframe.title = game && game.name ? game.name : "Cloud game";
    iframe.allow = "autoplay; fullscreen; gamepad";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    currentFrame = iframe;
    loader.insertBefore(iframe, loader.firstChild);
    requestCloudFullscreen();
    textEl.textContent = "";
    try {
      frame = await createFrame(iframe);
    } catch (error) {
      console.error("[kyro]", error);
      if (session === generation) fail();
      return;
    }
    if (session !== generation) {
      if (frame && typeof releaseFrame === "function") {
        try { releaseFrame(frame); } catch {}
      }
      frame = null;
      return;
    }
    try {
      await run(game, iframe, session);
    } catch (error) {
      if (session === generation) {
        console.error("[kyro]", error);
        fail();
      }
    }
  }

  async function signUp(frameObj, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    const step = (id, text) => { if (onStep) onStep(id); if (onText && text) onText(text); };

    // 1. Open the sign-up page.
    step("open", "Preparing your game…");
    frameObj.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      return current.querySelector(".register-link-btn") ? current : null;
    }, 60000, "Ottaplay to open. Check that Polestar is connected to Wisp.", stale);

    // 2. Switch to the register form and fill it.
    step("account", "Setting up your game…");
    loginDoc.querySelector(".register-link-btn").click();

    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      return email && email.getClientRects().length ? current : null;
    }, 15000, "the sign-up form", stale);

    if (onText) onText("Setting up your game…");
    const mail = await openMailbox();
    const nickname = "Player" + randomHex(3);
    const password = "Aa1!" + randomHex(4);
    const form = doc();
    if (!form) throw new Error("The sign-up form closed. Try again.");
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) throw new Error("The sign-up form closed. Try again.");
    setField(frameWindow, form.querySelector("#nickname"), nickname);
    setField(frameWindow, form.querySelector("#email_register"), mail.address);
    setField(frameWindow, form.querySelector("#password_register"), password);
    setField(frameWindow, form.querySelector("#confirm_password"), password);
    const dropdown = form.querySelector("#dropdownButton");
    if (dropdown) {
      dropdown.click();
      const option = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const list = current.querySelector("#dropdownContent");
        const target = list && (list.querySelector('p[data-value="Malaysia"]') || list.querySelector('[data-value="Malaysia"]'));
        return target && target.getClientRects().length ? target : null;
      }, 6000, "the country list", stale).catch(() => null);
      if (option) option.click();
    }
    const agree = form.querySelector("#statecheck_register");
    if (agree && !agree.checked) agree.click();
    await sleep(150);

    // 3. Request the email code and solve the slide puzzle.
    step("verify", "Checking your session…");
    const verifyButton = form.querySelector("#verify");
    if (!verifyButton) throw new Error("The verify button was not found.");
    verifyButton.click();

    let verified = false;
    let lastStatus = "";
    for (let attempt = 1; attempt <= 3 && !verified; attempt += 1) {
      const puzzle = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const popup = pageError(current);
        if (popup) throw fatal(popup);
        const root = current.querySelector("#registrationPuzzle");
        if (!root) return null;
        if (root.classList.contains("is-failed")) {
          const status = ((root.querySelector(".registration-puzzle-status") || {}).textContent || "").trim();
          if (/too many|try again later/i.test(status)) throw fatal("Ottaplay rate limited the security check. Wait a minute and try again.");
          return null;
        }
        if (!root.classList.contains("is-ready")) return null;
        const bg = root.querySelector(".registration-puzzle-background");
        const piece = root.querySelector(".registration-puzzle-piece");
        if (!bg || !piece || !bg.naturalWidth || !piece.naturalWidth) return null;
        const rect = bg.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return null;
        return { root, bg, piece };
      }, 50000, "the security check", stale);
      const solution = solvePuzzle(puzzle.bg, puzzle.piece);
      await slidePuzzle(iframe, puzzle.root, solution.offset, solution.pieceSize, solution.width, stale);
      const outcome = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const popup = pageError(current);
        if (popup) throw fatal(popup);
        const root = current.querySelector("#registrationPuzzle");
        if (!root) return null;
        if (root.classList.contains("is-verified")) return { ok: true };
        if (root.classList.contains("is-failed")) return { ok: false, status: ((root.querySelector(".registration-puzzle-status") || {}).textContent || "").trim() };
        return null;
      }, 12000, "the security check result", stale);
      if (outcome.ok) {
        verified = true;
        break;
      }
      lastStatus = outcome.status || "";
      if (/too many|try again later/i.test(lastStatus)) throw fatal("Ottaplay rate limited the security check. Wait a minute and try again.");
      await sleep(1500);
    }
    if (!verified) throw new Error(lastStatus ? "The security check was not accepted: " + lastStatus : "The security check was not accepted. Try again.");

    // 4. Wait for the email code.
    step("email", "This can take up to a minute.");
    let code = null;
    const mailDeadline = Date.now() + 95000;
    while (!code && Date.now() < mailDeadline) {
      if (stale()) throw fatal("Cancelled");
      const current = doc();
      const popup = current && pageError(current);
      if (popup) throw fatal(popup);
      try {
        const response = await fetch("/api/kyro/mail/code?token=" + encodeURIComponent(mail.token), { signal: AbortSignal.timeout(15000) });
        if (response.status === 404) throw fatal("The temporary mail session expired. Try again.");
        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data && data.code) code = String(data.code);
        }
      } catch (error) {
        if (error && error.kyroFatal) throw error;
      }
      if (!code) await sleep(2500);
    }
    if (!code) throw new Error("The verification email did not arrive in time. Check the mail service and try again.");

    // 5. Enter the code and register.
    step("register", "Finishing setup…");
    const registerDoc = doc();
    if (!registerDoc) throw new Error("The Ottaplay page closed. Try again.");
    setField(iframe.contentWindow, registerDoc.querySelector("#code"), code);
    const registerButton = registerDoc.querySelector('button[onclick="register()"]') || registerDoc.querySelector("button.register_need");
    if (!registerButton) throw new Error("The register button was not found.");
    registerButton.click();
    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      if (!email && current.body && current.body.childElementCount) return current;
      return null;
    }, 45000, "the new account to sign in", stale);
    return { nickname, email: mail.address, password };
  }

  async function launchGame(game, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    // 6. Open the game page and start the game in the site's player.
    if (onStep) onStep("launch");
    if (onText) onText("Preparing your game…");
    frame.go(OTTAPLAY + "/#/platform/cloudgame/gamedetail/" + encodeURIComponent(game.id));
    const detail = await waitFor(() => {
      const current = doc();
      if (!current || current.readyState !== "complete") return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const play = current.querySelector(".playbtn");
      return play && play.getClientRects().length ? current : null;
    }, 45000, "the game page to load", stale).catch((error) => {
      if (error && error.kyroFatal) throw error;
      return null;
    });
    if (detail) {
      if (onText) onText("Starting " + game.name + "…");
      // Wait until the site's game SDK on the detail page is ready and the game key is known.
      const gameKey = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const key = readGameKey(current);
        return key && sdkReady(iframe) ? key : null;
      }, 25000, "the game details to load", stale).catch((error) => {
        if (error && error.kyroFatal) throw error;
        return null;
      });
      if (gameKey) {
        try {
          iframe.contentWindow.sessionStorage.setItem("__standalone_play_game__", JSON.stringify({ game_key: gameKey, game_id: game.id, game_name: game.name }));
        } catch {}
        if (onText) onText("Starting the game…");
        // The extra query parameter forces a fresh page load, so the site's player page opens cleanly.
        frame.go(OTTAPLAY + "/?kyro=1#/platform/cloudgame/play?standalone_launch=1");
        const player = await waitFor(() => {
          const current = doc();
          if (!current || current.readyState !== "complete") return null;
          const app = current.querySelector("#app");
          const vm = app && app.__vue__;
          return vm && vm.$route && vm.$route.name === "play" && current.querySelector("#remoteVideo") ? current : null;
        }, 45000, "the game player to open", stale).catch((error) => {
          if (error && error.kyroFatal) throw error;
          return null;
        });
        if (player) {
          await waitForPlayer(iframe, stale, onStep);
          if (!stale()) startPixelLock(iframe, stale);
        }
      }
    }
  }

  async function run(game, iframe, session) {
    const stale = () => session !== generation;
    const ui = { onStep: setStep, onText: setText };
    const pooled = poolEnabled() ? takePooledAccount() : null;
    if (pooled) {
      try {
        await loginAccount(frame, iframe, stale, pooled, ui);
      } catch (error) {
        if (stale()) return;
        console.warn("[kyro] saved account sign-in failed, making a new account:", error?.message || error);
        await signUp(frame, iframe, stale, ui);
      }
    } else {
      await signUp(frame, iframe, stale, ui);
    }
    await launchGame(game, iframe, stale, ui);
    if (stale()) return;
    loader.classList.add("is-live");
    liveBar.hidden = false;
    liveStartedAt = Date.now();
    liveFrame = iframe;
    requestCloudFullscreen();
    startPlayerStyling(iframe);
    armFullscreenRetry(iframe);
    syncFullscreenGuard();
    focusGame(iframe);
  }

  function restart() {
    const game = currentGame || readActiveGame();
    if (!game) return false;
    stop();
    void start(game);
    return true;
  }

  return { start, stop, restart, prepareAccount, savedGame: readActiveGame, isLive: () => Boolean(liveFrame) };
}
