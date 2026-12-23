const OTTAPLAY = "https://www.ottaplay.com";
const LOGIN_URL = OTTAPLAY + "/login?redirect_uri=" + encodeURIComponent(OTTAPLAY + "/#/platform/cloudgame");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STEPS = [
  { id: "open", label: "Open Ottaplay", title: "Opening Ottaplay", text: "Loading the Ottaplay sign-up page through the Scramjet proxy…" },
  { id: "account", label: "Fill the sign-up form", title: "Creating the account", text: "Asking for a temporary email address and filling the form…" },
  { id: "verify", label: "Pass the security check", title: "Solving the security check", text: "Sliding the puzzle piece into the right place…" },
  { id: "email", label: "Get the email code", title: "Waiting for the email code", text: "Ottaplay is sending a 6-digit code. This can take up to a minute." },
  { id: "register", label: "Finish the account", title: "Finishing the account", text: "Entering the code and signing in…" },
  { id: "launch", label: "Open the game", title: "Opening the game", text: "The account is ready. Loading the game page…" }
];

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

export function createKyroPage({ request, icon, onRender, createFrame, releaseFrame }) {
  const page = document.createElement("section");
  page.className = "cloud-page kyro-page";
  page.innerHTML = `<header class="cloud-toolbar">
      <div class="cloud-brand kyro-brand"><span class="kyro-mark"></span><span>Kyro</span></div>
      <label class="cloud-search"><span class="cloud-search-icon"></span><input type="search" placeholder="Search Ottaplay games…" aria-label="Search Ottaplay games" autocomplete="off"></label>
      <span class="cloud-count" aria-live="polite"></span>
    </header>
    <p class="kyro-lead">Pick a game. Kyro makes a new Ottaplay account, signs in, and opens the game in this browser through Scramjet.</p>
    <div class="cloud-state" role="status" hidden></div>
    <div class="cloud-grid kyro-grid"></div>`;
  page.querySelector(".cloud-search-icon").append(icon("search"));
  const grid = page.querySelector(".kyro-grid");
  const state = page.querySelector(".cloud-state");
  const search = page.querySelector("input");
  const count = page.querySelector(".cloud-count");

  const loader = document.createElement("div");
  loader.className = "kyro-loader";
  loader.hidden = true;
  loader.innerHTML = `<div class="kyro-loader-card">
      <div class="kyro-loader-brand"><span class="kyro-mark"></span><span>Kyro</span></div>
      <div class="kyro-loader-spin" aria-hidden="true"></div>
      <h2 class="kyro-loader-title"></h2>
      <p class="kyro-loader-text"></p>
      <ol class="kyro-steps"></ol>
      <div class="kyro-loader-actions">
        <button type="button" class="kyro-loader-cancel">Cancel</button>
        <button type="button" class="kyro-loader-retry" hidden>Try again</button>
      </div>
    </div>
    <div class="kyro-live-bar" hidden>
      <span class="kyro-live-title"></span>
      <span class="kyro-live-note">New Ottaplay account</span>
      <button type="button" class="kyro-live-exit">Exit game</button>
    </div>`;
  document.body.append(loader);
  const card = loader.querySelector(".kyro-loader-card");
  const spin = loader.querySelector(".kyro-loader-spin");
  const titleEl = loader.querySelector(".kyro-loader-title");
  const textEl = loader.querySelector(".kyro-loader-text");
  const stepsEl = loader.querySelector(".kyro-steps");
  const cancelButton = loader.querySelector(".kyro-loader-cancel");
  const retryButton = loader.querySelector(".kyro-loader-retry");
  const liveBar = loader.querySelector(".kyro-live-bar");
  const liveTitle = loader.querySelector(".kyro-live-title");
  const liveExit = loader.querySelector(".kyro-live-exit");
  for (const step of STEPS) {
    const item = document.createElement("li");
    item.dataset.step = step.id;
    item.textContent = step.label;
    stepsEl.append(item);
  }

  let games = [];
  let loaded = false;
  let loading = null;
  let frame = null;
  let currentFrame = null;
  let busy = false;
  let generation = 0;
  let currentGame = null;
  const coverUrls = new Map();
  const pendingCovers = new Map();
  let coverQueue = [];
  let activeCovers = 0;

  // ---------- loader ----------
  function setStep(id) {
    const step = STEPS.find((entry) => entry.id === id);
    if (!step) return;
    titleEl.textContent = step.title;
    textEl.textContent = step.text;
    const index = STEPS.indexOf(step);
    stepsEl.querySelectorAll("li").forEach((item, i) => {
      item.classList.toggle("is-done", i < index);
      item.classList.toggle("is-active", i === index);
      item.classList.remove("is-failed");
    });
  }

  function resetLoader(game) {
    loader.hidden = false;
    loader.classList.remove("is-live");
    card.hidden = false;
    liveBar.hidden = true;
    spin.hidden = false;
    retryButton.hidden = true;
    cancelButton.textContent = "Cancel";
    liveTitle.textContent = game ? game.name : "Ottaplay";
    setStep("open");
  }

  function detachFrame() {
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
    detachFrame();
    loader.classList.remove("is-live");
    card.hidden = false;
    liveBar.hidden = true;
    spin.hidden = true;
    retryButton.hidden = false;
    cancelButton.textContent = "Close";
    stepsEl.querySelectorAll("li.is-active").forEach((item) => {
      item.classList.remove("is-active");
      item.classList.add("is-failed");
    });
    titleEl.textContent = "Kyro could not finish";
    textEl.textContent = message || "Something went wrong. Try again.";
  }

  function stop() {
    generation += 1;
    detachFrame();
    loader.hidden = true;
    loader.classList.remove("is-live");
    card.hidden = false;
    liveBar.hidden = true;
    busy = false;
  }

  cancelButton.onclick = () => stop();
  liveExit.onclick = () => stop();
  retryButton.onclick = () => {
    const game = currentGame;
    stop();
    if (game) void start(game);
  };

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

  // Wait for the site's own player to start the stream, following its progress text.
  async function waitForPlayer(iframe, stale) {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (stale()) throw fatal("Cancelled");
      const current = frameDocument(iframe);
      if (!current) {
        await sleep(300);
        continue;
      }
      const video = current.querySelector("#remoteVideo");
      if (video && video.videoWidth > 0 && !video.paused) return true;
      const msg = current.querySelector(".cloudplay .loading-msg");
      const percent = current.querySelector(".cloudplay .loading-percent");
      if (msg && msg.textContent && msg.textContent.trim()) {
        textEl.textContent = "Starting the game… " + (percent && percent.textContent ? percent.textContent.trim() + " " : "") + msg.textContent.trim();
      } else {
        textEl.textContent = "Starting the game…";
      }
      const toast = launchError(current);
      if (toast) throw new Error(toast);
      const turn = current.querySelector(".queue_pup .primary-btn");
      if (turn && turn.getClientRects().length) turn.click();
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

  async function start(game) {
    if (busy) return;
    busy = true;
    currentGame = game;
    const session = ++generation;
    detachFrame();
    resetLoader(game);
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-frame";
    iframe.title = "Ottaplay";
    iframe.allow = "autoplay; fullscreen; gamepad";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    currentFrame = iframe;
    loader.insertBefore(iframe, loader.firstChild);
    textEl.textContent = "Connecting to the Scramjet proxy…";
    try {
      frame = await createFrame(iframe);
    } catch (error) {
      if (session === generation) fail((error && error.message) || "The Scramjet proxy is not ready yet. Wait for Polestar to connect, then try again.");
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
        fail(error && error.message ? error.message : "Something went wrong. Try again.");
      }
    }
  }

  async function run(game, iframe, session) {
    const doc = () => frameDocument(iframe);
    const stale = () => session !== generation;

    // 1. Open the Ottaplay sign-up page through Scramjet.
    setStep("open");
    frame.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      return current.querySelector(".register-link-btn") ? current : null;
    }, 60000, "Ottaplay to open. Check that Polestar is connected to Wisp.", stale);

    // 2. Switch to the register form and fill it.
    setStep("account");
    loginDoc.querySelector(".register-link-btn").click();
    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      return email && email.getClientRects().length ? current : null;
    }, 15000, "the sign-up form", stale);

    textEl.textContent = "Asking for a temporary email address…";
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
    setStep("verify");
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
    setStep("email");
    textEl.textContent = "Ottaplay is sending a 6-digit code to " + mail.address + ". This can take up to a minute.";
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
    setStep("register");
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

    // 6. Open the game page and start the game in the site's player.
    setStep("launch");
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
      textEl.textContent = "Starting " + game.name + "…";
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
        textEl.textContent = "Starting the game…";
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
        if (player) await waitForPlayer(iframe, stale);
      }
    }
    if (stale()) return;
    loader.classList.add("is-live");
    card.hidden = true;
    liveBar.hidden = false;
    if (onRender) onRender();
  }

  // ---------- catalog ----------
  function pumpCovers() {
    while (activeCovers < 6 && coverQueue.length) {
      const { image, url } = coverQueue.shift();
      if (!image.isConnected) continue;
      if (coverUrls.has(url)) {
        image.src = coverUrls.get(url);
        continue;
      }
      if (pendingCovers.has(url)) {
        void pendingCovers.get(url).then(() => {
          if (image.isConnected && coverUrls.has(url)) image.src = coverUrls.get(url);
        });
        continue;
      }
      activeCovers += 1;
      const task = (url.startsWith("/api/kyro/cover/") ? fetch(url, { signal: AbortSignal.timeout(15000) }) : request(url))
        .then((response) => {
          if (!response.ok) throw new Error("Cover unavailable");
          return response.blob();
        })
        .then((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          coverUrls.set(url, objectUrl);
          if (image.isConnected) image.src = objectUrl;
        })
        .catch(() => image.remove())
        .finally(() => {
          pendingCovers.delete(url);
          activeCovers -= 1;
          pumpCovers();
        });
      pendingCovers.set(url, task);
    }
  }
  const coverObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      coverObserver.unobserve(entry.target);
      const image = entry.target;
      const url = image.dataset.source;
      if (!url) {
        image.remove();
        continue;
      }
      coverQueue.push({ image, url });
    }
    pumpCovers();
  }, { rootMargin: "180px" });

  function render() {
    const term = search.value.trim().toLowerCase();
    const matches = term ? games.filter((game) => game.name.toLowerCase().includes(term)) : games;
    count.textContent = matches.length ? matches.length + " games" : "";
    grid.replaceChildren();
    coverQueue = [];
    const fragment = document.createDocumentFragment();
    for (const game of matches) {
      const cardEl = document.createElement("article");
      cardEl.className = "cloud-card";
      const button = document.createElement("button");
      button.className = "cloud-play";
      button.type = "button";
      button.setAttribute("aria-label", "Launch " + game.name + " with Kyro");
      button.title = game.name;
      const placeholder = document.createElement("span");
      placeholder.className = "cloud-cover-placeholder";
      placeholder.append(icon("gamepad"));
      const image = document.createElement("img");
      image.alt = "";
      image.decoding = "async";
      if (game.cover) {
        image.dataset.source = game.cover;
        coverObserver.observe(image);
      }
      image.onerror = () => image.remove();
      const label = document.createElement("span");
      label.className = "cloud-game-name";
      label.textContent = game.name;
      const launchIcon = document.createElement("span");
      launchIcon.className = "cloud-launch-icon";
      launchIcon.append(icon("zap"));
      button.append(placeholder, image, label, launchIcon);
      button.onclick = () => void start(game);
      cardEl.append(button);
      fragment.append(cardEl);
    }
    grid.append(fragment);
  }

  function setState(message, retry) {
    state.replaceChildren();
    state.hidden = !message;
    if (!message) return;
    const text = document.createElement("span");
    text.textContent = message;
    state.append(text);
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cloud-retry";
      button.textContent = "Try again";
      button.onclick = () => void load(true);
      state.append(button);
    }
  }

  async function load(force) {
    if (loading) return loading;
    if (loaded && !force) return;
    setState("Loading Ottaplay games…");
    loading = (async () => {
      try {
        const response = await fetch("/api/ottaplay/games", { signal: AbortSignal.timeout(90000) });
        if (!response.ok) throw new Error("Game list is unavailable.");
        const data = await response.json();
        games = Array.isArray(data) ? data : Array.isArray(data && data.games) ? data.games : [];
        games = games.filter((game) => game && game.id && game.name).map((game) => ({ id: String(game.id), name: String(game.name), cover: game.cover || null }));
        loaded = true;
        setState(games.length ? "" : "No Ottaplay games were found.");
        render();
        if (onRender) onRender();
      } catch (error) {
        setState("Could not load Ottaplay games. " + (error && error.message ? error.message : ""), true);
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  search.addEventListener("input", render);
  return { page, load };
}
