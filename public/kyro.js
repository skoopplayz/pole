const OTTAPLAY = "https://www.ottaplay.com";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatSessionTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return String(minutes).padStart(2, "0") + ":" + String(rest).padStart(2, "0");
}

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

function launchError(doc) {
  try {
    const toast = doc.querySelector(".el-message");
    const text = toast ? (toast.textContent || "").trim() : "";
    if (text) return text;
  } catch {}
  return pageError(doc);
}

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
    <div class="kyro-direct" hidden>
      <video class="kyro-video" playsinline muted disablepictureinpicture disableremoteplayback></video>
      <button type="button" class="kyro-audio-btn" hidden>Click to allow sound</button>
    </div>
    <div class="kyro-live-bar" hidden>
      <img class="kyro-live-logo" src="/ottaplay-logo.png" alt="" />
      <span class="kyro-live-title"></span>
      <span class="kyro-live-hint" role="status" aria-live="polite"></span>
      <button type="button" class="kyro-live-exit">Exit game</button>
      <span class="kyro-live-timer" role="timer" aria-live="off" hidden></span>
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
  const liveTimer = loader.querySelector(".kyro-live-timer");
  const directStage = loader.querySelector(".kyro-direct");
  const directVideo = loader.querySelector(".kyro-video");
  const audioButton = loader.querySelector(".kyro-audio-btn");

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
  // Ask the Kyro backend to keep accounts ready while the Cloud page is open.
  // It is a no-op when the backend runs with OTTA_ACCOUNT_POOL=0.
  let poolWarmAt = 0;
  function warmPool(force = false) {
    const host = hostElement();
    if (!host || !host.getClientRects().length) return;
    const now = Date.now();
    if (!force && now - poolWarmAt < 60000) return;
    poolWarmAt = now;
    for (const path of ["/api/cloud/pool/start", "/api/cloud/pool/want"]) {
      fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" }).catch(() => {});
    }
  }
  function syncMount() {
    const host = hostElement();
    if (host) {
      // Keep the loader inside the Cloud page so it hides when another page or
      // tab is opened, instead of covering the whole browser.
      if (loader.parentElement !== host) host.append(loader);
      host.classList.toggle("is-playing", !loader.hidden);
      warmPool();
    } else if (!loader.isConnected) {
      document.body.append(loader);
    }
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
  let accountAbort = null;
  let generation = 0;
  let currentGame = null;
  let coverUrl = "";
  let coverToken = 0;
  let liveStartedAt = 0;
  let direct = null;
  let timerInterval = null;
  let timerDeadline = 0;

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
    directStage.hidden = true;
    audioButton.hidden = true;
    stopLiveTimer();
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
    stopLiveTimer();
    stopPlayerStyling();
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

  function fail(message) {
    stopDirect(true);
    detachFrame();
    exitCloudFullscreen();
    loader.classList.remove("is-live");
    loader.classList.add("has-error");
    liveBar.hidden = true;
    retryButton.hidden = false;
    cancelButton.textContent = "Close";
    textEl.textContent = message || "Could not start the game. Try again.";
    syncMount();
  }

  function stop() {
    generation += 1;
    if (accountAbort) { try { accountAbort.abort(); } catch {} accountAbort = null; }
    liveStartedAt = 0;
    stopDirect(true);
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
      if (adaptiveQuality()) adaptStreamQuality(current, true);
      else lockCloudPixels(current, true);
    };
    apply();
    pixelTimer = setInterval(apply, 1000);
  }

  // ---------- session timer ----------
  function renderLiveTimer() {
    if (!timerDeadline) return;
    const left = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000));
    liveTimer.textContent = formatSessionTime(left);
    liveTimer.title = "Time left in this game";
    liveTimer.setAttribute("aria-label", left + " seconds left in this game");
    liveTimer.classList.toggle("is-low", left > 0 && left <= 60);
  }
  function stopLiveTimer() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    timerDeadline = 0;
    liveTimer.hidden = true;
    liveTimer.textContent = "";
    liveTimer.classList.remove("is-low");
    liveTimer.removeAttribute("aria-label");
    liveTimer.removeAttribute("title");
  }
  function startLiveTimer(deadline) {
    timerDeadline = Number(deadline) || 0;
    liveTimer.hidden = !timerDeadline;
    renderLiveTimer();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(renderLiveTimer, 1000);
  }
  function setLiveTimerDeadline(deadline) {
    if (!deadline) return;
    timerDeadline = deadline;
    if (!liveTimer.hidden) renderLiveTimer();
  }

  // ---------- direct stream (Kyro WebRTC, no Ottaplay website) ----------
  // Same connection and input protocol as kyro-cloud/cloud.html, inside the
  // Polestar live overlay. Cloud with Proxy keeps the old website player.
  const GAMEPAD_BTN_MASK = [4096, 8192, 16384, 32768, 256, 512, 0, 0, 32, 16, 64, 128, 1, 2, 4, 8, 0];
  const CURSOR_MIME = { 0: "image/x-icon", 1: "image/jpeg", 2: "image/png", 3: "image/gif" };

  function cloudWithProxy() {
    try { return Boolean(getSettings?.()?.cloudWithProxy); } catch { return false; }
  }

  function quitDirect(uuid) {
    if (!uuid) return;
    try {
      fetch("/api/cloud/quit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uuid }),
        keepalive: true
      }).catch(() => {});
    } catch {}
  }

  async function directApi(path, { body = {}, timeout = 30000 } = {}) {
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      cache: "no-store"
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") init.signal = AbortSignal.timeout(timeout);
    const response = await fetch(path, init);
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error((data && data.error) || `The cloud service returned HTTP ${response.status}.`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    if (!data || typeof data !== "object") throw new Error("The cloud service returned an invalid answer.");
    return data;
  }

  function addDirectListener(state, target, type, handler, options) {
    target.addEventListener(type, handler, options);
    state.listeners.push(() => { try { target.removeEventListener(type, handler, options); } catch {} });
  }

  function directSignal(state, payload) {
    const ws = state.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify(payload)); } catch {}
    }
  }

  function directSend(state, buffer) {
    const dc = state.dc;
    if (dc && dc.readyState === "open") {
      try { dc.send(buffer); } catch {}
    }
  }

  function directSendKey(state, keyCode, isDown) {
    const code = Number(keyCode);
    if (!Number.isFinite(code) || code <= 0) return;
    if (isDown) state.activeKeys.add(code); else state.activeKeys.delete(code);
    const buf = new ArrayBuffer(24);
    const view = new DataView(buf);
    view.setUint8(0, 1); view.setUint8(2, 1); view.setUint8(3, 1);
    view.setUint16(4, code);
    view.setUint8(6, isDown ? 1 : 0);
    let offset = 7;
    for (const key of state.activeKeys) {
      if (key !== code && key > 0 && key < 255 && offset < 21) {
        view.setUint16(offset, key); offset += 2;
        view.setUint8(offset, 1); offset += 1;
      }
    }
    view.setUint8(offset, 255); offset += 1;
    view.setUint8(1, offset - 1);
    directSend(state, buf.slice(0, offset));
  }

  function directVideoRect() {
    const rect = directVideo.getBoundingClientRect();
    const vw = directVideo.videoWidth || rect.width;
    const vh = directVideo.videoHeight || rect.height;
    const scale = vw > 0 && vh > 0 && rect.width > 0 && rect.height > 0 ? Math.min(rect.width / vw, rect.height / vh) : 1;
    const width = vw * scale;
    const height = vh * scale;
    return { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height };
  }

  function directSendMouse(state, moveX, moveY, scroll) {
    const rect = directVideoRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const dx = Math.max(-127, Math.min(127, Math.round(Number(moveX) || 0)));
    const dy = Math.max(-127, Math.min(127, Math.round(Number(moveY) || 0)));
    const absX = Math.floor(((state.curX - rect.left) / rect.width) * 10000);
    const absY = Math.floor(((state.curY - rect.top) / rect.height) * 10000);
    const buf = new ArrayBuffer(12);
    const view = new DataView(buf);
    view.setUint8(0, 1); view.setUint8(1, 11); view.setUint8(2, 2); view.setUint8(3, 8);
    view.setUint16(4, Math.max(0, Math.min(10000, absX)));
    view.setUint16(6, Math.max(0, Math.min(10000, absY)));
    view.setInt8(8, dx); view.setInt8(9, dy);
    view.setUint8(10, state.mouseButtons & 255);
    view.setInt8(11, Math.max(-127, Math.min(127, Math.round(Number(scroll) || 0))));
    directSend(state, buf);
  }

  function directSendGamepad(state) {
    let pads = [];
    try { pads = Array.from((navigator.getGamepads && navigator.getGamepads()) || []); } catch { return; }
    for (let index = 0; index < pads.length; index += 1) {
      const pad = pads[index];
      if (!pad) continue;
      let mask = 0, leftTrigger = 0, rightTrigger = 0;
      for (let b = 0; b < Math.min(pad.buttons.length, 17); b += 1) {
        const button = pad.buttons[b];
        const pressed = typeof button === "object" ? button.pressed : button > 0;
        const value = typeof button === "object" ? button.value : button;
        if (!pressed) continue;
        if (b === 6) leftTrigger = Math.round((Number(value) || 0) * 255);
        else if (b === 7) rightTrigger = Math.round((Number(value) || 0) * 255);
        else mask |= GAMEPAD_BTN_MASK[b] || 0;
      }
      const axes = pad.axes || [];
      const lx = axes[0] ? Math.round(32767 * axes[0]) : 0;
      const ly = axes[1] ? Math.round(-32767 * axes[1]) : 0;
      const rx = axes[2] ? Math.round(32767 * axes[2]) : 0;
      const ry = axes[3] ? Math.round(-32767 * axes[3]) : 0;
      const buf = new ArrayBuffer(17);
      const view = new DataView(buf);
      view.setUint8(0, 1); view.setUint8(1, 16); view.setUint8(2, 3); view.setUint8(3, 2);
      view.setUint8(4, index & 255); view.setUint16(5, mask);
      view.setUint8(7, leftTrigger); view.setUint8(8, rightTrigger);
      view.setInt16(9, lx); view.setInt16(11, ly); view.setInt16(13, rx); view.setInt16(15, ry);
      directSend(state, buf);
    }
  }

  function setupDirectCursor(state, dc) {
    dc.onmessage = (event) => {
      if (direct !== state || !(event.data instanceof ArrayBuffer)) return;
      const view = new DataView(event.data);
      if (view.byteLength > 4 && view.getUint8(0) === 163 && view.getUint8(1) === 6) {
        if (view.byteLength <= 32) {
          directVideo.style.cursor = "none";
          if (state.cursorUrl) { try { URL.revokeObjectURL(state.cursorUrl); } catch {} state.cursorUrl = ""; }
        } else {
          const type = CURSOR_MIME[view.getUint8(2)] || "image/png";
          const hotX = view.getUint8(3);
          const hotY = view.getUint8(4);
          const blob = new Blob([event.data.slice(5)], { type });
          if (state.cursorUrl) { try { URL.revokeObjectURL(state.cursorUrl); } catch {} }
          state.cursorUrl = URL.createObjectURL(blob);
          directVideo.style.cursor = `url(${state.cursorUrl}) ${hotX} ${hotY}, default`;
          if (state.pointerLocked && document.pointerLockElement === directVideo) { try { document.exitPointerLock(); } catch {} }
        }
      }
    };
  }

  function setupDirectInput(state) {
    const move = (event) => {
      if (direct !== state || !state.live) { state.curX = event.clientX; state.curY = event.clientY; return; }
      if (event.target && event.target.closest && event.target.closest(".kyro-live-bar, .kyro-audio-btn")) return;
      if (!state.focused) { state.curX = event.clientX; state.curY = event.clientY; return; }
      const dx = event.movementX || 0;
      const dy = event.movementY || 0;
      if (state.pointerLocked) {
        const rect = directVideoRect();
        state.vMouseX = Math.max(0, Math.min(rect.width, state.vMouseX + dx));
        state.vMouseY = Math.max(0, Math.min(rect.height, state.vMouseY + dy));
        state.curX = rect.left + state.vMouseX;
        state.curY = rect.top + state.vMouseY;
      } else {
        state.curX = event.clientX;
        state.curY = event.clientY;
      }
      directSendMouse(state, dx, dy, 0);
    };
    const down = (event) => {
      if (direct !== state || !state.live) return;
      state.focused = true;
      state.curX = event.clientX;
      state.curY = event.clientY;
      if (directVideo.style.cursor === "none" && !state.pointerLocked) {
        try {
          const result = directVideo.requestPointerLock?.();
          if (result && typeof result.catch === "function") result.catch(() => {});
        } catch {}
      }
      state.mouseButtons = event.buttons || 0;
      directSendMouse(state, 0, 0, 0);
    };
    const up = (event) => {
      if (direct !== state || !state.live || !state.focused) return;
      state.mouseButtons = event.buttons || 0;
      directSendMouse(state, 0, 0, 0);
    };
    const wheel = (event) => {
      if (direct !== state || !state.live) return;
      event.preventDefault();
      state.focused = true;
      directSendMouse(state, 0, 0, event.deltaY > 0 ? -1 : 1);
    };
    const contextMenu = (event) => { if (direct === state && state.live) event.preventDefault(); };
    const doubleClick = (event) => {
      if (direct !== state || !state.live) return;
      event.preventDefault();
      try {
        if (document.fullscreenElement) exitCloudFullscreen();
        else {
          const result = loader.requestFullscreen?.();
          if (result && typeof result.catch === "function") result.catch(() => {});
        }
      } catch {}
    };
    const keyDown = (event) => {
      if (direct !== state || !state.live || !endedAlert.hidden) return;
      if (handleFullscreenEscape(event)) return;
      if (event.target && event.target.closest && event.target.closest(".kyro-live-bar, .kyro-audio-btn")) return;
      if (typingInField()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      directSendKey(state, event.keyCode || event.which, true);
    };
    const keyUp = (event) => {
      if (direct !== state || !state.live || !endedAlert.hidden) return;
      if (event.target && event.target.closest && event.target.closest(".kyro-live-bar, .kyro-audio-btn")) return;
      if (typingInField()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      directSendKey(state, event.keyCode || event.which, false);
    };
    const pointerLockChange = () => {
      if (direct !== state) return;
      state.pointerLocked = document.pointerLockElement === directVideo;
      if (state.pointerLocked) {
        const rect = directVideoRect();
        state.vMouseX = Math.max(0, Math.min(rect.width, state.curX - rect.left));
        state.vMouseY = Math.max(0, Math.min(rect.height, state.curY - rect.top));
      }
    };
    const audioClick = (event) => {
      event.stopPropagation();
      try { directVideo.muted = false; directVideo.play().catch(() => {}); } catch {}
      audioButton.hidden = true;
    };
    addDirectListener(state, directVideo, "playing", () => { if (direct === state && !state.live && state.pc) onDirectLive(state); });
    addDirectListener(state, window, "mousemove", move, true);
    addDirectListener(state, directVideo, "mousedown", down);
    addDirectListener(state, window, "mouseup", up, true);
    addDirectListener(state, directVideo, "wheel", wheel, { passive: false });
    addDirectListener(state, directVideo, "contextmenu", contextMenu);
    addDirectListener(state, directVideo, "dblclick", doubleClick);
    addDirectListener(state, window, "keydown", keyDown, true);
    addDirectListener(state, window, "keyup", keyUp, true);
    addDirectListener(state, document, "pointerlockchange", pointerLockChange);
    addDirectListener(state, audioButton, "click", audioClick);
  }

  function directInputLoop(state) {
    if (direct !== state || state.stopped) return;
    if (state.live) directSendGamepad(state);
    state.inputRaf = requestAnimationFrame(() => directInputLoop(state));
  }

  function closeDirectPeer(state) {
    if (!state) return;
    if (state.connectTimer) { clearTimeout(state.connectTimer); state.connectTimer = 0; }
    if (state.disconnectTimer) { clearTimeout(state.disconnectTimer); state.disconnectTimer = 0; }
    if (state.ws) {
      try { state.ws.onmessage = null; state.ws.onclose = null; state.ws.onerror = null; state.ws.onopen = null; state.ws.close(); } catch {}
      state.ws = null;
    }
    if (state.pc) {
      try {
        state.pc.oniceconnectionstatechange = null;
        state.pc.onicecandidate = null;
        state.pc.ontrack = null;
        state.pc.ondatachannel = null;
        state.pc.close();
      } catch {}
      state.pc = null;
    }
    state.dc = null;
    state.pendingCandidates = [];
    state.remoteDescriptionSet = false;
    state.focused = false;
    state.pointerLocked = false;
    state.activeKeys.clear();
    state.mouseButtons = 0;
    try { if (document.pointerLockElement === directVideo) document.exitPointerLock(); } catch {}
    if (state.cursorUrl) { try { URL.revokeObjectURL(state.cursorUrl); } catch {} state.cursorUrl = ""; }
    try { directVideo.style.cursor = ""; } catch {}
    try { directVideo.pause(); } catch {}
    try { directVideo.srcObject = null; } catch {}
    try { directVideo.muted = true; } catch {}
  }

  function stopDirect(quit = true) {
    const state = direct;
    if (!state) return;
    direct = null;
    state.stopped = true;
    if (state.tickTimer) { clearInterval(state.tickTimer); state.tickTimer = 0; }
    if (state.pingTimer) { clearInterval(state.pingTimer); state.pingTimer = 0; }
    if (state.inputRaf) { try { cancelAnimationFrame(state.inputRaf); } catch {} state.inputRaf = 0; }
    const uuid = state.uuid;
    if (state.controller) { try { state.controller.abort(); } catch {} }
    closeDirectPeer(state);
    for (const off of state.listeners) { try { off(); } catch {} }
    state.listeners.length = 0;
    directStage.hidden = true;
    audioButton.hidden = true;
    if (quit && uuid) quitDirect(uuid);
  }

  function endDirect(state, title, text) {
    if (!state || direct !== state) return;
    stop();
    showEndedAlert(title || "Game session ended", text || "Pick a game to play again.");
  }

  function onDirectLive(state) {
    if (!state || direct !== state || state.stopped || state.live) return;
    if (state.connectTimer) { clearTimeout(state.connectTimer); state.connectTimer = 0; }
    state.live = true;
    liveStartedAt = Date.now();
    liveHint.textContent = "";
    directStage.hidden = false;
    loader.classList.add("is-live");
    liveBar.hidden = false;
    audioButton.hidden = false;
    try { directVideo.muted = true; directVideo.play().catch(() => {}); } catch {}
    startLiveTimer(state.endsAt);
    syncFullscreenGuard();
    if (state.inputRaf) { try { cancelAnimationFrame(state.inputRaf); } catch {} }
    state.inputRaf = requestAnimationFrame(() => directInputLoop(state));
  }

  function startDirectTimer(state) {
    if (state.tickTimer) clearInterval(state.tickTimer);
    state.tickTimer = setInterval(() => {
      if (direct !== state || state.stopped) return;
      const left = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
      if (left <= 0 && state.live) {
        const minutes = Math.max(1, Math.round(state.maxSeconds / 60));
        endDirect(state, minutes + " minute limit reached", "Your Cloud session reached its time limit. Pick a game to start a new one.");
      }
    }, 1000);
    if (state.pingTimer) clearInterval(state.pingTimer);
    state.pingTimer = setInterval(async () => {
      if (direct !== state || state.stopped || !state.uuid) return;
      try {
        const response = await fetch("/api/cloud/ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uuid: state.uuid }),
          cache: "no-store",
          signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => null);
        if (direct !== state || state.stopped) return;
        if (response.status === 404 || response.status === 410) {
          const limited = Boolean(data && data.code === "out_of_time");
          if (limited) endDirect(state, "20 minute limit reached", "Your Cloud session reached its time limit. Pick a game to start a new one.");
          else endDirect(state, "Session ended", (data && data.error) || "The game session closed on the server. Pick a game to play again.");
          return;
        }
        if (!response.ok || !data) return;
        if (Number.isFinite(data.session_time_limit_seconds) && Number.isFinite(data.session_time_used_seconds)) {
          state.maxSeconds = data.session_time_limit_seconds;
          const left = Math.max(0, data.session_time_limit_seconds - data.session_time_used_seconds);
          const localLeft = Math.max(0, (state.endsAt - Date.now()) / 1000);
          if (Math.abs(left - localLeft) > 3 || localLeft <= 0) state.endsAt = Date.now() + left * 1000;
          if (state.live) setLiveTimerDeadline(state.endsAt);
        }
      } catch {}
    }, 15000);
  }

  function setupDirectPeer(state, data) {
    let ws;
    try { ws = new WebSocket(data.signaling_ws); } catch {
      throw new Error("Could not reach the game stream service. Try again.");
    }
    state.ws = ws;
    if (state.connectTimer) clearTimeout(state.connectTimer);
    state.connectTimer = setTimeout(() => {
      if (direct !== state || state.stopped || state.live) return;
      endDirect(state, "The stream did not connect in time", "The game is not responding right now. Try again or pick another game.");
    }, 165000);
    ws.onmessage = async (event) => {
      if (direct !== state || state.stopped) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === "session_error") {
        endDirect(state, "Could not connect to the game", msg.message || "The game did not start. Try again or pick another game.");
        return;
      }
      if (msg.type === "session_end") {
        endDirect(state, "Session ended", msg.message || "The game session ended. Pick a game to play again.");
        return;
      }
      if (msg.type === "game_ready") {
        if (state.pc) return;
        let pc;
        try {
          pc = new RTCPeerConnection({ iceServers: Array.isArray(data.ice_servers) ? data.ice_servers : [] });
        } catch {
          endDirect(state, "Connection failed", "Could not create the game stream connection.");
          return;
        }
        state.pc = pc;
        state.pendingCandidates = [];
        state.remoteDescriptionSet = false;
        pc.addTransceiver("video", { direction: "recvonly" });
        const dc = pc.createDataChannel("JYSDK", { id: 1, ordered: false, maxRetransmits: 0 });
        dc.onopen = () => {
          if (direct !== state) { try { dc.close(); } catch {} return; }
          state.dc = dc;
          setupDirectCursor(state, dc);
        };
        pc.ondatachannel = (ev) => {
          if (ev.channel && ev.channel.label === "JYSDK" && direct === state) {
            state.dc = ev.channel;
            setupDirectCursor(state, ev.channel);
          }
        };
        pc.ontrack = (ev) => {
          if (direct !== state) return;
          if (!directVideo.srcObject) directVideo.srcObject = new MediaStream();
          try { directVideo.srcObject.addTrack(ev.track); } catch {}
          directVideo.play().catch(() => {});
        };
        pc.onicecandidate = (ev) => {
          if (ev.candidate) directSignal(state, { type: "rtc_candidate", candidate: ev.candidate.toJSON() });
        };
        pc.oniceconnectionstatechange = () => {
          if (direct !== state || pc !== state.pc || state.stopped) return;
          const ice = pc.iceConnectionState;
          if (ice === "connected" || ice === "completed") {
            if (state.disconnectTimer) { clearTimeout(state.disconnectTimer); state.disconnectTimer = 0; }
            onDirectLive(state);
          } else if (ice === "failed") {
            endDirect(state, "Connection failed", "The game stream could not connect. Pick a game to play again.");
          } else if (ice === "disconnected") {
            if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
            state.disconnectTimer = setTimeout(() => {
              if (direct === state && pc === state.pc && pc.iceConnectionState === "disconnected" && !state.stopped) {
                endDirect(state, "Connection lost", "The game stream disconnected. Pick a game to play again.");
              }
            }, 4000);
          }
        };
        try {
          const offer = await pc.createOffer();
          if (direct !== state || pc !== state.pc) return;
          await pc.setLocalDescription(offer);
          directSignal(state, { type: "rtc_offer", sdp: offer.sdp });
        } catch {
          endDirect(state, "Connection failed", "Could not create the game stream connection.");
        }
      } else if (msg.type === "rtc_answer") {
        if (!state.pc) return;
        const pc = state.pc;
        pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).then(() => {
          if (direct !== state || state.pc !== pc) return;
          state.remoteDescriptionSet = true;
          const queued = state.pendingCandidates.splice(0);
          for (const candidate of queued) pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        }).catch(() => {});
      } else if (msg.type === "rtc_candidate") {
        if (!state.pc || !msg.candidate) return;
        const candidate = typeof msg.candidate === "string" ? { candidate: msg.candidate } : msg.candidate;
        if (!state.remoteDescriptionSet) state.pendingCandidates.push(candidate);
        else state.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    };
    ws.onclose = () => {
      if (direct === state && !state.stopped) endDirect(state, "Connection closed", "The game stream closed. Pick a game to play again.");
    };
    ws.onerror = () => {
      if (direct === state && !state.stopped) endDirect(state, "Connection error", "The game stream could not connect. Pick a game to try again.");
    };
  }

  async function startDirectStream(state, stale) {
    let data;
    try {
      data = await directApi("/api/cloud/game", { body: { uuid: state.uuid } });
    } catch (error) {
      if (stale()) return;
      throw new Error((error && error.message) || "Could not open the game stream. Try again.");
    }
    if (stale() || direct !== state) { quitDirect(state.uuid); return; }
    state.active = true;
    state.maxSeconds = Math.max(60, Number(data.max_seconds) || 20 * 60);
    state.endsAt = Date.now() + state.maxSeconds * 1000;
    setText("Connecting to the game…");
    startDirectTimer(state);
    setupDirectInput(state);
    setupDirectPeer(state, data);
  }

  async function runDirect(game, session) {
    const stale = () => session !== generation;
    const controller = new AbortController();
    if (accountAbort) { try { accountAbort.abort(); } catch {} }
    accountAbort = controller;
    const state = {
      generation: session, game, controller, uuid: "", active: false, live: false, stopped: false,
      maxSeconds: 20 * 60, endsAt: 0, queueTracker: null, pc: null, ws: null, dc: null,
      pendingCandidates: [], remoteDescriptionSet: false, connectTimer: 0, disconnectTimer: 0,
      pingTimer: 0, tickTimer: 0, inputRaf: 0, activeKeys: new Set(), mouseButtons: 0,
      curX: 0, curY: 0, vMouseX: 0, vMouseY: 0, pointerLocked: false, focused: false,
      cursorUrl: "", listeners: []
    };
    direct = state;
    setStep("account");
    setText("Making a new Ottaplay account through Tor…");
    let response;
    try {
      response = await fetch("/api/cloud/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ game_id: game.id, game_key: game.key || undefined, title: game.name, cover: game.cover || game.img || game.icon || "" }),
        cache: "no-store",
        signal: controller.signal
      });
    } catch {
      if (stale() || controller.signal.aborted) return;
      throw new Error("Could not reach the cloud service. Check that the Kyro service is running, then try again.");
    }
    if (stale() || controller.signal.aborted) return;
    if (response.status === 404) {
      throw new Error("The cloud service is not connected to Polestar. Set KYRO_INTERNAL_URL on the Polestar server, restart it, and check that the Kyro service is running.");
    }
    if (!response.ok || !response.body) {
      let message = `The cloud service returned HTTP ${response.status}.`;
      try { const data = await response.json(); if (data && data.error) message = data.error; } catch {}
      throw new Error(message);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    let streamError = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (stale() || controller.signal.aborted) { try { reader.cancel(); } catch {} return; }
        buffer += decoder.decode(chunk.value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line || line.startsWith(":")) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (stale() || controller.signal.aborted) { try { reader.cancel(); } catch {} return; }
          if (msg.uuid && !state.uuid) state.uuid = msg.uuid;
          if (msg.status === "reserving") {
            setText("Making a new Ottaplay account through Tor…");
          } else if (msg.status === "account_ready") {
            setStep("account");
            setText(msg.pooled ? "Account ready. Opening a game slot on Ottaplay…" : "New account ready. Opening a game slot on Ottaplay…");
          } else if (msg.status === "requesting_game") {
            setText("Opening a game slot on Ottaplay…");
          } else if (msg.status === "queue" && msg.queue_pos != null) {
            if (!state.queueTracker) state.queueTracker = createQueueTracker();
            state.queueTracker.update(Math.max(1, (Number(msg.queue_pos) || 0) + 1));
            setStep("queue");
            queueLabel(state.queueTracker);
          } else if (msg.status === "finished_queue") {
            finished = true;
            setStep("launch");
            setText("Your turn. Starting your game…");
          } else if (msg.status === "error") {
            streamError = msg.error || "Could not start the game. Try again in a moment.";
          }
          if (finished || streamError) break;
        }
        if (finished || streamError) break;
      }
    } catch {
      if (stale() || controller.signal.aborted) return;
      throw new Error("The cloud service stopped while starting the game. Try again.");
    } finally {
      try { reader.cancel(); } catch {}
      if (accountAbort === controller) accountAbort = null;
    }
    if (stale() || direct !== state) return;
    if (streamError) throw new Error(streamError);
    if (!finished || !state.uuid) throw new Error("The cloud service closed before the game was ready. Try again.");
    await startDirectStream(state, stale);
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

  function normalizeSession(session) {
    if (!session || typeof session !== "object") return null;
    const token = typeof session.token === "string" ? session.token.trim() : "";
    const tokenRaw = typeof session.tokenRaw === "string" ? session.tokenRaw.trim() : "";
    const sn = typeof session.sn === "string" ? session.sn.trim() : "";
    if (!token && !tokenRaw) return null;
    return { token, tokenRaw, sn };
  }

  function sessionCookieValue(session) {
    const clean = normalizeSession(session);
    if (!clean) return "";
    if (clean.tokenRaw && /^[A-Za-z0-9._~%+-]+={0,2}$/.test(clean.tokenRaw)) return clean.tokenRaw;
    if (clean.token) return encodeURIComponent(clean.token);
    try { return encodeURIComponent(decodeURIComponent(clean.tokenRaw)); } catch { return encodeURIComponent(clean.tokenRaw); }
  }

  // Ottaplay's web page computes sn as md5(navigator.platform + navigator.userAgent + JY-HASH)
  // when the JY-HASH cookie is set, and binds as_user_token to that sn. Give the
  // browser a fresh JY-HASH cookie so the browser sn is known before login.
  function randomJyHash() {
    try {
      const bytes = new Uint8Array(16);
      const source = (typeof crypto !== "undefined" && crypto) || (typeof window !== "undefined" && window.crypto);
      source.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      let out = "";
      while (out.length < 32) out += Math.floor(Math.random() * 16).toString(16);
      return out;
    }
  }

  function readOttaCookie(doc, name) {
    try {
      const pattern = new RegExp("(?:^|;\\s*)" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^;]*)");
      const match = String(doc.cookie || "").match(pattern);
      return match ? match[1] : "";
    } catch { return ""; }
  }

  function writeOttaCookie(doc, name, value) {
    if (!doc || !value) return false;
    try { doc.cookie = name + "=" + value + "; path=/; max-age=86400"; } catch {}
    return Boolean(readOttaCookie(doc, name));
  }

  function ottaSignedIn(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      const store = root && root.$store;
      if (store) {
        const getters = store.getters || {};
        if (getters.isLoggedIn) return true;
        if (getters.getUserInfo && getters.getUserInfo.user_key) return true;
        const info = store.state && store.state.userInfo;
        if (info && info.user_key) return true;
      }
      const win = doc.defaultView;
      if (win) {
        const raw = win.sessionStorage.getItem("userInfo");
        const cached = raw ? JSON.parse(raw) : null;
        if (cached && cached.user_key) return true;
      }
    } catch {}
    return false;
  }

  // Ask Ottaplay /users/account from inside the page with the same cookies and
  // sn the page uses, so a rejected session shows its exact HTTP and app status.
  async function probeOttaAccount(doc, session) {
    const info = {
      httpStatus: 0,
      appStatus: null,
      msg: "",
      sn: "",
      expectedSn: (session && session.sn) || "",
      hasToken: /(?:^|;\s*)as_user_token=/.test(String((doc && doc.cookie) || "")),
      hasJyHash: /(?:^|;\s*)JY-HASH=/.test(String((doc && doc.cookie) || "")),
      error: "",
    };
    if (!doc) {
      info.error = "the Ottaplay page is not open";
      return info;
    }
    try {
      const win = doc.defaultView;
      if (!win || typeof win.eval !== "function") {
        info.error = "the Ottaplay page window is not available";
        return info;
      }
      try { info.sn = String(win.eval("typeof getHash === 'function' ? getHash() : ''") || ""); } catch {}
      let token = session && session.token ? String(session.token) : "";
      if (!token) {
        const raw = readOttaCookie(doc, "as_user_token");
        if (raw) { try { token = decodeURIComponent(raw); } catch { token = raw; } }
      }
      let model = "Chrome/131.0.0.0";
      try { model = String(win.eval("typeof getBrowser === 'function' ? getBrowser() : 'Chrome/131.0.0.0'") || model); } catch {}
      const body = new URLSearchParams({
        sn: info.sn || info.expectedSn || "",
        model,
        version_code: "1",
        version_name: "1.0.0",
        device_name: "我的设备",
        os: "web",
        "manufacturer;": "",
        user_token: token,
      }).toString();
      const url = OTTAPLAY + "/users/account";
      const code = "(function(){window.__kyroSessionProbe=null;fetch(" + JSON.stringify(url) +
        ",{method:'POST',credentials:'include',headers:{'content-type':'application/x-www-form-urlencoded; charset=UTF-8','x-requested-with':'XMLHttpRequest'},body:" +
        JSON.stringify(body) +
        "}).then(function(r){return r.text().then(function(t){window.__kyroSessionProbe={httpStatus:r.status,text:String(t).slice(0,800)};});}).catch(function(e){window.__kyroSessionProbe={error:String(e&&e.message||e)};});})()";
      win.eval(code);
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        let rawProbe = "";
        try { rawProbe = String(win.eval("window.__kyroSessionProbe ? JSON.stringify(window.__kyroSessionProbe) : ''") || ""); } catch {}
        if (rawProbe) {
          const probe = JSON.parse(rawProbe);
          info.httpStatus = Number(probe.httpStatus) || 0;
          if (probe.error) info.error = String(probe.error);
          if (probe.text) {
            try {
              const json = JSON.parse(probe.text);
              if (json && json.status !== undefined) info.appStatus = json.status;
              if (json && json.msg) info.msg = String(json.msg).slice(0, 200);
            } catch { info.msg = String(probe.text).slice(0, 120); }
          }
          return info;
        }
        await sleep(200);
      }
      info.error = "the session check timed out";
    } catch (error) {
      info.error = String((error && error.message) || error || "the session check failed");
    }
    return info;
  }

  function ottaRejectionMessage(info) {
    if (!info) return "Ottaplay did not accept the sign-in session.";
    const notes = [];
    if (info.error) notes.push("check failed: " + info.error);
    if (!info.hasToken) notes.push("as_user_token cookie missing");
    if (!info.hasJyHash) notes.push("JY-HASH cookie missing");
    if (info.sn && info.expectedSn && info.sn !== info.expectedSn) {
      notes.push("browser sn " + info.sn + " does not match session sn " + info.expectedSn);
    }
    const hasStatus = info.httpStatus || (info.appStatus !== null && info.appStatus !== undefined);
    if (hasStatus) {
      const statusText = [
        info.httpStatus ? "HTTP " + info.httpStatus : "",
        info.appStatus !== null && info.appStatus !== undefined ? "status " + info.appStatus : "",
      ].filter(Boolean).join(", ");
      const suffix = notes.length ? " [" + notes.join("; ") + "]" : "";
      if (info.appStatus === 200) {
        return "Ottaplay accepted the session (" + statusText + "), but the page did not show the login." + suffix;
      }
      return "Ottaplay did not accept the sign-in session (" + statusText + (info.msg ? ": " + info.msg : "") + ")." + suffix;
    }
    return "Ottaplay did not accept the sign-in session." + (notes.length ? " [" + notes.join("; ") + "]" : "");
  }

  // Sign in a saved account through Tor on the Kyro backend and hand its
  // Ottaplay session cookie to the browser. The iframe never posts the login
  // form or sends a raw login request over the VPS or VPN IP.
  async function loginOnBackend(account, params = {}) {
    const controller = new AbortController();
    if (accountAbort) { try { accountAbort.abort(); } catch {} }
    accountAbort = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 45000);
    try {
      const response = await fetch("/api/cloud/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: account.email,
          password: account.password,
          jyHash: params.jyHash || "",
          platform: params.platform || "",
          userAgent: params.userAgent || "",
        }),
        signal: controller.signal,
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (response.status === 404) {
        return { error: "The cloud service is not connected to Polestar. Set KYRO_INTERNAL_URL on the Polestar server, restart it, and check that the Kyro service is running." };
      }
      if (response.ok && data && data.ok) {
        const session = normalizeSession(data.session);
        if (session) return { session };
        return { error: "Ottaplay login returned no session token (HTTP " + response.status + ")." };
      }
      const detail = data && data.error ? String(data.error) : "";
      return { error: detail || "Ottaplay login failed (HTTP " + response.status + ")." };
    } catch (error) {
      if (timedOut) return { error: "Ottaplay login through Tor timed out." };
      if (controller.signal.aborted) return { aborted: true };
      return { error: "Could not reach the cloud service to sign in to Ottaplay (" + ((error && error.message) || "network error") + ")." };
    } finally {
      clearTimeout(timeout);
      if (accountAbort === controller) accountAbort = null;
    }
  }

  async function applyOttaSession(frameObj, iframe, stale, account, { onStep, onText } = {}) {
    if (!account || !account.email || !account.password) {
      return { ok: false, error: "The cloud service did not send login details for this account." };
    }
    const doc = () => frameDocument(iframe);
    if (onStep) onStep("open");
    if (onText) onText("Preparing your game…");
    frameObj.go(OTTAPLAY + "/?kyro=session=1");
    const page = await waitFor(() => {
      const current = doc();
      if (!current || current.readyState === "loading") return null;
      return current;
    }, 45000, "the Ottaplay page to open", stale);
    const win = page.defaultView;
    const jyHash = randomJyHash();
    if (!writeOttaCookie(page, "JY-HASH", jyHash)) {
      return { ok: false, error: "Could not set the Ottaplay device cookie in the browser." };
    }
    // Read the same navigator values Ottaplay's getHash() uses in the page.
    const platform = String((win && win.navigator && win.navigator.platform) || "");
    const userAgent = String((win && win.navigator && win.navigator.userAgent) || "");
    // Let Scramjet persist JY-HASH before the reloaded page computes sn.
    await sleep(500);
    if (stale()) throw fatal("Cancelled");
    if (onText) onText("Signing in through Tor…");
    const fresh = await loginOnBackend(account, { jyHash, platform, userAgent });
    if (stale() || fresh.aborted) return { ok: false, error: "Cancelled" };
    if (!fresh.session) return { ok: false, error: fresh.error || "Ottaplay login failed." };
    const session = fresh.session;
    const value = sessionCookieValue(session);
    if (!value) return { ok: false, error: "The cloud service did not send a sign-in session for this account." };
    let wrote = false;
    for (let i = 0; i < 3 && !wrote; i++) {
      const current = doc();
      if (current) wrote = writeOttaCookie(current, "as_user_token", value);
      if (!wrote) await sleep(300);
    }
    if (!wrote) return { ok: false, error: "Could not set the Ottaplay sign-in cookie in the browser." };
    // Let Scramjet persist the cookie to its service worker before the reload.
    await sleep(500);
    if (stale()) throw fatal("Cancelled");
    if (onText) onText("Checking the sign-in session…");
    frameObj.go(OTTAPLAY + "/?kyro=session=2#/platform/cloudgame");
    const end = Date.now() + 30000;
    let lastError = "";
    while (Date.now() < end) {
      if (stale()) throw fatal("Cancelled");
      const current = doc();
      if (current) {
        if (ottaSignedIn(current)) {
          if (onText) onText("Preparing your game…");
          return { ok: true };
        }
        const popup = pageError(current);
        if (popup) lastError = popup;
      }
      await sleep(200);
    }
    const probe = await probeOttaAccount(doc(), session);
    try { console.warn("[kyro] Ottaplay session check", probe); } catch {}
    const detail = ottaRejectionMessage(probe);
    return { ok: false, error: lastError ? lastError + " " + detail : detail };
  }

  async function start(game) {
    if (busy) return;
    busy = true;
    warmPool(true);
    currentGame = game;
    const session = ++generation;
    stopDirect(true);
    detachFrame();
    resetLoader(game);
    rememberActiveGame(game);
    if (!cloudWithProxy()) {
      try {
        await runDirect(game, session);
      } catch (error) {
        if (session === generation) {
          console.error("[kyro]", error);
          fail(error && error.message ? error.message : undefined);
        }
      }
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-frame";
    iframe.title = game && game.name ? game.name : "Cloud game";
    iframe.allow = "autoplay; fullscreen; gamepad";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    currentFrame = iframe;
    loader.insertBefore(iframe, loader.firstChild);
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
        fail(error && error.message ? error.message : undefined);
      }
    }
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

  // Ask the Kyro backend for a new Ottaplay account made through Tor. Every
  // launch uses this path; the browser never makes an account by itself.
  // The backend puts requests in a queue and sends a ticket in the response
  // headers, so the loader can show the place in line while the account is made.
  async function makeTorAccount(onStatus) {
    const controller = new AbortController();
    accountAbort = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 30 * 60 * 1000);
    let settled = false;
    try {
      const response = await fetch("/api/cloud/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: controller.signal
      });
      if (response.status === 404) {
        return { error: "The cloud service is not connected to Polestar. Set KYRO_INTERNAL_URL on the Polestar server, restart it, and check that the Kyro service is running." };
      }
      const ticket = response.headers.get("x-queue-ticket") || "";
      if (ticket && typeof onStatus === "function") {
        void (async () => {
          while (!settled && !controller.signal.aborted) {
            try {
              const statusResponse = await fetch("/api/cloud/account/queue?ticket=" + encodeURIComponent(ticket), { signal: controller.signal, cache: "no-store" });
              if (statusResponse.ok) {
                const status = await statusResponse.json().catch(() => null);
                if (status && !settled) {
                  try { onStatus(status); } catch {}
                }
              }
            } catch {}
            if (settled || controller.signal.aborted) break;
            await sleep(1000);
          }
        })();
      }
      const data = await response.json().catch(() => null);
      const account = data && data.account;
      if (response.ok && account && typeof account.email === "string" && typeof account.password === "string") {
        const rawSession = data.session || (account.token || account.tokenRaw ? { token: account.token, tokenRaw: account.tokenRaw } : null);
        return { account: { email: account.email, password: account.password }, session: normalizeSession(rawSession) };
      }
      return { error: (data && data.error) || "Could not make a new account through Tor. Check that the cloud service is running, then try again." };
    } catch (error) {
      if (timedOut) return { error: "The Tor account waited too long. Try again." };
      if (controller.signal.aborted) return { aborted: true };
      return { error: "Could not reach the cloud service to make a new account through Tor. Check that it is running, then try again." };
    } finally {
      settled = true;
      clearTimeout(timeout);
      if (accountAbort === controller) accountAbort = null;
    }
  }

  async function run(game, iframe, session) {
    const stale = () => session !== generation;
    const ui = { onStep: setStep, onText: setText };
    // Use Tor for every account, then sign in and start the game.
    setText("Making a new account through Tor…");
    const made = await makeTorAccount((status) => {
      if (stale() || !status) return;
      if (status.state === "queued") {
        const position = Math.max(1, Number(status.position) || 1);
        setText(position > 1 ? `Waiting in the Tor account queue. Position ${position}.` : "You are next in the Tor account queue.");
      } else if (status.state === "creating") {
        setText("Making a new account through Tor…");
      }
    });
    if (stale() || made.aborted) return;
    if (!made.account) throw new Error(made.error);
    try {
      if (ui.onText) ui.onText("Signing in through Tor…");
      const auth = await applyOttaSession(frame, iframe, stale, made.account, ui);
      if (stale()) return;
      if (!auth.ok) throw new Error(auth.error || "Ottaplay did not accept the sign-in session. Try again.");
    } catch (error) {
      if (stale()) return;
      throw new Error((error && error.message) || "Could not sign in with the new Tor account. Try again.");
    }
    await launchGame(game, iframe, stale, ui);
    if (stale()) return;
    loader.classList.add("is-live");
    liveBar.hidden = false;
    liveStartedAt = Date.now();
    liveFrame = iframe;
    startLiveTimer(liveStartedAt + 20 * 60 * 1000);
    startPlayerStyling(iframe);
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

  return { start, stop, restart, sync: syncMount, savedGame: readActiveGame, isLive: () => Boolean(liveFrame) || Boolean(direct && direct.live), isOpen: () => !loader.hidden };
}
