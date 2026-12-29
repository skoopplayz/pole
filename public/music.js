const RECENT_KEY = "polestar-music-recent";
const VOLUME_KEY = "polestar-music-volume";
const ARTISTS_KEY = "polestar-music-artists";
const SOURCE_LABEL = { deezer: "Deezer", audius: "Audius", netease: "NetEase", tidal: "TIDAL" };
const VIEWS = ["home", "search", "library", "now", "artist"];
const RETURN_VIEWS = ["home", "library", "search"];

function icon(name) {
  return `<i data-lucide="${name}"></i>`;
}
function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}
function readStored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function writeStored(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function formatTime(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
}
function formatCount(value) {
  const number = Math.max(0, Number(value) || 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(number));
}
function normalizeArtistName(name) {
  return String(name == null ? "" : name).replace(/\s+/g, " ").trim().toLowerCase();
}
function trackAlbumMeta(track) {
  const album = track.album && track.album.trim().toLowerCase() !== track.title.trim().toLowerCase() ? track.album.trim() : "";
  return [album, track.duration > 0 ? formatTime(track.duration) : ""].filter(Boolean).join(" · ");
}
function trackKey(track) { return track ? `${track.source}:${track.id}` : ""; }
function trackDedupeKey(track) {
  if (!track) return "";
  const clean = value => String(value == null ? "" : value).toLowerCase()
    .replace(/\b(?:feat|ft|featuring)\.?\s+.*$/iu, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  const title = clean(track.title);
  return title ? `${title}|${clean(track.artist)}` : trackKey(track);
}
function sanitizeTrack(track) {
  if (!track || typeof track !== "object") return null;
  const source = String(track.source || "");
  const id = String(track.id || "");
  if (!SOURCE_LABEL[source] || !id || !track.title) return null;
  const cover = typeof track.cover === "string" && track.cover.startsWith("/api/music/image?") ? track.cover : "";
  const coverFallbacks = Array.isArray(track.coverFallbacks)
    ? track.coverFallbacks.filter(url => typeof url === "string" && url.startsWith("/api/music/image?") && url !== cover).slice(0, 6)
    : [];
  const playable = source !== "tidal";
  const stream = playable
    ? (typeof track.stream === "string" && track.stream.startsWith("/api/music/stream?")
      ? track.stream
      : `/api/music/stream?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`)
    : "";
  return {
    id, source, title: String(track.title), artist: String(track.artist || "Unknown artist"),
    album: String(track.album || ""), cover, coverFallbacks, duration: Math.max(0, Number(track.duration) || 0),
    stream, playable, link: typeof track.link === "string" && /^https:\/\//i.test(track.link) ? track.link : ""
  };
}
function uniqueTracks(tracks) {
  const seen = new Set();
  const result = [];
  for (const raw of tracks || []) {
    const track = sanitizeTrack(raw);
    if (!track) continue;
    const key = trackKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(track);
  }
  return result;
}
function parseLrc(text) {
  const rawLines = String(text || "").split(/\r?\n/);
  let offset = 0;
  for (const raw of rawLines) {
    const match = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i.exec(raw);
    if (match) offset = (Number(match[1]) || 0) / 1000;
  }
  const parseStamp = (minutes, seconds, fractionRaw) => {
    const fraction = String(fractionRaw || "0").padEnd(3, "0").slice(0, 3);
    return Math.max(0, Number(minutes) * 60 + Number(seconds) + Number(fraction) / 1000 - offset);
  };
  const lines = [];
  for (const raw of rawLines) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, "").trim();
    if (!body) continue;
    const cleanText = body.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim();
    if (!cleanText) continue;
    // Enhanced LRC (used by lrc.red) adds a timestamp before every word.
    // Keep those times for exact karaoke fill; fall back to proportional
    // timing when a line has no word tags.
    const words = [];
    if (/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(body)) {
      const wordPattern = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
      let match;
      while ((match = wordPattern.exec(body))) {
        const time = parseStamp(match[1], match[2], match[3]);
        for (const piece of match[4].split(/\s+/).filter(Boolean)) words.push({ time, text: piece });
      }
    }
    const timedWords = words.length && words.map(word => word.text).join(" ") === cleanText ? words : [];
    for (const stamp of stamps) {
      lines.push({ time: parseStamp(stamp[1], stamp[2], stamp[3]), text: cleanText, words: timedWords });
    }
  }
  lines.sort((first, second) => first.time - second.time);
  return lines;
}

export function createMusicPage({ onRender, openExternal } = {}) {
  const storedRecent = Array.isArray(readStored(RECENT_KEY, [])) ? readStored(RECENT_KEY, []) : [];
  const storedVolume = Number(readStored(VOLUME_KEY, 0.8));
  const storedArtists = Array.isArray(readStored(ARTISTS_KEY, [])) ? readStored(ARTISTS_KEY, []) : [];
  const favorites = storedArtists.filter(item => item && typeof item.name === "string" && item.name.trim())
    .map(item => ({
      name: item.name.replace(/\s+/g, " ").trim(),
      cover: typeof item.cover === "string" && item.cover.startsWith("/api/music/image?") ? item.cover : "",
      coverFallbacks: Array.isArray(item.coverFallbacks) ? item.coverFallbacks.filter(url => typeof url === "string" && url.startsWith("/api/music/image?") && url !== item.cover).slice(0, 5) : []
    }));
  const state = {
    view: "home", previousView: "home", returnView: "home", returnScroll: 0,
    artistName: "", artist: null, artistTracks: [], artistLoading: false, artistError: "",
    artistInfo: false, artistReturnView: "home", artistReturnScroll: 0,
    favorites,
    searchQuery: "", searchResults: [], searchSources: {},
    searchLoading: false, searchError: "",
    charts: null, chartsLoading: false, chartsError: "",
    recent: uniqueTracks(storedRecent),
    queue: [], queueIndex: -1, current: null, playing: false, loading: false,
    currentTime: 0, duration: 0, shuffle: false, repeat: "off", nowTab: "lyrics",
    lyrics: { key: "", loading: false, error: "", synced: false, lines: [], plain: "", source: "", instrumental: false },
    volume: Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : 0.8
  };

  const page = document.createElement("section");
  page.className = "music-page";
  page.setAttribute("aria-label", "Music");
  page.innerHTML = `
    <div class="music-scroll">
      <header class="music-top">
        <div class="music-topbar">
          <form class="music-search" role="search" aria-label="Search music">
            ${icon("search")}
            <input class="music-search-input" type="search" placeholder="Search songs, artists and albums" aria-label="Search songs, artists and albums" autocomplete="off" spellcheck="false" />
            <button type="button" class="music-search-clear" aria-label="Clear search" title="Clear search" hidden>${icon("x")}</button>
          </form>
          <div class="music-tabs" role="tablist" aria-label="Music sections">
            <button type="button" role="tab" class="music-tab is-active" data-music-view="home" aria-selected="true">Home</button>
            <button type="button" role="tab" class="music-tab" data-music-view="library" aria-selected="false">Library</button>
          </div>
        </div>
      </header>
      <div class="music-content">
        <section class="music-view" data-music-panel="home"></section>
        <section class="music-view" data-music-panel="search" hidden></section>
        <section class="music-view" data-music-panel="library" hidden></section>
        <section class="music-view" data-music-panel="artist" hidden></section>
        <section class="music-view" data-music-panel="now" hidden></section>
      </div>
    </div>
    <footer class="music-player" aria-label="Music player" hidden>
      <div class="music-playing">
        <button type="button" class="music-player-art-button" data-music-action="open-now" aria-label="Open now playing" title="Open now playing">
          <span class="music-player-art music-art">${icon("music")}</span>
        </button>
        <div class="music-playing-info">
          <strong class="music-player-title">Nothing playing</strong>
          <span class="music-player-artist">Pick a song to start</span>
        </div>
      </div>
      <div class="music-controls">
        <div class="music-buttons">
          <button type="button" class="music-control music-shuffle" data-music-action="shuffle" aria-label="Shuffle" aria-pressed="false" title="Shuffle">${icon("arrows-shuffle")}</button>
          <button type="button" class="music-control music-prev" data-music-action="prev" aria-label="Previous track" title="Previous">${icon("player-track-prev")}</button>
          <button type="button" class="music-control music-play" data-music-action="play" aria-label="Play" title="Play" disabled>${icon("player-play")}</button>
          <button type="button" class="music-control music-next" data-music-action="next" aria-label="Next track" title="Next">${icon("player-track-next")}</button>
          <button type="button" class="music-control music-repeat" data-music-action="repeat" aria-label="Repeat off" title="Repeat off" aria-pressed="false">${icon("repeat")}</button>
        </div>
        <div class="music-progress">
          <span class="music-time music-time-current">0:00</span>
          <input class="music-range music-progress-range" type="range" min="0" max="1000" step="1" value="0" aria-label="Playback position" disabled />
          <span class="music-time music-time-duration">0:00</span>
        </div>
      </div>
      <div class="music-player-right">
        <button type="button" class="music-control music-player-tool music-queue-button" data-music-action="open-queue" aria-label="Queue" title="Queue" aria-pressed="false">${icon("playlist")}</button>
        <button type="button" class="music-control music-player-tool music-lyrics-button" data-music-action="show-lyrics" aria-label="Lyrics" title="Lyrics" aria-pressed="false">${icon("quote")}</button>
        <div class="music-volume-group">
          <button type="button" class="music-control music-mute" data-music-action="mute" aria-label="Mute" title="Mute">${icon("volume")}</button>
          <input class="music-range music-volume" type="range" min="0" max="100" step="1" value="80" aria-label="Volume" />
        </div>
        <button type="button" class="music-control music-player-tool music-now-button" data-music-action="open-now" aria-label="Open full player" title="Open full player" aria-pressed="false">${icon("maximize")}</button>
      </div>
    </footer>
    <div class="music-menu" role="menu" aria-label="Track actions" hidden></div>
    <div class="music-notice" role="status" aria-live="polite" hidden></div>
    <audio class="music-audio" preload="metadata"></audio>`;

  const scrollRoot = page.querySelector(".music-scroll");
  const topBar = page.querySelector(".music-top");
  const player = page.querySelector(".music-player");
  const searchForm = page.querySelector(".music-search");
  const searchInput = page.querySelector(".music-search-input");
  const searchClear = page.querySelector(".music-search-clear");
  const nowButton = page.querySelector(".music-now-button");
  const queueButton = page.querySelector(".music-queue-button");
  const lyricsButton = page.querySelector(".music-lyrics-button");
  const playerArt = page.querySelector(".music-player-art");
  const playerTitle = page.querySelector(".music-player-title");
  const playerArtist = page.querySelector(".music-player-artist");
  const playButton = page.querySelector(".music-play");
  const prevButton = page.querySelector(".music-prev");
  const nextButton = page.querySelector(".music-next");
  const shuffleButton = page.querySelector(".music-shuffle");
  const repeatButton = page.querySelector(".music-repeat");
  const muteButton = page.querySelector(".music-mute");
  const progressRange = page.querySelector(".music-progress-range");
  const timeCurrent = page.querySelector(".music-time-current");
  const timeDuration = page.querySelector(".music-time-duration");
  const volumeRange = page.querySelector(".music-volume");
  const notice = page.querySelector(".music-notice");
  const audio = page.querySelector(".music-audio");
  const viewRoots = {
    home: page.querySelector('[data-music-panel="home"]'),
    search: page.querySelector('[data-music-panel="search"]'),
    library: page.querySelector('[data-music-panel="library"]'),
    artist: page.querySelector('[data-music-panel="artist"]'),
    now: page.querySelector('[data-music-panel="now"]')
  };
  const trackMenu = page.querySelector(".music-menu");
  const navButtons = [...page.querySelectorAll(".music-tab[data-music-view]")];
  const listMap = new Map();
  const trackMap = new Map();

  let searchSeq = 0;
  let searchTimer = 0;
  let warmTimer = 0;
  let scrubbingInput = null;
  let playbackRetryKey = "";
  let noticeTimer = 0;
  let lyricsActiveIndex = -2;
  let lyricFrame = 0;
  let lyricScrollHoldUntil = 0;
  let pendingSeekTime = null;
  let playlistBusy = false;
  let menuKey = "";
  let menuListId = "";
  let artistRequest = 0;
  let queueDrag = null;
  const scrollAnim = { raf: 0, mode: "", target: 0, from: 0, start: 0, duration: 0, lastTime: 0 };

  audio.preload = "metadata";
  audio.volume = state.volume;
  volumeRange.value = String(Math.round(state.volume * 100));
  setRangeFill(volumeRange, state.volume * 100);
  bindRangeInteractions(progressRange);
  bindRangeInteractions(volumeRange);

  function setRangeFill(input, percent) {
    input.style.setProperty("--fill", `${Math.max(0, Math.min(100, Number(percent) || 0))}%`);
  }
  function paintIcons() {
    try { onRender?.(); } catch {}
  }
  function maxScrollTop() {
    return Math.max(0, scrollRoot.scrollHeight - scrollRoot.clientHeight);
  }
  function cancelScrollAnim() {
    if (scrollAnim.raf) cancelAnimationFrame(scrollAnim.raf);
    scrollAnim.raf = 0;
    scrollAnim.mode = "";
  }
  function easeInOutCubic(value) {
    return value < 0.5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2;
  }
  function scrollFrame(now) {
    if (scrollAnim.mode === "timed") {
      const elapsed = Math.min(1, (now - scrollAnim.start) / scrollAnim.duration);
      const eased = easeInOutCubic(elapsed);
      scrollRoot.scrollTop = scrollAnim.from + (scrollAnim.target - scrollAnim.from) * eased;
      if (elapsed >= 1) { scrollAnim.raf = 0; scrollAnim.mode = ""; return; }
      scrollAnim.raf = requestAnimationFrame(scrollFrame);
      return;
    }
    if (scrollAnim.mode === "glide") {
      const current = scrollRoot.scrollTop;
      const diff = scrollAnim.target - current;
      if (Math.abs(diff) < 0.5) {
        scrollRoot.scrollTop = scrollAnim.target;
        scrollAnim.raf = 0;
        scrollAnim.mode = "";
        return;
      }
      const elapsed = Math.min(40, Math.max(8, now - scrollAnim.lastTime));
      const factor = 1 - Math.pow(1 - 0.24, elapsed / 16.6667);
      scrollRoot.scrollTop = current + diff * factor;
      scrollAnim.lastTime = now;
      scrollAnim.raf = requestAnimationFrame(scrollFrame);
    }
  }
  function animateScrollTo(target, duration = 300) {
    const limit = maxScrollTop();
    const next = Math.max(0, Math.min(limit, Number(target) || 0));
    cancelScrollAnim();
    if (!duration || Math.abs(next - scrollRoot.scrollTop) < 1) {
      scrollRoot.scrollTop = next;
      return;
    }
    scrollAnim.mode = "timed";
    scrollAnim.from = scrollRoot.scrollTop;
    scrollAnim.target = next;
    scrollAnim.start = performance.now();
    scrollAnim.duration = duration;
    scrollAnim.raf = requestAnimationFrame(scrollFrame);
  }
  function markLyricScrollHold() {
    lyricScrollHoldUntil = Date.now() + 4200;
  }
  scrollRoot.addEventListener("wheel", event => {
    if (event.ctrlKey) return;
    const rawDelta = event.deltaY;
    if (Math.abs(rawDelta) < 0.01) return;
    const limit = maxScrollTop();
    if (limit <= 0) return;
    event.preventDefault();
    closeTrackMenu();
    markLyricScrollHold();
    const unit = event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? scrollRoot.clientHeight : 1;
    const base = scrollAnim.mode === "glide" ? scrollAnim.target : scrollRoot.scrollTop;
    const next = Math.max(0, Math.min(limit, base + rawDelta * unit));
    cancelScrollAnim();
    scrollAnim.mode = "glide";
    scrollAnim.target = next;
    scrollAnim.lastTime = performance.now();
    scrollAnim.raf = requestAnimationFrame(scrollFrame);
  }, { passive: false });
  scrollRoot.addEventListener("pointerdown", () => { cancelScrollAnim(); closeTrackMenu(); markLyricScrollHold(); });
  scrollRoot.addEventListener("touchstart", () => { cancelScrollAnim(); closeTrackMenu(); markLyricScrollHold(); }, { passive: true });
  scrollRoot.addEventListener("keydown", markLyricScrollHold);
  function hydrateImages(root) {
    if (!root) return;
    root.querySelectorAll("img.music-art-img").forEach(image => {
      const onError = () => {
        let fallbacks = [];
        try { fallbacks = JSON.parse(image.dataset.fallbacks || "[]"); } catch {}
        if (Array.isArray(fallbacks) && fallbacks.length) {
          image.dataset.fallbacks = JSON.stringify(fallbacks.slice(1));
          if (fallbacks[0] && fallbacks[0] !== image.src) {
            image.addEventListener("error", onError, { once: true });
            image.src = fallbacks[0];
            return;
          }
        }
        image.remove();
      };
      image.addEventListener("error", onError, { once: true });
    });
  }
  function showNotice(message, duration = 4200) {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, duration);
  }
  function artMarkup(track, fallbackName = "music") {
    const fallback = icon(fallbackName);
    if (!track || !track.cover) return fallback;
    const fallbacks = Array.isArray(track.coverFallbacks) && track.coverFallbacks.length ? ` data-fallbacks="${esc(JSON.stringify(track.coverFallbacks))}"` : "";
    return `${fallback}<img class="music-art-img" loading="lazy" src="${esc(track.cover)}"${fallbacks} alt="" />`;
  }
  function openTidalTrack(track) {
    const link = track && track.link;
    if (!link || !/^https:\/\/tidal\.com\//i.test(link)) {
      showNotice("This track link is not available.");
      return;
    }
    if (typeof openExternal === "function") openExternal(link);
    else window.open(link, "_blank", "noopener,noreferrer");
    showNotice(`Opening “${track.title}” in a new tab.`, 3000);
  }
  function registerTracks(tracks) {
    const clean = uniqueTracks(tracks);
    for (const track of clean) trackMap.set(trackKey(track), track);
    return clean;
  }
  function registerList(listId, tracks) {
    const clean = registerTracks(tracks);
    listMap.set(listId, clean);
    return clean;
  }
  function isCurrent(track) {
    return Boolean(state.current && trackKey(state.current) === trackKey(track));
  }

  function closeTrackMenu() {
    if (trackMenu.hidden && !menuKey) return;
    menuKey = "";
    menuListId = "";
    trackMenu.hidden = true;
    trackMenu.innerHTML = "";
    for (const button of page.querySelectorAll('[data-track-menu][aria-expanded="true"]')) button.setAttribute("aria-expanded", "false");
  }
  function openTrackMenu(button) {
    const key = button.dataset.trackMenu || "";
    const listId = button.dataset.list || "";
    const list = listMap.get(listId) || null;
    const track = (list && list.find(item => trackKey(item) === key)) || trackMap.get(key) || null;
    if (!track) return;
    if (menuKey === key && !trackMenu.hidden) { closeTrackMenu(); return; }
    closeTrackMenu();
    const current = isCurrent(track);
    const playable = track.playable !== false;
    const items = [];
    items.push({ action: "play", icon: current && state.playing ? "player-pause" : "player-play", label: current && state.playing ? "Pause" : playable ? "Play now" : "Open on TIDAL" });
    if (playable) items.push({ action: "play-next", icon: "playlist-add", label: "Play next" });
    if (track.artist && !/^unknown artist$/i.test(track.artist)) items.push({ action: "artist", icon: "user", label: "Go to artist" });
    if (track.source === "tidal" && /^https:\/\/tidal\.com\//i.test(track.link || "")) items.push({ action: "tidal", icon: "external-link", label: "Open on TIDAL" });
    trackMenu.innerHTML = items.map(item => `<button type="button" role="menuitem" class="music-menu-item" data-menu-action="${item.action}">${icon(item.icon)}<span>${esc(item.label)}</span></button>`).join("");
    menuKey = key;
    menuListId = listId;
    trackMenu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    paintIcons();
    const pageRect = page.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const width = trackMenu.offsetWidth || 196;
    const height = trackMenu.offsetHeight || 160;
    let left = rect.right - pageRect.left - width;
    left = Math.max(8, Math.min(pageRect.width - width - 8, left));
    let top = rect.bottom - pageRect.top + 6;
    if (top + height > pageRect.height - 8) top = Math.max(8, rect.top - pageRect.top - height - 6);
    trackMenu.style.left = `${Math.round(left)}px`;
    trackMenu.style.top = `${Math.round(top)}px`;
  }
  function queueTrackNext(track) {
    const clean = sanitizeTrack(track);
    if (!clean || !clean.playable) return;
    if (state.current && trackKey(state.current) === trackKey(clean)) { showNotice("This track is already playing.", 2400); return; }
    const existing = state.queue.findIndex(item => trackKey(item) === trackKey(clean));
    if (existing >= 0) {
      state.queue.splice(existing, 1);
      if (existing <= state.queueIndex) state.queueIndex = Math.max(0, state.queueIndex - 1);
    }
    const insertAt = state.current ? Math.max(0, Math.min(state.queue.length, state.queueIndex + 1)) : state.queue.length;
    state.queue.splice(insertAt, 0, clean);
    registerTracks(state.queue);
    if (state.view === "now") renderQueuePane();
    showNotice(`“${clean.title}” will play next.`, 2600);
  }

  function artistLinkMarkup(name) {
    const clean = String(name == null ? "" : name).replace(/\s+/g, " ").trim();
    if (!clean || /^unknown artist$/i.test(clean)) return esc(clean);
    return `<button type="button" class="music-artist-link" data-artist="${esc(clean)}" title="Open ${esc(clean)}">${esc(clean)}</button>`;
  }
  function trackMenuButtonMarkup(track, listId) {
    const key = trackKey(track);
    return `<button type="button" class="music-row-menu" data-track-menu="${esc(key)}" data-list="${esc(listId)}" aria-label="More options for ${esc(track.title)}" title="More options" aria-haspopup="menu" aria-expanded="false">${icon("ellipsis")}</button>`;
  }
  function trackRowMarkup(track, listId, rank = 0) {
    const key = trackKey(track);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} in a new tab`;
    return `<div class="music-row${rank ? " has-rank" : ""}${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      ${rank ? `<span class="music-row-rank${rank <= 3 ? " is-top" : ""}">${rank}</span>` : ""}
      <button type="button" class="music-art music-row-art" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}" title="${esc(actionLabel)}">
        ${artMarkup(track)}
        <span class="music-song-hover" aria-hidden="true">${icon(playable ? "filled:player-play" : "external-link")}</span>
      </button>
      <div class="music-row-main">
        <button type="button" class="music-row-title" ${actionAttribute} data-list="${esc(listId)}" title="${esc(track.title)}">${esc(track.title)}</button>
        <span class="music-row-artist">${artistLinkMarkup(track.artist)}</span>
      </div>
      <span class="music-row-duration">${formatTime(track.duration)}</span>
      ${trackMenuButtonMarkup(track, listId)}
    </div>`;
  }
  function songRowMarkup(track, listId, { artistLink = true, subtitle = "" } = {}) {
    const key = trackKey(track);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} in a new tab`;
    const subMarkup = subtitle ? esc(subtitle) : artistLink ? artistLinkMarkup(track.artist) : esc(track.artist);
    return `<div class="music-song-row${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-art music-song-art" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}" title="${esc(actionLabel)}">
        ${artMarkup(track)}
        <span class="music-song-hover" aria-hidden="true">${icon(playable ? "filled:player-play" : "external-link")}</span>
      </button>
      <div class="music-song-main">
        <button type="button" class="music-song-title" ${actionAttribute} data-list="${esc(listId)}" title="${esc(track.title)}">${esc(track.title)}</button>
        <div class="music-song-sub">${subMarkup}</div>
      </div>
      <span class="music-song-duration">${formatTime(track.duration)}</span>
      ${trackMenuButtonMarkup(track, listId)}
    </div>`;
  }
  function songGridMarkup(tracks, listId, { columns = 3, artistLink = true, subtitleFor = null } = {}) {
    const clean = registerList(listId, tracks);
    return `<div class="music-song-grid${columns === 2 ? " is-two" : ""}">${clean.map(track => songRowMarkup(track, listId, {
      artistLink, subtitle: subtitleFor ? subtitleFor(track) : ""
    })).join("")}</div>`;
  }
  function searchRowMarkup(track) {
    const key = trackKey(track);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} in a new tab`;
    const subtitle = [track.artist, track.album].filter(Boolean).join(" · ");
    const subMarkup = `${artistLinkMarkup(track.artist)}${track.album ? ` · ${esc(track.album)}` : ""}`;
    return `<div class="music-search-row${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-art music-search-art" ${actionAttribute} data-list="search-results" aria-label="${esc(actionLabel)}" title="${esc(actionLabel)}">${artMarkup(track)}<span class="music-song-hover" aria-hidden="true">${icon(playable ? "filled:player-play" : "external-link")}</span></button>
      <div class="music-search-row-main"><button type="button" class="music-song-title" ${actionAttribute} data-list="search-results" title="${esc(track.title)}">${esc(track.title)}</button><span class="music-song-sub" title="${esc(subtitle)}">${subMarkup}</span></div>
      <span class="music-search-duration">${formatTime(track.duration)}</span>
      <button type="button" class="music-search-play" ${actionAttribute} data-list="search-results" aria-label="${esc(actionLabel)}" title="${esc(actionLabel)}">${icon(playable ? "player-play" : "external-link")}</button>
    </div>`;
  }
  function searchListMarkup(tracks) {
    const clean = registerList("search-results", tracks);
    return `<div class="music-search-list">${clean.map(searchRowMarkup).join("")}</div>`;
  }
  function searchHeadMarkup(query, count = 0, loading = false) {
    const meta = loading ? "Searching…" : `${count} ${count === 1 ? "track" : "tracks"}`;
    return `<div class="music-search-head"><span class="music-search-head-icon">${icon("search")}</span><div class="music-search-head-text"><span>Search results</span><h2 title="${esc(query)}">“${esc(query)}”</h2></div><span class="music-pill">${esc(meta)}</span></div>`;
  }
  function searchSkeletonMarkup() {
    return `<div class="music-search-list music-search-skeleton" aria-hidden="true">${Array.from({ length: 5 }, (_, index) => `<div class="music-search-skeleton-row" style="--delay:${(index * 0.08).toFixed(2)}s"><span class="music-search-skeleton-art"></span><span class="music-search-skeleton-lines"><i></i><i></i></span></div>`).join("")}</div>`;
  }
  function rowsMarkup(clean, listId, { ranked = false, rankStart = 0 } = {}) {
    return `<div class="music-list">${clean.map((track, index) => trackRowMarkup(track, listId, ranked ? rankStart + index + 1 : 0)).join("")}</div>`;
  }
  function listMarkup(tracks, listId, { ranked = false, rankStart = 0 } = {}) {
    return rowsMarkup(registerList(listId, tracks), listId, { ranked, rankStart });
  }
  function playlistTileMarkup(playlist) {
    return `<article class="music-tile">
      <button type="button" class="music-tile-play" data-playlist="${esc(playlist.id)}" aria-label="Play playlist ${esc(playlist.title)}">
        <span class="music-art music-tile-art">${artMarkup(playlist, "playlist")}<span class="music-tile-play-icon" aria-hidden="true">${icon("filled:player-play")}</span></span>
        <span class="music-tile-copy"><strong title="${esc(playlist.title)}">${esc(playlist.title)}</strong><span>${playlist.count ? `${esc(String(playlist.count))} tracks` : "Playlist"}</span></span>
      </button>
    </article>`;
  }
  function playlistGridMarkup(playlists) {
    return `<div class="music-tiles">${playlists.map(playlistTileMarkup).join("")}</div>`;
  }
  function artistCardMarkup(artist) {
    const name = artist && artist.name ? String(artist.name).replace(/\s+/g, " ").trim() : "";
    if (!name) return "";
    return `<button type="button" class="music-artist-card" data-artist="${esc(name)}" title="${esc(name)}">
      <span class="music-artist-avatar music-art">${artMarkup(artist)}</span>
      <span class="music-artist-name">${esc(name)}</span>
    </button>`;
  }
  function artistStripMarkup(artists) {
    const clean = (artists || []).filter(item => item && item.name);
    if (!clean.length) return "";
    return `<div class="music-artist-strip">${clean.map(artistCardMarkup).join("")}</div>`;
  }
  function sectionHead(title, note = "", action = "") {
    return `<div class="music-section-head"><h2>${esc(title)}</h2>${action || (note ? `<span>${esc(note)}</span>` : "")}</div>`;
  }
  function panelMarkup(body) {
    return `<div class="music-panel">${body}</div>`;
  }
  function stateMarkup(iconName, title, text, action = "", actionLabel = "") {
    const buttonIcon = action === "retry-charts" ? icon("refresh") : action === "focus-search" ? icon("search") : "";
    return `<div class="music-state${action === "loading" ? " is-loading" : ""}">
      <span class="music-state-icon">${action === "loading" ? `<span class="music-spinner" aria-hidden="true"></span>` : icon(iconName)}</span>
      <strong>${esc(title)}</strong><p>${esc(text)}</p>
      ${action && action !== "loading" ? `<button type="button" class="music-btn" data-music-action="${esc(action)}">${buttonIcon}<span>${esc(actionLabel || "Try again")}</span></button>` : ""}
    </div>`;
  }

  function syncArtistStripNav() {
    const strip = viewRoots.home.querySelector(".music-artist-strip");
    if (!strip) return;
    const prev = viewRoots.home.querySelector('[data-music-action="artist-strip-prev"]');
    const next = viewRoots.home.querySelector('[data-music-action="artist-strip-next"]');
    const max = Math.max(0, strip.scrollWidth - strip.clientWidth - 1);
    if (prev) prev.disabled = strip.scrollLeft <= 1;
    if (next) next.disabled = strip.scrollLeft >= max;
  }

  function renderHome() {
    const root = viewRoots.home;
    if (!state.charts) {
      root.innerHTML = state.chartsError
        ? stateMarkup("music", "Music could not load", state.chartsError, "retry-charts", "Try again")
        : stateMarkup("music", "Loading music…", "Getting the latest top tracks.", "loading");
      paintIcons();
      return;
    }
    const topTracks = registerList("home-top", combinedChartTracks(state.charts, 30));
    const topGrid = topTracks.slice(0, 9);
    let html = "";
    if (topGrid.length) {
      const playAction = `<button type="button" class="music-section-play" data-play="${esc(trackKey(topTracks[0]))}" data-list="home-top" aria-label="Play Top Songs" title="Play Top Songs">${icon("filled:player-play")}<span>Play</span></button>`;
      html += sectionHead("Top Songs", "", playAction) + `<div class="music-song-grid">${topGrid.map(track => songRowMarkup(track, "home-top")).join("")}</div>`;
    }

    let artists = Array.isArray(state.charts.artists) ? state.charts.artists.filter(item => item && item.name) : [];
    if (!artists.length) {
      const seenArtists = new Set();
      const derived = [];
      for (const track of topTracks) {
        const nameKey = normalizeArtistName(track.artist);
        if (!nameKey || seenArtists.has(nameKey) || /^unknown artist$/i.test(track.artist)) continue;
        seenArtists.add(nameKey);
        derived.push({ name: track.artist, cover: track.cover, coverFallbacks: track.coverFallbacks });
        if (derived.length >= 12) break;
      }
      artists = derived;
    }
    if (artists.length) {
      const stripNav = `<div class="music-strip-nav"><button type="button" data-music-action="artist-strip-prev" aria-label="Scroll artists left" title="Scroll left">${icon("chevron-left")}</button><button type="button" data-music-action="artist-strip-next" aria-label="Scroll artists right" title="Scroll right">${icon("chevron-right")}</button></div>`;
      html += sectionHead("Trending Artists", "", stripNav) + artistStripMarkup(artists.slice(0, 14));
    }

    if (state.charts.playlists.length) html += sectionHead("Mixes for You", "Playlists") + playlistGridMarkup(state.charts.playlists);

    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
    syncArtistStripNav();
  }

  function renderSearch() {
    const root = viewRoots.search;
    const query = state.searchQuery;
    if (!query) {
      root.innerHTML = `<div class="music-state music-search-empty"><span class="music-state-icon">${icon("search")}</span><strong>Search Polestar Music</strong><p>Type a song, artist or album in the search bar above.</p></div>`;
      paintIcons();
      return;
    }
    if (state.searchLoading) {
      root.innerHTML = searchHeadMarkup(query, 0, true) + searchSkeletonMarkup();
      paintIcons();
      return;
    }
    if (state.searchError) {
      root.innerHTML = `<div class="music-state music-search-empty"><span class="music-state-icon">${icon("music")}</span><strong>Search failed</strong><p>${esc(state.searchError)}</p><button type="button" class="music-btn" data-music-action="retry-search">${icon("refresh")}<span>Try again</span></button></div>`;
      paintIcons();
      return;
    }
    if (!state.searchResults.length) {
      root.innerHTML = `<div class="music-state music-search-empty"><span class="music-state-icon">${icon("search")}</span><strong>No results for “${esc(query)}”</strong><p>Try a different spelling or search for an artist instead.</p></div>`;
      paintIcons();
      return;
    }
    root.innerHTML = searchHeadMarkup(query, state.searchResults.length) + searchListMarkup(state.searchResults);
    hydrateImages(root);
    refreshTrackStates();
    syncSearchPlayButtons();
    paintIcons();
  }

  function combinedChartTracks(charts, limit = 30) {
    const lists = [charts.deezer, charts.netease].filter(Array.isArray);
    const maxLength = Math.max(0, ...lists.map(list => list.length));
    const mixed = [];
    const seen = new Set();
    for (let index = 0; index < maxLength && mixed.length < limit; index += 1) {
      for (const list of lists) {
        if (index >= list.length) continue;
        const item = list[index];
        const key = trackDedupeKey(item);
        if (seen.has(key)) continue;
        seen.add(key);
        mixed.push(item);
        if (mixed.length >= limit) break;
      }
    }
    return uniqueTracks(mixed).slice(0, limit);
  }

  function renderLibrary() {
    const root = viewRoots.library;
    let html = "";
    if (state.favorites.length) {
      html += sectionHead("Favorite Artists", `${state.favorites.length} ${state.favorites.length === 1 ? "artist" : "artists"}`) + artistStripMarkup(state.favorites);
    }
    if (!state.recent.length) {
      html += stateMarkup("clock", "Your library is empty", "Play a track and it will show up here.", "focus-search", "Find music");
    } else {
      const clearAction = `<button type="button" class="music-section-link" data-music-action="clear-recent">Clear</button>`;
      html += sectionHead("Recently Played", "", clearAction) + songGridMarkup(state.recent.slice(0, 12), "library-recent", { columns: 2 });
    }
    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
  }

  function favoriteArtistKey(name) {
    return normalizeArtistName(name);
  }
  function isFavoriteArtist(name) {
    const key = favoriteArtistKey(name);
    return Boolean(key) && state.favorites.some(item => favoriteArtistKey(item.name) === key);
  }
  function toggleArtistFavorite(artist) {
    if (!artist || !artist.name) return;
    const key = favoriteArtistKey(artist.name);
    const index = state.favorites.findIndex(item => favoriteArtistKey(item.name) === key);
    if (index >= 0) {
      state.favorites.splice(index, 1);
      showNotice(`Removed ${artist.name} from favorites.`, 2400);
    } else {
      state.favorites.unshift({
        name: artist.name,
        cover: typeof artist.cover === "string" && artist.cover.startsWith("/api/music/image?") ? artist.cover : "",
        coverFallbacks: Array.isArray(artist.coverFallbacks) ? artist.coverFallbacks.filter(url => typeof url === "string" && url.startsWith("/api/music/image?")).slice(0, 5) : []
      });
      state.favorites = state.favorites.slice(0, 60);
      showNotice(`Added ${artist.name} to favorites.`, 2400);
    }
    writeStored(ARTISTS_KEY, state.favorites);
  }

  function renderArtist() {
    const root = viewRoots.artist;
    const name = state.artistName || "Artist";
    const artist = state.artist;
    const backButton = `<button type="button" class="music-artist-hero-button" data-music-action="artist-back" aria-label="Back" title="Back">${icon("arrow-left")}</button>`;
    if (state.artistLoading) {
      root.innerHTML = `<div class="music-artist-view">
        <div class="music-artist-hero is-loading">
          <div class="music-artist-hero-top">${backButton}</div>
          <div class="music-artist-hero-body"><span class="music-artist-hero-eyebrow">Artist</span><span class="music-artist-hero-skeleton" aria-hidden="true"></span><span class="music-artist-hero-skeleton is-small" aria-hidden="true"></span></div>
        </div>
        <div class="music-artist-body">${stateMarkup("music", "Loading artist…", "Getting their top songs.", "loading")}</div>
      </div>`;
      paintIcons();
      return;
    }
    if (state.artistError || !artist) {
      root.innerHTML = `<div class="music-artist-view">
        <div class="music-artist-hero is-empty">
          <div class="music-artist-hero-top">${backButton}</div>
          <div class="music-artist-hero-body"><span class="music-artist-hero-eyebrow">Artist</span><h1>${esc(name)}</h1></div>
        </div>
        <div class="music-artist-body">${stateMarkup("music", "Artist could not load", state.artistError || "Try again in a moment.", "retry-artist", "Try again")}</div>
      </div>`;
      paintIcons();
      return;
    }
    const tracks = state.artistTracks || [];
    const favorite = isFavoriteArtist(artist.name);
    const artistLink = typeof artist.link === "string" && /^https:\/\/(?:www\.)?deezer\.com\//i.test(artist.link) ? artist.link : "";
    const infoPanel = state.artistInfo ? `<div class="music-artist-info">
      <div class="music-artist-info-row"><span>Top songs</span><strong>${tracks.length}</strong></div>
      <div class="music-artist-info-row"><span>Albums</span><strong>${artist.albums ? formatCount(artist.albums) : "—"}</strong></div>
      <div class="music-artist-info-row"><span>Fans</span><strong>${artist.fans ? formatCount(artist.fans) : "—"}</strong></div>
      <p>Artist details and top songs come from Deezer.</p>
      ${artistLink ? `<button type="button" class="music-btn" data-open-url="${esc(artistLink)}">${icon("external-link")}<span>Open on Deezer</span></button>` : ""}
    </div>` : "";
    root.innerHTML = `<div class="music-artist-view">
      <div class="music-artist-hero">
        <div class="music-artist-hero-art" aria-hidden="true">${artMarkup(artist)}</div>
        <div class="music-artist-hero-top">${backButton}<span class="music-artist-hero-spacer"></span>${artistLink ? `<button type="button" class="music-artist-hero-button" data-open-url="${esc(artistLink)}" aria-label="Open on Deezer" title="Open on Deezer">${icon("external-link")}</button>` : ""}</div>
        <div class="music-artist-hero-body">
          <span class="music-artist-hero-eyebrow">Artist</span>
          <h1>${esc(artist.name)}</h1>
          <div class="music-artist-actions">
            <button type="button" class="music-artist-play" data-music-action="play-artist" aria-label="Play top songs" title="Play"${tracks.length ? "" : " disabled"}>${icon("filled:player-play")}<span>Play</span></button>
            <button type="button" class="music-artist-shuffle" data-shuffle-list="artist-top" aria-label="Shuffle top songs" title="Shuffle"${tracks.length ? "" : " disabled"}>${icon("arrows-shuffle")}<span>Shuffle</span></button>
            <button type="button" class="music-artist-action${favorite ? " is-active" : ""}" data-music-action="toggle-artist-favorite" aria-pressed="${favorite}" aria-label="${favorite ? "Unfollow artist" : "Follow artist"}" title="${favorite ? "Following" : "Follow"}">${icon(favorite ? "filled:star" : "star")}</button>
            <button type="button" class="music-artist-action${state.artistInfo ? " is-active" : ""}" data-music-action="toggle-artist-info" aria-expanded="${state.artistInfo}" aria-label="Artist info" title="Artist info">${icon("info")}</button>
          </div>
        </div>
      </div>
      <div class="music-artist-body">
        ${infoPanel}
        <div class="music-section-head"><h2>Top Songs</h2>${tracks.length ? `<span>${tracks.length} ${tracks.length === 1 ? "song" : "songs"}</span>` : ""}</div>
        ${tracks.length
          ? panelMarkup(listMarkup(tracks.slice(0, 12), "artist-top", { ranked: true }))
          : stateMarkup("music", "No top songs", "This artist has no top songs right now.")}
      </div>
    </div>`;
    hydrateImages(root);
    paintIcons();
  }

  function renderNowView() {
    const root = viewRoots.now;
    const current = state.current;
    const closeButton = `<button type="button" class="music-now-close" data-music-action="close-now" aria-label="Close now playing" title="Close">${icon("chevron-down")}</button>`;
    if (!current) {
      root.innerHTML = `<div class="music-now-view">${closeButton}<div class="music-state">${icon("music")}<strong>Nothing playing yet</strong><p>Pick a song from Home, Library or Search. It will keep playing while you browse.</p><button type="button" class="music-btn" data-music-action="focus-search">${icon("search")}<span>Find music</span></button></div></div>`;
      paintIcons();
      return;
    }
    const albumName = current.album && current.album.trim().toLowerCase() !== current.title.trim().toLowerCase() ? current.album : "";
    const rangeValue = state.duration > 0 ? String(Math.round((state.currentTime / state.duration) * 1000)) : "0";
    const volumePercent = Math.round((audio.muted ? 0 : audio.volume) * 100);
    const volumeIcon = audio.muted || audio.volume === 0 ? "volume-off" : "volume";
    root.innerHTML = `<div class="music-now-view">
      <div class="music-now-ambient" aria-hidden="true">${artMarkup(current)}</div>
      ${closeButton}
      <div class="music-now-stage">
        <div class="music-now-left">
          <span class="music-art music-now-art">${artMarkup(current)}</span>
          <div class="music-now-copy">
            <h2>${esc(current.title)}</h2>
            <p><span class="music-now-artist">${esc(current.artist)}</span>${albumName ? ` <span class="music-now-album">— ${esc(albumName)}</span>` : ""}</p>
          </div>
          <div class="music-now-progress">
            <input class="music-range music-now-range" type="range" min="0" max="1000" step="1" value="${rangeValue}" aria-label="Playback position"${state.duration > 0 ? "" : " disabled"} />
            <div class="music-now-times"><span class="music-now-time-current">${formatTime(state.currentTime)}</span><span class="music-now-time-duration">${formatTime(state.duration)}</span></div>
          </div>
          <div class="music-now-buttons">
            <button type="button" class="music-control music-shuffle music-now-shuffle" data-music-action="shuffle" aria-label="Shuffle" aria-pressed="${state.shuffle}" title="Shuffle">${icon("arrows-shuffle")}</button>
            <button type="button" class="music-control music-prev music-now-prev" data-music-action="prev" aria-label="Previous track" title="Previous">${icon("player-track-prev")}</button>
            <button type="button" class="music-control music-now-play" data-music-action="play" aria-label="${state.playing ? "Pause" : "Play"}" title="${state.playing ? "Pause" : "Play"}">${icon(state.playing ? "player-pause" : "player-play")}</button>
            <button type="button" class="music-control music-next music-now-next" data-music-action="next" aria-label="Next track" title="Next">${icon("player-track-next")}</button>
            <button type="button" class="music-control music-repeat music-now-repeat" data-music-action="repeat" aria-label="Repeat off" title="Repeat off" aria-pressed="${state.repeat !== "off"}">${icon(state.repeat === "one" ? "repeat-once" : "repeat")}</button>
          </div>
          <div class="music-now-volume">
            <button type="button" class="music-control music-now-mute" data-music-action="mute" aria-label="${audio.muted ? "Unmute" : "Mute"}" title="${audio.muted ? "Unmute" : "Mute"}">${icon(volumeIcon)}</button>
            <input class="music-range music-now-volume-range" type="range" min="0" max="100" step="1" value="${volumePercent}" aria-label="Volume" />
          </div>
        </div>
        <div class="music-now-right">
          <div class="music-chips" role="tablist" aria-label="Track details">
            <button type="button" role="tab" class="music-chip${state.nowTab === "lyrics" ? " is-active" : ""}" data-now-tab="lyrics" aria-selected="${state.nowTab === "lyrics"}">Lyrics</button>
            <button type="button" role="tab" class="music-chip${state.nowTab === "queue" ? " is-active" : ""}" data-now-tab="queue" aria-selected="${state.nowTab === "queue"}" aria-label="Queue">Up Next</button>
          </div>
          <div class="music-now-pane" data-now-pane="lyrics"${state.nowTab === "lyrics" ? "" : " hidden"}></div>
          <div class="music-now-pane" data-now-pane="queue"${state.nowTab === "queue" ? "" : " hidden"}></div>
        </div>
      </div>
    </div>`;
    renderLyricsPane();
    renderQueuePane();
    hydrateImages(root);
    syncNowControls();
    const nowRange = root.querySelector(".music-now-range");
    if (nowRange) {
      nowRange.addEventListener("input", () => seekFromRange(nowRange));
      bindRangeInteractions(nowRange);
    }
    const nowVolume = root.querySelector(".music-now-volume-range");
    if (nowVolume) {
      setRangeFill(nowVolume, volumePercent);
      nowVolume.addEventListener("input", () => applyVolume(Number(nowVolume.value) / 100));
    }
    updateProgress();
    paintIcons();
  }

  function syncViewChrome() {
    const activePanel = state.view === "search" ? "search" : state.view;
    for (const name of Object.keys(viewRoots)) viewRoots[name].hidden = name !== activePanel;
    for (const button of navButtons) {
      const active = state.view !== "search" && state.view !== "artist" && button.dataset.musicView === state.view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    }
    if (nowButton) {
      nowButton.classList.toggle("is-active", state.view === "now");
      nowButton.setAttribute("aria-pressed", String(state.view === "now"));
    }
    if (queueButton) {
      const active = state.view === "now" && state.nowTab === "queue";
      queueButton.classList.toggle("is-active", active);
      queueButton.setAttribute("aria-pressed", String(active));
    }
    if (lyricsButton) {
      const active = state.view === "now" && state.nowTab === "lyrics";
      lyricsButton.classList.toggle("is-active", active);
      lyricsButton.setAttribute("aria-pressed", String(active));
    }
  }
  function renderCurrentView() {
    syncViewChrome();
    if (state.view === "home") renderHome();
    else if (state.view === "search") renderSearch();
    else if (state.view === "library") renderLibrary();
    else if (state.view === "artist") renderArtist();
    else renderNowView();
  }
  function emptySearchState() {
    clearTimeout(searchTimer);
    searchSeq += 1;
    state.searchQuery = "";
    state.searchResults = [];
    state.searchSources = {};
    state.searchLoading = false;
    state.searchError = "";
    searchInput.value = "";
    updateSearchClear();
  }
  function resetSearchInput() {
    if (searchInput.value || state.searchQuery) emptySearchState();
    else updateSearchClear();
  }
  function setView(view, { focus = false } = {}) {
    if (!VIEWS.includes(view) || view === "artist") return;
    closeTrackMenu();
    const leavingNow = state.view === "now" && view !== "now";
    if (view === "now" && state.view !== "now") {
      state.returnView = state.view;
      state.returnScroll = scrollRoot.scrollTop;
    }
    if (view !== "search" && view !== "now" && (state.view === "search" || searchInput.value.trim())) resetSearchInput();
    state.view = view;
    if (view !== "search" && view !== "now") state.previousView = view;
    page.classList.toggle("is-now-open", view === "now");
    page.classList.toggle("is-artist-open", view === "artist");
    syncViewChrome();
    if (view === "now") { cancelScrollAnim(); scrollRoot.scrollTop = 0; }
    renderCurrentView();
    if (leavingNow) { cancelScrollAnim(); scrollRoot.scrollTop = Math.max(0, Number(state.returnScroll) || 0); }
    else if (view !== "now" && scrollRoot.scrollTop > 0) animateScrollTo(0, 220);
    if (view === "home" && !state.charts && !state.chartsLoading) void loadCharts();
    if (view === "search" && focus) {
      searchInput.focus();
      try { searchInput.select(); } catch {}
    }
  }
  function closeNowPlaying() {
    const target = ["home", "library", "search"].includes(state.returnView) ? state.returnView : "home";
    setView(target);
  }
  function closeArtist() {
    const target = RETURN_VIEWS.includes(state.artistReturnView) ? state.artistReturnView : "home";
    setView(target);
    cancelScrollAnim();
    scrollRoot.scrollTop = Math.max(0, Number(state.artistReturnScroll) || 0);
  }
  async function openArtist(rawName, { force = false } = {}) {
    const name = String(rawName == null ? "" : rawName).replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name || /^unknown artist$/i.test(name)) return;
    closeTrackMenu();
    if (state.view !== "artist") {
      state.artistReturnView = RETURN_VIEWS.includes(state.view) ? state.view : "home";
      state.artistReturnScroll = scrollRoot.scrollTop;
    }
    const sameArtist = Boolean(state.artist && normalizeArtistName(state.artist.name) === normalizeArtistName(name) && !force);
    state.artistName = name;
    state.artistInfo = false;
    if (!sameArtist) {
      state.artist = null;
      state.artistTracks = [];
      state.artistError = "";
      state.artistLoading = true;
    }
    state.view = "artist";
    page.classList.remove("is-now-open");
    page.classList.add("is-artist-open");
    syncViewChrome();
    cancelScrollAnim();
    if (!sameArtist) scrollRoot.scrollTop = 0;
    renderArtist();
    if (sameArtist && state.artist) return;
    const request = ++artistRequest;
    try {
      const response = await fetch(`/api/music/artist?name=${encodeURIComponent(name)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (request !== artistRequest || state.view !== "artist" || state.artistName !== name) return;
      if (!response.ok || !data || !data.artist) throw new Error(data && data.error ? data.error : "This artist could not be loaded.");
      state.artist = data.artist;
      state.artistTracks = registerTracks(data.tracks || []);
      state.artistError = "";
      state.artistLoading = false;
      renderArtist();
    } catch (error) {
      if (request !== artistRequest || state.view !== "artist" || state.artistName !== name) return;
      state.artistLoading = false;
      state.artistError = error && error.message ? error.message : "This artist could not be loaded.";
      renderArtist();
    }
  }

  async function loadCharts(force = false) {
    if (state.chartsLoading) return;
    if (state.charts && !force) return;
    state.chartsLoading = true;
    state.chartsError = "";
    if (state.view === "home") renderHome();
    try {
      const response = await fetch("/api/music/charts", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data && data.error ? data.error : "Music charts are unavailable right now.");
      state.charts = {
        deezer: uniqueTracks(data.deezer || []),
        audius: uniqueTracks(data.audius || []),
        netease: uniqueTracks(data.netease || []),
        playlists: Array.isArray(data.playlists) ? data.playlists.filter(item => item && item.id && item.title).map(item => {
          const cover = typeof item.cover === "string" && item.cover.startsWith("/api/music/image?") ? item.cover : "";
          const coverFallbacks = Array.isArray(item.coverFallbacks)
            ? item.coverFallbacks.filter(url => typeof url === "string" && url.startsWith("/api/music/image?") && url !== cover).slice(0, 6)
            : [];
          return { id: String(item.id), title: String(item.title), cover, coverFallbacks, count: Number(item.count) || 0 };
        }) : []
      };
      const lists = [state.charts.deezer, state.charts.netease];
      const maxLength = Math.max(0, ...lists.map(list => list.length));
      const mixed = [];
      const seen = new Set();
      for (let index = 0; index < maxLength && mixed.length < 12; index += 1) {
        for (const list of lists) {
          if (index >= list.length) continue;
          const item = list[index];
          const key = trackDedupeKey(item);
          if (seen.has(key)) continue;
          seen.add(key);
          mixed.push(item);
          if (mixed.length >= 12) break;
        }
      }
      state.trending = uniqueTracks(mixed).slice(0, 12);
    } catch (error) {
      state.charts = null;
      state.trending = [];
      state.chartsError = error && error.message ? error.message : "Music charts are unavailable right now.";
    } finally {
      state.chartsLoading = false;
      if (state.view === "home") renderHome();
    }
  }

  function updateSearchClear() {
    searchClear.hidden = !searchInput.value.trim();
  }
  function clearSearch() {
    emptySearchState();
    if (state.view === "search") {
      const target = VIEWS.includes(state.previousView) ? state.previousView : "home";
      state.view = target;
      syncViewChrome();
      renderCurrentView();
    }
  }
  async function runSearch(query) {
    clearTimeout(searchTimer);
    const text = String(query == null ? state.searchQuery : query).trim().slice(0, 120);
    state.searchQuery = text;
    if (searchInput.value !== text) searchInput.value = text;
    updateSearchClear();
    const seq = ++searchSeq;
    if (state.view !== "search") {
      state.previousView = state.view;
      state.view = "search";
      syncViewChrome();
    }
    if (!text) {
      state.searchResults = [];
      state.searchSources = {};
      state.searchLoading = false;
      state.searchError = "";
      renderSearch();
      return;
    }
    state.searchLoading = true;
    state.searchError = "";
    renderSearch();
    try {
      const response = await fetch(`/api/music/search?q=${encodeURIComponent(text)}&limit=12`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (seq !== searchSeq) return;
      if (!response.ok || !data) throw new Error(data && data.error ? data.error : "Music search is unavailable right now.");
      const seenSearch = new Set();
      state.searchResults = uniqueTracks(data.results || []).filter(track => {
        const key = trackDedupeKey(track);
        if (!key || seenSearch.has(key)) return false;
        seenSearch.add(key);
        return true;
      }).slice(0, 30);
      state.searchSources = data.sources || {};
    } catch (error) {
      if (seq !== searchSeq) return;
      state.searchResults = [];
      state.searchSources = {};
      state.searchError = error && error.message ? error.message : "Music search is unavailable right now.";
    } finally {
      if (seq === searchSeq) {
        state.searchLoading = false;
        if (state.view === "search") renderSearch();
      }
    }
  }

  function bindRangeInteractions(input) {
    if (!input || input.dataset.rangeBound) return;
    input.dataset.rangeBound = "1";
    const finish = () => {
      if (scrubbingInput !== input) return;
      scrubbingInput = null;
      updateProgress();
    };
    input.addEventListener("pointerdown", () => { scrubbingInput = input; });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    input.addEventListener("change", finish);
    input.addEventListener("blur", finish);
  }
  function addRecent(track) {
    const clean = sanitizeTrack(track);
    if (!clean) return;
    state.recent = [clean, ...state.recent.filter(item => trackKey(item) !== trackKey(clean))].slice(0, 30);
    writeStored(RECENT_KEY, state.recent);
  }

  function refreshTrackStates() {
    const key = state.current ? trackKey(state.current) : "";
    for (const node of page.querySelectorAll("[data-track-key]")) node.classList.toggle("is-current", node.dataset.trackKey === key);
  }
  function syncSearchPlayButtons() {
    const currentKey = state.current ? trackKey(state.current) : "";
    for (const button of page.querySelectorAll(".music-search-play")) {
      const row = button.closest(".music-search-row");
      const on = Boolean(currentKey && row && row.dataset.trackKey === currentKey);
      const playable = button.hasAttribute("data-play");
      const playing = on && state.playing;
      button.innerHTML = icon(playable ? (playing ? "player-pause" : "player-play") : "external-link");
      const title = row ? row.querySelector(".music-song-title")?.textContent || "track" : "track";
      const artist = row?.querySelector(".music-artist-link")?.textContent || "";
      const label = playable ? `${playing ? "Pause" : "Play"} ${title}${artist ? ` by ${artist}` : ""}` : "Open on TIDAL";
      button.title = label;
      button.setAttribute("aria-label", label);
    }
  }
  function syncNowControls() {
    const root = viewRoots.now;
    const hasTrack = Boolean(state.current);
    const canStep = hasTrack && state.queue.length > 0;
    const nowPlay = root.querySelector(".music-now-play");
    if (nowPlay) {
      nowPlay.disabled = !hasTrack;
      nowPlay.innerHTML = icon(state.playing ? "player-pause" : "player-play");
      const label = state.playing ? "Pause" : "Play";
      nowPlay.title = label;
      nowPlay.setAttribute("aria-label", label);
    }
    const nowPrev = root.querySelector(".music-now-prev");
    if (nowPrev) nowPrev.disabled = !canStep;
    const nowNext = root.querySelector(".music-now-next");
    if (nowNext) nowNext.disabled = !canStep || (state.queue.length <= 1 && state.repeat !== "all");
    const nowShuffle = root.querySelector(".music-now-shuffle");
    if (nowShuffle) {
      nowShuffle.disabled = state.queue.length <= 1;
      nowShuffle.classList.toggle("is-active", state.shuffle);
      nowShuffle.setAttribute("aria-pressed", String(state.shuffle));
    }
    const nowRepeat = root.querySelector(".music-now-repeat");
    if (nowRepeat) {
      nowRepeat.disabled = !hasTrack;
      nowRepeat.classList.toggle("is-active", state.repeat !== "off");
      nowRepeat.setAttribute("aria-pressed", String(state.repeat !== "off"));
      nowRepeat.innerHTML = icon(state.repeat === "one" ? "repeat-once" : "repeat");
      const repeatText = state.repeat === "off" ? "Repeat off" : state.repeat === "all" ? "Repeat all" : "Repeat one";
      nowRepeat.title = repeatText;
      nowRepeat.setAttribute("aria-label", repeatText);
    }
  }
  function renderPlayerState() {
    const hasTrack = Boolean(state.current);
    const canStep = hasTrack && state.queue.length > 0;
    player.hidden = !hasTrack;
    page.classList.toggle("has-track", hasTrack);
    player.classList.toggle("has-track", hasTrack);
    player.classList.toggle("is-playing", state.playing);
    playButton.disabled = !hasTrack;
    playButton.innerHTML = icon(state.playing ? "player-pause" : "player-play");
    playButton.title = state.playing ? "Pause" : "Play";
    playButton.setAttribute("aria-label", state.playing ? "Pause" : "Play");
    prevButton.disabled = !canStep;
    nextButton.disabled = !canStep || (state.queue.length <= 1 && state.repeat !== "all");
    shuffleButton.disabled = state.queue.length <= 1;
    repeatButton.disabled = !hasTrack;
    shuffleButton.classList.toggle("is-active", state.shuffle);
    shuffleButton.setAttribute("aria-pressed", String(state.shuffle));
    repeatButton.classList.toggle("is-active", state.repeat !== "off");
    repeatButton.setAttribute("aria-pressed", String(state.repeat !== "off"));
    repeatButton.innerHTML = icon(state.repeat === "one" ? "repeat-once" : "repeat");
    const repeatText = state.repeat === "off" ? "Repeat off" : state.repeat === "all" ? "Repeat all" : "Repeat one";
    repeatButton.title = repeatText;
    repeatButton.setAttribute("aria-label", repeatText);
    const volumeIcon = audio.muted || audio.volume === 0 ? "volume-off" : "volume";
    muteButton.innerHTML = icon(volumeIcon);
    const volumePercent = Math.round((audio.muted ? 0 : audio.volume) * 100);
    volumeRange.value = String(volumePercent);
    setRangeFill(volumeRange, volumePercent);
    muteButton.title = audio.muted ? "Unmute" : "Mute";
    muteButton.setAttribute("aria-label", muteButton.title);
    const nowMute = viewRoots.now.querySelector(".music-now-mute");
    if (nowMute) {
      nowMute.innerHTML = icon(volumeIcon);
      nowMute.title = muteButton.title;
      nowMute.setAttribute("aria-label", muteButton.title);
    }
    const nowVolume = viewRoots.now.querySelector(".music-now-volume-range");
    if (nowVolume) {
      nowVolume.value = String(volumePercent);
      setRangeFill(nowVolume, volumePercent);
    }
    viewRoots.now.querySelectorAll(".music-queue-eq").forEach(node => node.classList.toggle("is-playing", state.playing));
    syncSearchPlayButtons();
    syncNowControls();
    paintIcons();
  }
  function applyVolume(value) {
    const volume = Math.max(0, Math.min(1, Number(value) || 0));
    state.volume = volume;
    audio.volume = volume;
    if (volume > 0) audio.muted = false;
    writeStored(VOLUME_KEY, volume);
    renderPlayerState();
  }
  function updateProgress() {
    const current = state.current;
    const duration = current && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (current ? state.duration || 0 : 0);
    const rawTime = Number.isFinite(audio.currentTime) ? audio.currentTime : state.currentTime;
    const time = current ? Math.min(Math.max(0, Number(rawTime) || 0), duration || Infinity) : 0;
    if (!scrubbingInput) state.currentTime = Number.isFinite(time) ? time : 0;
    state.duration = duration;
    const rangeValue = duration > 0 ? String(Math.round((state.currentTime / duration) * 1000)) : "0";
    const percent = duration > 0 ? (state.currentTime / duration) * 100 : 0;
    const nowRange = viewRoots.now.querySelector(".music-now-range");
    const nowCurrent = viewRoots.now.querySelector(".music-now-time-current");
    const nowDuration = viewRoots.now.querySelector(".music-now-time-duration");
    timeDuration.textContent = formatTime(duration);
    if (nowDuration) nowDuration.textContent = formatTime(duration);
    if (!scrubbingInput) {
      timeCurrent.textContent = formatTime(state.currentTime);
      if (nowCurrent) nowCurrent.textContent = formatTime(state.currentTime);
    }
    if (scrubbingInput !== progressRange) {
      progressRange.disabled = !current || !duration;
      progressRange.value = rangeValue;
      setRangeFill(progressRange, percent);
    }
    if (nowRange) {
      nowRange.disabled = !current || !duration;
      if (nowRange !== scrubbingInput) {
        nowRange.value = rangeValue;
        setRangeFill(nowRange, percent);
      }
    }
    updateLyricsActive(state.currentTime);
    scheduleLyricTick();
  }
  function seekFromRange(input) {
    if (!state.current || !state.duration) return;
    const ratio = Math.max(0, Math.min(1, Number(input.value) / 1000));
    const position = ratio * state.duration;
    seekAudioTo(position);
    state.currentTime = position;
    const value = String(Math.round(ratio * 1000));
    const percent = ratio * 100;
    progressRange.value = value;
    setRangeFill(progressRange, percent);
    const nowRange = viewRoots.now.querySelector(".music-now-range");
    if (nowRange) { nowRange.value = value; setRangeFill(nowRange, percent); }
    timeCurrent.textContent = formatTime(position);
    const nowCurrent = viewRoots.now.querySelector(".music-now-time-current");
    if (nowCurrent) nowCurrent.textContent = formatTime(position);
    updateLyricsActive(position, true);
  }
  function renderPlayerForTrack() {
    const current = state.current;
    playerArt.innerHTML = artMarkup(current);
    playerTitle.textContent = current ? current.title : "Nothing playing";
    playerArtist.textContent = current ? current.artist : "Pick a song to start";
    playerArtist.title = current ? current.artist : "";
    hydrateImages(playerArt);
    renderPlayerState();
    updateProgress();
  }

  function lyricsSkeletonMarkup() {
    const widths = [72, 54, 86, 63, 90, 48, 78, 68, 57];
    return `<div class="music-lyrics-skeleton" role="status" aria-label="Loading lyrics">${widths.map((width, index) => `<span class="music-lyrics-skeleton-line" style="--w:${width}%;--delay:${(index * 0.09).toFixed(2)}s"></span>`).join("")}</div>`;
  }
  function lyricWordsMarkup(line) {
    const text = line && typeof line === "object" ? line.text : String(line || "");
    const timed = line && Array.isArray(line.words) && line.words.length ? line.words : null;
    const words = timed ? timed.map(word => word.text) : String(text || "").split(/\s+/).filter(Boolean);
    if (!words.length) return "";
    const weights = words.map(word => Math.max(1, Array.from(word).length));
    const total = weights.reduce((sum, value) => sum + value, 0) || 1;
    let cursor = 0;
    return words.map((word, index) => {
      const start = cursor / total;
      cursor += weights[index];
      const end = cursor / total;
      return `<span class="music-lyric-word" data-word-start="${start.toFixed(4)}" data-word-end="${end.toFixed(4)}">${esc(word)}</span>`;
    }).join(" ");
  }
  function updateLyricWordProgress(time, active) {
    const line = state.lyrics.lines[active];
    if (!line) return;
    const next = state.lyrics.lines[active + 1];
    const lineEnd = next && next.time > line.time ? next.time : line.time + 5;
    const lineDuration = Math.max(1.4, Math.min(8, lineEnd - line.time));
    const button = viewRoots.now.querySelector(`.music-lyric-line[data-lrc-index="${active}"]`);
    if (!button) return;
    const spans = [...button.querySelectorAll(".music-lyric-word")];
    const timed = Array.isArray(line.words) && line.words.length === spans.length;
    spans.forEach((word, index) => {
      let start;
      let end;
      if (timed) {
        // Exact word timing from enhanced LRC (lrc.red): each word fills
        // from its own timestamp to the next word.
        start = line.words[index].time;
        end = index + 1 < line.words.length ? line.words[index + 1].time : Math.max(lineEnd, start + 0.5);
        if (end <= start) end = start + 0.45;
      } else {
        const wordStart = Number(word.dataset.wordStart) || 0;
        const wordEnd = Number(word.dataset.wordEnd) || 1;
        start = line.time + wordStart * lineDuration;
        end = line.time + wordEnd * lineDuration;
      }
      const fill = Math.max(0, Math.min(1, (time - start) / Math.max(0.05, end - start)));
      word.style.setProperty("--word-fill", `${(fill * 100).toFixed(1)}%`);
    });
  }
  function scrollLyricIntoView(button, smooth = true) {
    if (!button || state.view !== "now" || state.nowTab !== "lyrics") return;
    if (smooth && Date.now() < lyricScrollHoldUntil) return;
    const rootRect = scrollRoot.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const header = state.view === "now" ? viewRoots.now.querySelector(".music-now-close") : topBar;
    const headerHeight = state.view === "now" ? 78 : header ? Math.min(header.offsetHeight || 0, 140) : 0;
    const visibleCenter = rootRect.top + headerHeight + (rootRect.height - headerHeight) * 0.43;
    const lineCenter = rect.top + rect.height / 2;
    const target = scrollRoot.scrollTop + (lineCenter - visibleCenter);
    animateScrollTo(Math.max(0, target), smooth ? 340 : 0);
  }
  function updateLyricsActive(time, force = false) {
    if (state.nowTab !== "lyrics" || !state.lyrics.synced || !state.lyrics.lines.length) return;
    let active = -1;
    for (let index = 0; index < state.lyrics.lines.length; index += 1) {
      if (state.lyrics.lines[index].time <= time + 0.12) active = index; else break;
    }
    updateLyricWordProgress(time, active);
    if (!force && active === lyricsActiveIndex) return;
    const initial = lyricsActiveIndex === -2;
    lyricsActiveIndex = active;
    const buttons = viewRoots.now.querySelectorAll(".music-lyric-line");
    let activeButton = null;
    for (const button of buttons) {
      const index = Number(button.dataset.lrcIndex);
      const on = index === active;
      button.classList.toggle("is-active", on);
      button.classList.toggle("is-past", active >= 0 && index < active);
      if (on) { activeButton = button; button.setAttribute("aria-current", "true"); } else button.removeAttribute("aria-current");
    }
    if (activeButton && !initial) scrollLyricIntoView(activeButton, true);
  }
  function scheduleLyricTick() {
    if (lyricFrame || !state.playing || state.view !== "now" || state.nowTab !== "lyrics" || !state.lyrics.synced) return;
    const tick = () => {
      lyricFrame = 0;
      if (!state.playing || state.view !== "now" || state.nowTab !== "lyrics" || !state.lyrics.synced) return;
      updateLyricsActive(audio.currentTime);
      if (state.playing) lyricFrame = requestAnimationFrame(tick);
    };
    lyricFrame = requestAnimationFrame(tick);
  }
  function renderLyricsPane() {
    const pane = viewRoots.now.querySelector('[data-now-pane="lyrics"]');
    if (!pane) return;
    if (!state.current) {
      pane.innerHTML = `<div class="music-pane-empty">${icon("music")}<span>Play a song to see its lyrics.</span></div>`;
      paintIcons();
      return;
    }
    if (state.lyrics.loading) {
      pane.innerHTML = lyricsSkeletonMarkup();
      return;
    }
    if (state.lyrics.error) {
      pane.innerHTML = `<div class="music-pane-empty">${icon("music")}<span>${esc(state.lyrics.error)}</span></div>`;
      paintIcons();
      return;
    }
    const credit = state.lyrics.source === "lrc.red"
      ? `<a class="music-lyrics-credit" href="https://lrc.red" target="_blank" rel="noopener noreferrer">Lyrics from lrc.red</a>`
      : "";
    if (state.lyrics.synced && state.lyrics.lines.length) {
      pane.innerHTML = `<div class="music-lyrics-list">${state.lyrics.lines.map((line, index) => `<button type="button" class="music-lyric-line" data-lrc-time="${line.time}" data-lrc-index="${index}" aria-label="Jump to ${esc(line.text)}"><span class="music-lyric-text">${lyricWordsMarkup(line)}</span></button>`).join("")}</div>${credit}`;
    } else if (state.lyrics.plain) {
      pane.innerHTML = `<div class="music-lyrics-plain">${esc(state.lyrics.plain)}</div>${credit}`;
    } else if (state.lyrics.instrumental) {
      pane.innerHTML = `<div class="music-pane-empty">${icon("waveform")}<span>This track is instrumental. There are no lyrics to show.</span></div>`;
    } else {
      pane.innerHTML = `<div class="music-pane-empty">${icon("music")}<span>Lyrics are not available for this track.</span></div>`;
    }
    lyricsActiveIndex = -2;
    updateLyricsActive(audio.currentTime, true);
    scheduleLyricTick();
    paintIcons();
  }
  function removeQueueTrack(position) {
    const index = Number(position);
    if (!Number.isInteger(index) || index <= state.queueIndex || index >= state.queue.length) return;
    const [removed] = state.queue.splice(index, 1);
    renderPlayerState();
    if (state.view === "now") renderQueuePane();
    if (removed) showNotice(`Removed “${removed.title}” from the queue.`, 2200);
  }
  function moveQueueTrack(from, to) {
    const min = state.queueIndex + 1;
    const total = state.queue.length;
    const source = Number(from);
    let target = Number(to);
    if (!Number.isInteger(source) || !Number.isInteger(target)) return false;
    if (source < min || source >= total) return false;
    target = Math.max(min, Math.min(total - 1, target));
    if (source === target) return false;
    const [track] = state.queue.splice(source, 1);
    state.queue.splice(target, 0, track);
    return true;
  }
  function clearQueueDrag() {
    const drag = queueDrag;
    if (!drag) return;
    queueDrag = null;
    drag.list?.classList.remove("is-reordering");
    for (const row of drag.rows || []) {
      row.classList.remove("is-dragging");
      row.style.transform = "";
    }
    drag.handle?.classList.remove("is-active");
    if (drag.handle?.hasPointerCapture?.(drag.pointerId)) {
      try { drag.handle.releasePointerCapture(drag.pointerId); } catch {}
    }
  }
  function commitQueueDrag(drag) {
    if (!drag || !drag.moved) return;
    const from = drag.base + drag.localFrom;
    const to = drag.base + drag.targetLocal;
    if (from === to) return;
    if (moveQueueTrack(from, to)) {
      renderPlayerState();
      if (state.view === "now") renderQueuePane();
      const track = state.queue[to];
      if (track) showNotice(`Moved “${track.title}” in Up Next.`, 1800);
    }
  }
  function renderQueuePane() {
    const pane = viewRoots.now.querySelector('[data-now-pane="queue"]');
    if (!pane) return;
    if (queueDrag) clearQueueDrag();
    if (!state.current || !state.queue.length) {
      pane.innerHTML = `<div class="music-pane-empty">${icon("playlist")}<span>Your queue is empty.</span></div>`;
      paintIcons();
      return;
    }
    const index = Math.max(0, Math.min(state.queue.length - 1, state.queueIndex));
    const currentTrack = state.queue[index];
    const upcoming = state.queue.slice(index + 1);
    const currentRow = `<div class="music-queue-item is-current" data-queue-row="${index}" data-track-key="${esc(trackKey(currentTrack))}">
      <button type="button" class="music-queue-pick" data-queue-pick="${index}" aria-current="true" aria-label="Now playing: ${esc(currentTrack.title)}. Play or pause." title="${esc(currentTrack.title)}">
        <span class="music-art music-queue-art">${artMarkup(currentTrack)}</span>
        <span class="music-queue-main"><strong>${esc(currentTrack.title)}</strong><small>${esc(currentTrack.artist)}</small></span>
        <span class="music-queue-eq${state.playing ? " is-playing" : ""}" aria-hidden="true"><i></i><i></i><i></i></span>
      </button>
    </div>`;
    const rowMarkup = (track, position) => `<div class="music-queue-item" data-queue-row="${position}" data-track-key="${esc(trackKey(track))}">
      <button type="button" class="music-queue-pick" data-queue-pick="${position}" aria-label="Play ${esc(track.title)} by ${esc(track.artist)}" title="${esc(track.title)}">
        <span class="music-art music-queue-art">${artMarkup(track)}</span>
        <span class="music-queue-main"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></span>
        <span class="music-queue-duration">${esc(formatTime(track.duration))}</span>
      </button>
      <div class="music-queue-actions">
        <button type="button" class="music-queue-action music-queue-remove" data-queue-remove="${position}" aria-label="Remove ${esc(track.title)} from the queue" title="Remove from queue">${icon("circle-minus")}</button>
        <button type="button" class="music-queue-action music-queue-handle" data-queue-drag="${position}" aria-label="Reorder ${esc(track.title)}. Use the arrow keys to move it up or down." title="Drag to reorder, or use the arrow keys">${icon("grip-vertical")}</button>
      </div>
    </div>`;
    pane.innerHTML = `<div class="music-queue-view">
      <div class="music-queue-head"><h3>Up Next</h3>${upcoming.length ? `<button type="button" class="music-queue-clear" data-music-action="clear-queue">Clear</button>` : ""}</div>
      <div class="music-queue-section">Now Playing</div>
      ${currentRow}
      <div class="music-queue-section"><span>Playing Next</span>${upcoming.length > 1 ? `<span class="music-queue-hint">Drag to reorder</span>` : ""}</div>
      ${upcoming.length
        ? `<div class="music-queue-list">${upcoming.map((track, offset) => rowMarkup(track, index + 1 + offset)).join("")}</div>`
        : `<p class="music-queue-empty">No more songs in the queue.</p>`}
    </div>`;
    hydrateImages(pane);
    paintIcons();
  }

  async function loadLyrics(track, key) {
    const params = new URLSearchParams();
    params.set("track", track.title);
    params.set("artist", track.artist);
    if (track.album) params.set("album", track.album);
    if (track.duration > 0) params.set("duration", String(Math.round(track.duration)));
    params.set("source", track.source);
    params.set("id", track.id);
    try {
      const response = await fetch(`/api/music/lyrics?${params}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!state.current || trackKey(state.current) !== key) return;
      if (!response.ok || !data) {
        state.lyrics = { key, loading: false, error: (data && data.error) || "Lyrics are not available for this track.", synced: false, lines: [], plain: "", source: "", instrumental: false };
      } else {
        const synced = typeof data.syncedLyrics === "string" ? data.syncedLyrics : "";
        const plain = typeof data.plainLyrics === "string" ? data.plainLyrics : "";
        const lines = parseLrc(synced);
        state.lyrics = { key, loading: false, error: "", synced: lines.length > 0, lines, plain, source: data.source || "lrclib", instrumental: Boolean(data.instrumental) && !lines.length && !plain };
      }
    } catch {
      if (!state.current || trackKey(state.current) !== key) return;
      state.lyrics = { key, loading: false, error: "Lyrics are not available for this track.", synced: false, lines: [], plain: "", source: "", instrumental: false };
    }
    if (state.view === "now") renderLyricsPane();
  }

  function seekAudioTo(time) {
    const target = Math.max(0, Number(time) || 0);
    if (audio.readyState >= 1) {
      const max = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.max(0, audio.duration - 0.15) : target;
      try { audio.currentTime = Math.min(target, max); } catch {}
      pendingSeekTime = null;
    } else {
      pendingSeekTime = target;
    }
  }
  function applyPendingSeek() {
    if (pendingSeekTime == null || !state.current || audio.readyState < 1) return;
    const time = pendingSeekTime;
    pendingSeekTime = null;
    const max = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.max(0, audio.duration - 0.15) : time;
    try { audio.currentTime = Math.min(time, max); } catch {}
    updateProgress();
    updateLyricsActive(time, true);
  }
  function warmNextTrack() {
    const total = state.queue.length;
    if (total < 2 || !state.current || state.shuffle || state.repeat === "one") return;
    let index = state.queueIndex + 1;
    if (index >= total) {
      if (state.repeat !== "all") return;
      index = 0;
    }
    const next = state.queue[index];
    if (!next || !next.playable || !next.stream || trackKey(next) === trackKey(state.current)) return;
    fetch(next.stream, { method: "HEAD", headers: { Range: "bytes=0-0" }, cache: "no-store" }).catch(() => {});
  }
  function scheduleWarmNext() {
    clearTimeout(warmTimer);
    warmTimer = setTimeout(warmNextTrack, 700);
  }
  function freshStreamUrl(stream) {
    try {
      const url = new URL(stream, window.location.origin);
      url.searchParams.set("refresh", String(Date.now()));
      return `${url.pathname}${url.search}`;
    } catch { return stream; }
  }
  function setAudioSource(track, { refresh = false } = {}) {
    try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch {}
    audio.src = refresh ? freshStreamUrl(track.stream) : track.stream;
    audio.dataset.trackKey = trackKey(track);
    audio.load();
  }
  function retryCurrentTrack({ force = false } = {}) {
    const track = state.current;
    if (!track || !track.playable || !track.stream) return false;
    const key = trackKey(track);
    if (!force && playbackRetryKey === key) return false;
    playbackRetryKey = key;
    pendingSeekTime = null;
    state.loading = true;
    state.playing = false;
    state.currentTime = 0;
    setAudioSource(track, { refresh: true });
    updateProgress();
    renderPlayerState();
    refreshTrackStates();
    startAudio();
    return true;
  }
  function startAudio() {
    const track = state.current;
    if (!track) return;
    if (audio.ended) { try { audio.currentTime = 0; } catch {} }
    const key = trackKey(track);
    try {
      const result = audio.play();
      if (result && typeof result.then === "function") {
        result.then(() => {
          if (!state.current || trackKey(state.current) !== key) return;
          state.loading = false;
          state.playing = true;
          renderPlayerState();
          refreshTrackStates();
          scheduleWarmNext();
        }).catch(error => {
          if (error && error.name === "AbortError") return;
          if (!state.current || trackKey(state.current) !== key) return;
          state.loading = false;
          state.playing = false;
          renderPlayerState();
          refreshTrackStates();
          if (audio.error) return;
          showNotice(`Could not play “${track.title}”. Try another result.`);
        });
      }
    } catch {
      state.loading = false;
      state.playing = false;
      renderPlayerState();
      refreshTrackStates();
      showNotice(`Could not play “${track.title}”.`);
    }
  }

  function playTrack(track, list) {
    const next = sanitizeTrack(track);
    if (!next) return;
    if (!next.playable) { openTidalTrack(next); return; }
    const key = trackKey(next);
    if (state.current && trackKey(state.current) === key) {
      if (audio.error || !audio.getAttribute("src")) {
        retryCurrentTrack({ force: true });
        return;
      }
      if (audio.paused) startAudio(); else audio.pause();
      return;
    }
    playbackRetryKey = "";
    state.current = next;
    state.loading = true;
    state.currentTime = 0;
    pendingSeekTime = null;
    state.duration = next.duration || 0;
    state.lyrics = { key, loading: true, error: "", synced: false, lines: [], plain: "", source: "", instrumental: false };
    if (Array.isArray(list) && list.length) {
      const playableList = list.map(sanitizeTrack).filter(item => item && item.playable);
      state.queue = registerTracks(playableList.length ? playableList : [next]);
      const index = state.queue.findIndex(item => trackKey(item) === key);
      if (index >= 0) state.queueIndex = index;
      else { state.queue.unshift(next); state.queueIndex = 0; }
    } else {
      const index = state.queue.findIndex(item => trackKey(item) === key);
      if (index >= 0) state.queueIndex = index;
      else { state.queue = [next]; state.queueIndex = 0; }
    }
    trackMap.set(key, next);
    addRecent(next);
    setAudioSource(next);
    renderPlayerForTrack();
    refreshTrackStates();
    if (state.view === "now") { cancelScrollAnim(); scrollRoot.scrollTop = 0; renderNowView(); }
    else if (state.view === "library") renderLibrary();
    else if (state.view === "artist") renderArtist();
    loadLyrics(next, key);
    startAudio();
  }
  function playQueueIndex(index) {
    const track = state.queue[index];
    if (!track) return;
    state.queueIndex = index;
    playTrack(track, state.queue);
  }
  function stepTrack(direction) {
    const total = state.queue.length;
    if (!total) return;
    if (state.shuffle && total > 1) {
      let index = state.queueIndex;
      while (index === state.queueIndex) index = Math.floor(Math.random() * total);
      playQueueIndex(index);
      return;
    }
    let next = state.queueIndex + direction;
    if (next >= total) {
      if (state.repeat === "all") next = 0;
      else { if (direction > 0) { audio.pause(); state.playing = false; state.loading = false; renderPlayerState(); refreshTrackStates(); } return; }
    }
    if (next < 0) next = state.repeat === "all" ? total - 1 : 0;
    const target = state.queue[next];
    if (target && state.current && trackKey(target) === trackKey(state.current)) {
      try { audio.currentTime = 0; } catch {}
      if (audio.paused) startAudio();
      else { state.playing = true; renderPlayerState(); updateProgress(); }
      return;
    }
    if (target) playQueueIndex(next);
  }

  async function playPlaylist(id) {
    if (playlistBusy) return;
    playlistBusy = true;
    showNotice("Loading playlist…", 1800);
    try {
      const response = await fetch(`/api/music/playlist?source=deezer&id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data && data.error ? data.error : "This playlist could not be loaded.");
      const tracks = uniqueTracks(data.tracks || []);
      if (!tracks.length) throw new Error("This playlist has no playable tracks.");
      playTrack(tracks[0], tracks);
      showNotice(`Playing playlist with ${tracks.length} tracks.`, 2600);
    } catch (error) {
      showNotice(error && error.message ? error.message : "This playlist could not be loaded.");
    } finally {
      playlistBusy = false;
    }
  }

  function handleActualDuration() {
    const actual = Number(audio.duration);
    if (!Number.isFinite(actual) || actual <= 0) return;
    const expected = state.current ? Number(state.current.duration) || 0 : 0;
    if (state.current && expected > 75 && actual < Math.min(75, expected * 0.5)) {
      const key = trackKey(state.current);
      try { audio.pause(); } catch {}
      if (playbackRetryKey !== key && retryCurrentTrack({ force: true })) {
        showNotice("Finding the full track…", 1600);
        return;
      }
      try { audio.removeAttribute("src"); audio.load(); } catch {}
      audio.dataset.trackKey = key;
      state.loading = false;
      state.playing = false;
      renderPlayerState();
      refreshTrackStates();
      showNotice("This track has no full-length stream right now.");
      return;
    }
    state.duration = actual;
    updateProgress();
  }

  audio.addEventListener("play", () => {
    state.playing = true;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
    scheduleLyricTick();
    scheduleWarmNext();
  });
  audio.addEventListener("pause", () => {
    if (!audio.paused) return;
    state.playing = false;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
  });
  audio.addEventListener("playing", () => {
    playbackRetryKey = "";
    state.playing = true;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
    scheduleLyricTick();
    scheduleWarmNext();
  });
  audio.addEventListener("waiting", () => {
    if (state.current) state.loading = true;
  });
  audio.addEventListener("loadedmetadata", () => { handleActualDuration(); applyPendingSeek(); });
  audio.addEventListener("loadeddata", applyPendingSeek);
  audio.addEventListener("canplay", applyPendingSeek);
  audio.addEventListener("durationchange", handleActualDuration);
  audio.addEventListener("timeupdate", updateProgress);
  audio.addEventListener("ended", () => {
    if (state.repeat === "one") { audio.currentTime = 0; startAudio(); return; }
    if (state.shuffle) { stepTrack(1); return; }
    if (state.queueIndex < state.queue.length - 1) { stepTrack(1); return; }
    if (state.repeat === "all") { stepTrack(1); return; }
    state.playing = false;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
  });
  audio.addEventListener("error", () => {
    pendingSeekTime = null;
    if (!state.current || !audio.getAttribute("src")) return;
    const key = trackKey(state.current);
    if (audio.dataset.trackKey && audio.dataset.trackKey !== key) return;
    state.loading = false;
    state.playing = false;
    renderPlayerState();
    refreshTrackStates();
    if (playbackRetryKey !== key && retryCurrentTrack({ force: true })) {
      showNotice("Reconnecting audio…", 1500);
      return;
    }
    showNotice(`Could not play “${state.current.title}”. Try another result.`);
  });

  progressRange.addEventListener("input", () => seekFromRange(progressRange));
  volumeRange.addEventListener("input", () => applyVolume(Number(volumeRange.value) / 100));
  searchForm.addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(searchTimer);
    void runSearch(searchInput.value);
  });
  searchInput.addEventListener("input", () => {
    updateSearchClear();
    const value = searchInput.value.trim();
    if (!value) {
      clearTimeout(searchTimer);
      if (state.view === "search") clearSearch();
      return;
    }
    if (state.view !== "search") {
      if (value.length < 2) return;
      state.previousView = state.view;
      state.view = "search";
      syncViewChrome();
      animateScrollTo(0, 220);
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { void runSearch(searchInput.value); }, 350);
  });
  searchClear.addEventListener("click", () => {
    clearSearch();
    searchInput.focus();
  });

  page.addEventListener("click", event => {
    const creditLink = event.target.closest("a.music-lyrics-credit");
    if (creditLink) {
      event.preventDefault();
      const href = creditLink.getAttribute("href") || "";
      if (/^https:\/\/lrc\.red(?:\/|$)/i.test(href)) {
        if (typeof openExternal === "function") openExternal(href);
        else window.open(href, "_blank", "noopener,noreferrer");
      }
      return;
    }
    const viewButton = event.target.closest("[data-music-view]");
    if (viewButton) { setView(viewButton.dataset.musicView); return; }
    const nowTabButton = event.target.closest("[data-now-tab]");
    if (nowTabButton) {
      state.nowTab = nowTabButton.dataset.nowTab === "queue" ? "queue" : "lyrics";
      syncViewChrome();
      if (state.view === "now") renderNowView();
      return;
    }
    const lyricLine = event.target.closest("[data-lrc-time]");
    if (lyricLine) {
      const time = Number(lyricLine.dataset.lrcTime);
      if (Number.isFinite(time) && state.current) {
        seekAudioTo(time);
        state.currentTime = time;
        if (audio.paused) startAudio();
        updateProgress();
        updateLyricsActive(time, true);
      }
      return;
    }
    const queueRemove = event.target.closest("[data-queue-remove]");
    if (queueRemove) { removeQueueTrack(Number(queueRemove.dataset.queueRemove)); return; }
    const queuePick = event.target.closest("[data-queue-pick]");
    if (queuePick) { playQueueIndex(Number(queuePick.dataset.queuePick)); return; }
    const shuffleListHit = event.target.closest("[data-shuffle-list]");
    if (shuffleListHit) {
      const list = listMap.get(shuffleListHit.dataset.shuffleList) || [];
      const playable = list.filter(item => item && item.playable !== false);
      if (!playable.length) return;
      state.shuffle = true;
      renderPlayerState();
      const pick = playable[Math.floor(Math.random() * playable.length)];
      playTrack(pick, list);
      return;
    }
    const playlistButton = event.target.closest("[data-playlist]");
    if (playlistButton) { void playPlaylist(playlistButton.dataset.playlist); return; }
    const menuButton = event.target.closest("[data-track-menu]");
    if (menuButton) { openTrackMenu(menuButton); return; }
    const menuItem = event.target.closest("[data-menu-action]");
    if (menuItem) {
      const menuAction = menuItem.dataset.menuAction || "";
      const key = menuKey;
      const list = listMap.get(menuListId) || null;
      const track = (list && list.find(item => trackKey(item) === key)) || trackMap.get(key) || null;
      closeTrackMenu();
      if (!track) return;
      if (menuAction === "play") {
        if (!track.playable) { openTidalTrack(track); return; }
        playTrack(track, list);
      } else if (menuAction === "play-next") queueTrackNext(track);
      else if (menuAction === "artist") void openArtist(track.artist);
      else if (menuAction === "tidal") openTidalTrack(track);
      return;
    }
    const artistHit = event.target.closest("[data-artist]");
    if (artistHit) { void openArtist(artistHit.dataset.artist); return; }
    const openUrlHit = event.target.closest("[data-open-url]");
    if (openUrlHit) {
      const url = openUrlHit.dataset.openUrl || "";
      if (/^https:\/\/(?:www\.)?deezer\.com\//i.test(url)) {
        if (typeof openExternal === "function") openExternal(url);
        else window.open(url, "_blank", "noopener,noreferrer");
      }
      return;
    }
    const openTrackHit = event.target.closest("[data-open-track]");
    if (openTrackHit) {
      const key = openTrackHit.dataset.openTrack || "";
      const list = listMap.get(openTrackHit.dataset.list) || null;
      const track = (list && list.find(item => trackKey(item) === key)) || trackMap.get(key) || null;
      if (track) openTidalTrack(track);
      return;
    }
    const playButtonHit = event.target.closest("[data-play]");
    if (playButtonHit) {
      const key = playButtonHit.dataset.play || "";
      const list = listMap.get(playButtonHit.dataset.list) || null;
      const track = (list && list.find(item => trackKey(item) === key)) || trackMap.get(key) || (state.current && trackKey(state.current) === key ? state.current : null);
      if (track) playTrack(track, list);
      return;
    }
    const action = event.target.closest("[data-music-action]");
    if (!action) return;
    const name = action.dataset.musicAction;
    if (name === "play") {
      if (!state.current) return;
      if (audio.error || !audio.getAttribute("src")) { retryCurrentTrack({ force: true }); return; }
      if (audio.paused) startAudio(); else audio.pause();
    }
    else if (name === "prev") { if (state.current && audio.currentTime > 3 && !audio.paused) { audio.currentTime = 0; } else stepTrack(-1); }
    else if (name === "next") stepTrack(1);
    else if (name === "shuffle") { state.shuffle = !state.shuffle; renderPlayerState(); }
    else if (name === "repeat") { const order = ["off", "all", "one"]; state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length]; renderPlayerState(); }
    else if (name === "mute") { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) { audio.volume = 0.5; state.volume = 0.5; writeStored(VOLUME_KEY, state.volume); } renderPlayerState(); }
    else if (name === "open-now") {
      if (!state.current) { showNotice("Play a song to open now playing."); return; }
      setView("now");
    }
    else if (name === "show-lyrics") {
      if (!state.current) { showNotice("Play a song to see lyrics."); return; }
      state.nowTab = "lyrics";
      setView("now");
    }
    else if (name === "open-queue") {
      if (!state.current) { showNotice("Play a song to view the queue."); return; }
      state.nowTab = "queue";
      setView("now");
    }
    else if (name === "close-now") closeNowPlaying();
    else if (name === "clear-queue") {
      if (state.queueIndex >= 0 && state.queue.length > state.queueIndex + 1) {
        state.queue = state.queue.slice(0, state.queueIndex + 1);
        renderPlayerState();
        if (state.view === "now") renderQueuePane();
        showNotice("Queue cleared.", 2000);
      }
    }
    else if (name === "clear-recent") {
      if (state.recent.length) {
        state.recent = [];
        writeStored(RECENT_KEY, []);
        if (state.view === "library") renderLibrary();
        showNotice("Recently played cleared.", 2000);
      }
    }
    else if (name === "artist-back") closeArtist();
    else if (name === "toggle-artist-info") { state.artistInfo = !state.artistInfo; renderArtist(); }
    else if (name === "toggle-artist-favorite") { if (state.artist) { toggleArtistFavorite(state.artist); renderArtist(); } }
    else if (name === "play-artist") {
      const tracks = state.artistTracks || [];
      if (tracks.length) playTrack(tracks[0], tracks);
    }
    else if (name === "retry-artist") { void openArtist(state.artistName, { force: true }); }
    else if (name === "artist-strip-prev" || name === "artist-strip-next") {
      const strip = page.querySelector(".music-artist-strip");
      if (strip) strip.scrollBy({ left: (name === "artist-strip-prev" ? -1 : 1) * Math.max(220, strip.clientWidth * 0.7), behavior: "smooth" });
      requestAnimationFrame(syncArtistStripNav);
    }
    else if (name === "focus-search") { setView("home"); searchInput.focus(); }
    else if (name === "retry-charts") { state.chartsError = ""; state.charts = null; void loadCharts(true); }
    else if (name === "retry-search") { void runSearch(state.searchQuery); }
  });
  document.addEventListener("click", event => {
    if (trackMenu.hidden) return;
    const target = event.target;
    if (!(target instanceof Element)) { closeTrackMenu(); return; }
    if (target.closest(".music-menu") || target.closest("[data-track-menu]")) return;
    closeTrackMenu();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !trackMenu.hidden) closeTrackMenu();
  });
  page.addEventListener("scroll", event => {
    if (event.target instanceof Element && event.target.classList.contains("music-artist-strip")) syncArtistStripNav();
  }, true);
  page.addEventListener("pointerdown", event => {
    if (queueDrag || (event.pointerType === "mouse" && event.button !== 0)) return;
    const handle = event.target instanceof Element ? event.target.closest("[data-queue-drag]") : null;
    if (!handle) return;
    const rowEl = handle.closest(".music-queue-item");
    const list = handle.closest(".music-queue-list");
    if (!rowEl || !list) return;
    const rows = [...list.querySelectorAll(".music-queue-item")];
    const localFrom = rows.indexOf(rowEl);
    if (localFrom < 0 || rows.length < 2) return;
    const rects = rows.map(row => row.getBoundingClientRect());
    event.preventDefault();
    try { handle.focus({ preventScroll: true }); } catch {}
    try { handle.setPointerCapture(event.pointerId); } catch {}
    queueDrag = {
      pointerId: event.pointerId, handle, list, rows, rowEl, rects,
      localFrom, targetLocal: localFrom, base: state.queueIndex + 1,
      startY: event.clientY, startCenter: rects[localFrom].top + rects[localFrom].height / 2,
      moved: false
    };
    list.classList.add("is-reordering");
    rowEl.classList.add("is-dragging");
    handle.classList.add("is-active");
  });
  page.addEventListener("pointermove", event => {
    const drag = queueDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const delta = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(delta) < 3) return;
    drag.moved = true;
    event.preventDefault();
    const center = drag.startCenter + delta;
    let target = 0;
    for (let index = 0; index < drag.rects.length; index += 1) {
      if (index === drag.localFrom) continue;
      const rect = drag.rects[index];
      if (rect.top + rect.height / 2 < center) target += 1;
    }
    target = Math.max(0, Math.min(drag.rows.length - 1, target));
    drag.rowEl.style.transform = `translateY(${delta}px)`;
    if (target === drag.targetLocal) return;
    drag.targetLocal = target;
    const shift = drag.rects[drag.localFrom].height;
    drag.rows.forEach((row, index) => {
      if (index === drag.localFrom) return;
      const up = drag.localFrom < target && index > drag.localFrom && index <= target;
      const down = drag.localFrom > target && index >= target && index < drag.localFrom;
      row.style.transform = up ? `translateY(${-shift}px)` : down ? `translateY(${shift}px)` : "";
    });
  });
  const endQueueDrag = event => {
    const drag = queueDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    clearQueueDrag();
    if (event.type === "pointerup") commitQueueDrag(drag);
  };
  page.addEventListener("pointerup", endQueueDrag);
  page.addEventListener("pointercancel", endQueueDrag);
  page.addEventListener("keydown", event => {
    if (queueDrag) {
      if (event.key === "Escape") { event.preventDefault(); clearQueueDrag(); }
      return;
    }
    const handle = event.target instanceof Element ? event.target.closest("[data-queue-drag]") : null;
    if (!handle) return;
    const from = Number(handle.dataset.queueDrag);
    let to = from;
    if (event.key === "ArrowUp") to = from - 1;
    else if (event.key === "ArrowDown") to = from + 1;
    else if (event.key === "Home") to = state.queueIndex + 1;
    else if (event.key === "End") to = state.queue.length - 1;
    else return;
    event.preventDefault();
    if (!moveQueueTrack(from, to)) return;
    renderPlayerState();
    if (state.view === "now") renderQueuePane();
    const nextHandle = viewRoots.now.querySelector(`[data-queue-drag="${to}"]`);
    if (nextHandle) nextHandle.focus();
    const track = state.queue[to];
    if (track) showNotice(`Moved “${track.title}” to position ${to - state.queueIndex} in Up Next.`, 1800);
  });
  window.addEventListener("resize", () => { closeTrackMenu(); syncArtistStripNav(); });

  function load() {
    renderPlayerForTrack();
    renderCurrentView();
    updateSearchClear();
    if (state.view === "home" && !state.charts && !state.chartsLoading) void loadCharts();
  }

  return { page, load };
}
