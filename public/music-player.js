// Shared music player. One Audio element lives in the Polestar shell so music
// keeps playing while tabs change and also drives the sidebar widget.

const STATE_KEY = "polestar-music-state";
const LIKED_KEY = "polestar-music-liked";
const MAX_QUEUE = 100;

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function validTrack(track) {
  return Boolean(track && typeof track === "object" && track.id !== undefined && track.id !== null && typeof track.title === "string" && track.title);
}

export function trackKey(track) {
  return `${track?.source || ""}:${track?.id ?? ""}`;
}

export function sameTrack(first, second) {
  return Boolean(first && second && trackKey(first) === trackKey(second));
}

export function artworkUrl(track) {
  const raw = track?.artwork;
  if (!raw) return "";
  return `/api/music/art?u=${encodeURIComponent(String(raw))}`;
}

export function formatTime(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "0:00";
  const whole = Math.floor(value);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}

export function loadLiked() {
  const list = readJson(LIKED_KEY, []);
  return Array.isArray(list) ? list.filter(validTrack) : [];
}

export function isTrackLiked(track) {
  return Boolean(track && loadLiked().some((item) => sameTrack(item, track)));
}

export function toggleLiked(track) {
  if (!validTrack(track)) return false;
  const liked = loadLiked();
  const index = liked.findIndex((item) => sameTrack(item, track));
  if (index >= 0) liked.splice(index, 1);
  else liked.unshift(track);
  const trimmed = liked.slice(0, 200);
  try { localStorage.setItem(LIKED_KEY, JSON.stringify(trimmed)); } catch {}
  return index < 0;
}

function streamUrl(track) {
  const params = new URLSearchParams({ id: String(track.id) });
  if (track.isrc) params.set("isrc", String(track.isrc));
  if (track.source) params.set("source", String(track.source));
  if (track.title) params.set("title", String(track.title));
  if (track.artist) params.set("artist", String(track.artist));
  if (track.duration) params.set("duration", String(track.duration));
  return `/api/music/stream?${params.toString()}`;
}

const audio = new Audio();
audio.preload = "metadata";
const listeners = new Set();
const state = {
  queue: [],
  index: -1,
  current: null,
  playing: false,
  loading: false,
  error: "",
  currentTime: 0,
  duration: 0
};

function snapshot() {
  return { ...state, hasSource: Boolean(audio.src) };
}

function emit() {
  const value = snapshot();
  for (const listener of listeners) {
    try { listener(value); } catch {}
  }
}

function subscribe(listener) {
  listeners.add(listener);
  listener(snapshot());
  return () => listeners.delete(listener);
}

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({
      queue: state.queue.slice(0, MAX_QUEUE),
      index: state.index
    }));
  } catch {}
}

function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const track = state.current;
  if (!track) {
    navigator.mediaSession.metadata = null;
    return;
  }
  const art = artworkUrl(track);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist || "",
      album: track.album || "",
      artwork: art ? [{ src: art, sizes: "640x640", type: "image/jpeg" }] : []
    });
  } catch {}
  try {
    navigator.mediaSession.playbackState = state.playing ? "playing" : "paused";
  } catch {}
}

if ("mediaSession" in navigator) {
  try {
    navigator.mediaSession.setActionHandler("play", () => { playAudio(); });
    navigator.mediaSession.setActionHandler("pause", () => { audio.pause(); });
    navigator.mediaSession.setActionHandler("previoustrack", () => { prev(); });
    navigator.mediaSession.setActionHandler("nexttrack", () => { next(); });
  } catch {}
}

function playAudio() {
  if (!state.current) return;
  if (!audio.src) { startTrack(state.current, true); return; }
  state.error = "";
  state.loading = true;
  emit();
  const attempt = audio.play();
  if (attempt && typeof attempt.then === "function") {
    attempt.then(() => {
      state.loading = false;
      emit();
    }).catch((error) => {
      if (error && error.name === "AbortError") return;
      state.loading = false;
      state.playing = false;
      state.error = "Could not play this track.";
      emit();
    });
  }
}

function startTrack(track, autoplay = true) {
  if (!validTrack(track)) return;
  state.current = track;
  state.error = "";
  state.currentTime = 0;
  state.duration = Number(track.duration) || 0;
  state.loading = Boolean(autoplay);
  state.playing = false;
  audio.src = streamUrl(track);
  try { audio.currentTime = 0; } catch {}
  updateMediaSession();
  emit();
  saveState();
  if (autoplay) playAudio();
}

function play(track, list) {
  if (!validTrack(track)) return;
  const queue = (Array.isArray(list) && list.length ? list : [track]).filter(validTrack).slice(0, MAX_QUEUE);
  let index = queue.findIndex((item) => sameTrack(item, track));
  if (index < 0) { queue.unshift(track); index = 0; }
  state.queue = queue;
  state.index = index;
  startTrack(queue[index], true);
}

function toggle() {
  if (!state.current) return;
  if (!audio.src) { playAudio(); return; }
  if (audio.paused) { playAudio(); return; }
  audio.pause();
  state.playing = false;
  emit();
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (state.index + 1 < state.queue.length) {
    state.index += 1;
    startTrack(state.queue[state.index], true);
    return;
  }
  if (!auto && state.queue.length > 1) {
    state.index = 0;
    startTrack(state.queue[0], true);
    return;
  }
  if (auto) {
    state.playing = false;
    state.loading = false;
    emit();
    return;
  }
  if (audio.src) {
    try { audio.currentTime = 0; } catch {}
    playAudio();
  }
}

function prev() {
  if (!state.current) return;
  if (audio.src && audio.currentTime > 3) {
    try { audio.currentTime = 0; } catch {}
    if (audio.paused) playAudio();
    return;
  }
  if (!state.queue.length) return;
  const target = state.index > 0 ? state.index - 1 : state.queue.length - 1;
  if (target === state.index && audio.src) {
    try { audio.currentTime = 0; } catch {}
    if (audio.paused) playAudio();
    return;
  }
  state.index = target;
  startTrack(state.queue[target], true);
}

function seek(fraction) {
  const value = Math.max(0, Math.min(1, Number(fraction) || 0));
  if (audio.src && Number.isFinite(audio.duration) && audio.duration > 0) {
    try { audio.currentTime = value * audio.duration; } catch {}
    state.currentTime = audio.currentTime;
    emit();
  }
}

audio.addEventListener("playing", () => {
  state.playing = true;
  state.loading = false;
  state.error = "";
  updateMediaSession();
  emit();
});
audio.addEventListener("play", () => {
  state.playing = true;
  emit();
});
audio.addEventListener("pause", () => {
  if (audio.ended) return;
  state.playing = false;
  updateMediaSession();
  emit();
});
audio.addEventListener("waiting", () => {
  if (!audio.src) return;
  state.loading = true;
  emit();
});
audio.addEventListener("canplay", () => {
  state.loading = false;
  emit();
});
audio.addEventListener("loadedmetadata", () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  emit();
});
audio.addEventListener("durationchange", () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  emit();
});
audio.addEventListener("timeupdate", () => {
  state.currentTime = audio.currentTime || 0;
  emit();
});
audio.addEventListener("ended", () => {
  state.playing = false;
  state.currentTime = 0;
  updateMediaSession();
  emit();
  next(true);
});
audio.addEventListener("error", () => {
  if (!audio.src || !audio.error) return;
  state.error = "Could not play this track.";
  state.loading = false;
  state.playing = false;
  emit();
});

// Restore the last queue so the sidebar widget can show the last song, paused.
const saved = readJson(STATE_KEY, null);
if (saved && Array.isArray(saved.queue)) {
  const queue = saved.queue.filter(validTrack).slice(0, MAX_QUEUE);
  if (queue.length) {
    state.queue = queue;
    state.index = Math.min(Math.max(0, Number(saved.index) || 0), queue.length - 1);
    state.current = queue[state.index];
    state.duration = Number(state.current.duration) || 0;
    updateMediaSession();
  }
}

export const musicPlayer = {
  subscribe,
  getState: snapshot,
  play,
  toggle,
  next,
  prev,
  seek,
  audio
};
