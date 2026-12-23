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

export function createKyroLauncher({ createFrame, releaseFrame }) {
  const loader = document.createElement("div");
  loader.className = "kyro-loader";
  loader.hidden = true;
  loader.innerHTML = `<div class="kyro-loader-card">
      <div class="kyro-loader-brand"><img src="/polestar-logo.svg" alt="Polestar" /></div>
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
  const liveNoteEl = loader.querySelector(".kyro-live-note");
  for (const step of STEPS) {
    const item = document.createElement("li");
    item.dataset.step = step.id;
    item.textContent = step.label;
    stepsEl.append(item);
  }

  let loading = null;
  let frame = null;
  let currentFrame = null;
  let busy = false;
  let generation = 0;
  let currentGame = null;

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
    titleEl.textContent = "Could not start the game";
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

  // ---------- keyboard ----------
  let liveFrame = null;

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

  // ---------- account queue ----------
  const READY_TARGET = 2;
  let warming = false;

  async function claimAccount() {
    try {
      const response = await fetch("/api/kyro/accounts/claim", { method: "POST", signal: AbortSignal.timeout(8000) });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      const account = data && data.account;
      return account && account.email && account.password ? account : null;
    } catch { return null; }
  }

  async function storeAccount(account) {
    try {
      const response = await fetch("/api/kyro/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(account),
        signal: AbortSignal.timeout(8000)
      });
      return response.ok;
    } catch { return false; }
  }

  async function accountQueue() {
    try {
      const response = await fetch("/api/kyro/accounts", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      return data && typeof data.count === "number" ? data : null;
    } catch { return null; }
  }

  // Keep a small queue of ready accounts for later game launches.
  async function warm() {
    if (warming) return;
    warming = true;
    try {
      for (let attempt = 0; attempt < READY_TARGET; attempt += 1) {
        const info = await accountQueue();
        if (!info) return;
        const limit = Math.min(typeof info.limit === "number" ? info.limit : READY_TARGET, READY_TARGET);
        if (info.count >= limit) return;
        if (!(await createWarmAccount())) return;
      }
    } finally {
      warming = false;
    }
  }

  async function createWarmAccount() {
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-warm-frame";
    iframe.title = "Ottaplay account setup";
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    document.body.append(iframe);
    let warmFrame = null;
    try {
      warmFrame = await createFrame(iframe);
      const created = await signUp(warmFrame, iframe, () => false, {});
      return await storeAccount(created);
    } catch (error) {
      console.warn("[kyro] account warm-up failed", error && error.message ? error.message : error);
      return false;
    } finally {
      try { iframe.src = "about:blank"; } catch {}
      if (warmFrame && typeof releaseFrame === "function") {
        try { releaseFrame(warmFrame); } catch {}
      }
      try { iframe.remove(); } catch {}
    }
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

  async function signUp(frameObj, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    const step = (id, text) => { if (onStep) onStep(id); if (onText && text) onText(text); };

    // 1. Open the Ottaplay sign-up page through Scramjet.
    step("open", "Loading the Ottaplay sign-up page through the Scramjet proxy…");
    frameObj.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      return current.querySelector(".register-link-btn") ? current : null;
    }, 60000, "Ottaplay to open. Check that Polestar is connected to Wisp.", stale);

    // 2. Switch to the register form and fill it.
    step("account", "Asking for a temporary email address and filling the form…");
    loginDoc.querySelector(".register-link-btn").click();

    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      return email && email.getClientRects().length ? current : null;
    }, 15000, "the sign-up form", stale);

    if (onText) onText("Asking for a temporary email address…");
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
    step("verify", "Sliding the puzzle piece into the right place…");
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
    step("email", "Ottaplay is sending a 6-digit code to " + mail.address + ". This can take up to a minute.");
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
    step("register", "Entering the code and signing in…");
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

  async function signIn(frameObj, iframe, stale, account, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    const step = (id, text) => { if (onStep) onStep(id); if (onText && text) onText(text); };
    step("open", "Loading a ready Ottaplay account…");
    frameObj.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email");
      return email && email.getClientRects().length ? current : null;
    }, 60000, "Ottaplay to open. Check that Polestar is connected to Wisp.", stale);
    step("account", "Signing in with a ready account…");
    const win = iframe.contentWindow;
    if (!win) throw new Error("The Ottaplay page closed. Try again.");
    const agree = loginDoc.querySelector("#statecheck_register");
    if (agree && !agree.checked) agree.click();
    setField(win, loginDoc.querySelector("#email"), account.email);
    setField(win, loginDoc.querySelector("#password"), account.password);
    await sleep(150);
    const button = loginDoc.querySelector('button[onclick="login()"]') || loginDoc.querySelector("button.login_sub.login_need");
    if (!button) throw new Error("The sign-in button was not found.");
    button.click();
    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) {
        const error = new Error("The ready account could not sign in: " + popup);
        error.kyroAccount = true;
        throw error;
      }
      const email = current.querySelector("#email");
      if (!email && current.readyState === "complete" && current.body && current.body.childElementCount) return current;
      return null;
    }, 45000, "the ready account to sign in", stale);
  }

  async function launchGame(game, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    // 6. Open the game page and start the game in the site's player.
    if (onStep) onStep("launch");
    if (onText) onText("The account is ready. Loading the game page…");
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
        if (player) await waitForPlayer(iframe, stale);
      }
    }
  }

  async function run(game, iframe, session) {
    const stale = () => session !== generation;
    const ui = { onStep: setStep, onText: (text) => { if (text) textEl.textContent = text; } };
    let usedReady = false;
    let account = await claimAccount();
    if (account) {
      try {
        await signIn(frame, iframe, stale, account, ui);
        usedReady = true;
      } catch (error) {
        if (error && error.kyroAccount) {
          console.warn("[kyro] ready account failed, creating a new one", error.message);
          account = null;
        } else throw error;
      }
    }
    if (!account) await signUp(frame, iframe, stale, ui);
    await launchGame(game, iframe, stale, ui);
    if (stale()) return;
    liveNoteEl.textContent = usedReady ? "Ready account" : "New Ottaplay account";
    loader.classList.add("is-live");
    card.hidden = true;
    liveBar.hidden = false;
    liveFrame = iframe;
    focusGame(iframe);
    void warm();
  }

  return { start, stop, warm };
}
