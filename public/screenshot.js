// Drag-to-select screenshot for the right-click panel. It freezes one frame of
// the screen/tab capture and crops the area the user drags over it.
const MAX_SIDE = 1400;

function imageDataUrl(canvas) {
  let url = canvas.toDataURL("image/webp", 0.9);
  if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/png");
  if (url.length > 8_000_000) {
    const small = document.createElement("canvas");
    const scale = Math.sqrt(5_000_000 / url.length);
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    small.getContext("2d")?.drawImage(canvas, 0, 0, small.width, small.height);
    url = small.toDataURL("image/webp", 0.75);
    if (!url.startsWith("data:image/webp")) url = small.toDataURL("image/png");
  }
  return url;
}

export async function captureRegion() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
    throw new Error("Screen capture is not available in this browser.");
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 10 } },
    audio: false,
    preferCurrentTab: true
  });
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  const stop = () => {
    try { for (const track of stream.getTracks()) track.stop(); } catch {}
  };

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The screen capture did not start.")), 8000);
      video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); reject(new Error("Could not read the screen capture.")); };
    });
    try { await video.play(); } catch {}
    if (!video.videoWidth || !video.videoHeight) throw new Error("The screen capture is not ready yet. Try again.");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  } catch (error) {
    stop();
    throw error;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const shot = document.createElement("canvas");
  shot.width = Math.max(1, Math.round(innerWidth * dpr));
  shot.height = Math.max(1, Math.round(innerHeight * dpr));
  shot.getContext("2d").drawImage(video, 0, 0, shot.width, shot.height);

  const overlay = document.createElement("div");
  overlay.className = "lens-shot";
  overlay.innerHTML = `<canvas class="lens-shot-image"></canvas><div class="lens-shot-hint">Drag over an area to send it to AI · Esc to cancel</div><div class="lens-shot-box" hidden></div>`;
  const image = overlay.querySelector(".lens-shot-image");
  image.width = shot.width;
  image.height = shot.height;
  image.getContext("2d").drawImage(shot, 0, 0);
  const box = overlay.querySelector(".lens-shot-box");
  document.body.append(overlay);

  return new Promise((resolve, reject) => {
    let startX = 0;
    let startY = 0;
    let dragging = false;
    let finished = false;

    const cleanup = () => {
      stop();
      window.removeEventListener("keydown", onKey, true);
      overlay.remove();
    };
    const cancel = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
    };
    const point = (event) => ({
      x: Math.max(0, Math.min(innerWidth, event.clientX)),
      y: Math.max(0, Math.min(innerHeight, event.clientY))
    });
    const draw = (event) => {
      const { x, y } = point(event);
      box.style.left = `${Math.min(startX, x)}px`;
      box.style.top = `${Math.min(startY, y)}px`;
      box.style.width = `${Math.abs(x - startX)}px`;
      box.style.height = `${Math.abs(y - startY)}px`;
    };
    const onDown = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const p = point(event);
      startX = p.x;
      startY = p.y;
      dragging = true;
      box.hidden = false;
      draw(event);
      try { overlay.setPointerCapture(event.pointerId); } catch {}
    };
    const onMove = (event) => { if (dragging) draw(event); };
    const onUp = (event) => {
      if (!dragging || finished) return;
      dragging = false;
      draw(event);
      const rect = box.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) { cancel(); return; }
      const sx = Math.max(0, Math.round(rect.left * dpr));
      const sy = Math.max(0, Math.round(rect.top * dpr));
      const sw = Math.min(shot.width - sx, Math.round(rect.width * dpr));
      const sh = Math.min(shot.height - sy, Math.round(rect.height * dpr));
      if (sw < 1 || sh < 1) { cancel(); return; }
      const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(sw * scale));
      out.height = Math.max(1, Math.round(sh * scale));
      out.getContext("2d").drawImage(shot, sx, sy, sw, sh, 0, 0, out.width, out.height);
      finished = true;
      const result = imageDataUrl(out);
      cleanup();
      resolve(result);
    };
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    overlay.addEventListener("pointerdown", onDown);
    overlay.addEventListener("pointermove", onMove);
    overlay.addEventListener("pointerup", onUp);
    overlay.addEventListener("pointercancel", cancel);
    overlay.addEventListener("contextmenu", (event) => event.preventDefault());
    window.addEventListener("keydown", onKey, true);
  });
}
