const RECENT_KEY = "polestar-music-recent";
const VOLUME_KEY = "polestar-music-volume";
const SOURCE_LABEL = { deezer: "Deezer", audius: "Audius", netease: "NetEase", tidal: "TIDAL" };
const VIEWS = ["home", "search", "charts", "library", "now", "artist"];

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
  const number = Math.max(0, Math.round(Number(value) || 0));
  if (number >= 1000000) return `${(number / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(number);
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
  const lines = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const words = raw.replace(/\[[^\]]+\]/g, "").replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, "").trim();
    if (!words) continue;
    for (const stamp of stamps) {
      const fraction = String(stamp[3] || "0").padEnd(3, "0").slice(0, 3);
      lines.push({ time: Number(stamp[1]) * 60 + Number(stamp[2]) + Number(fraction) / 1000, text: words });
    }
  }
  lines.sort((first, second) => first.time - second.time);
  return lines;
}

export function createMusicPage({ onRender, openExternal } = {}) {
  const storedRecent = Array.isArray(readStored(RECENT_KEY, [])) ? readStored(RECENT_KEY, []) : [];
  const storedVolume = Number(readStored(VOLUME_KEY, 0.8));
  const state = {
    view: "home", previousView: "home", returnView: "home", returnScroll: 0,
    artistReturnView: "home", artistReturnScroll: 0,
    searchQuery: "", searchResults: [], searchSources: {},
    searchLoading: false, searchError: "",
    charts: null, chartsLoading: false, chartsError: "",
    trending: [], recent: uniqueTracks(storedRecent),
    artistName: "", artist: null, artistLoading: false, artistError: "",
    queue: [], queueIndex: -1, current: null, playing: false, loading: false,
    currentTime: 0, duration: 0, shuffle: false, repeat: "off", nowTab: "lyrics",
    lyrics: { key: "", loading: false, error: "", synced: false, lines: [], plain: "", source: "" },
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
            <button type="button" role="tab" class="music-tab" data-music-view="charts" aria-selected="false">Charts</button>
            <button type="button" role="tab" class="music-tab" data-music-view="library" aria-selected="false">Library</button>
          </div>
        </div>
      </header>
      <div class="music-content">
        <section class="music-view" data-music-panel="home"></section>
        <section class="music-view" data-music-panel="search" hidden></section>
        <section class="music-view" data-music-panel="charts" hidden></section>
        <section class="music-view" data-music-panel="artist" hidden></section>
        <section class="music-view" data-music-panel="library" hidden></section>
        <section class="music-view" data-music-panel="now" hidden></section>
      </div>
    </div>
    <footer class="music-player" aria-label="Music player">
      <div class="music-playing">
        <button type="button" class="music-player-art-button" data-music-action="open-now" aria-label="Open now playing" title="Open now playing">
          <span class="music-player-art music-art">${icon("music")}</span>
        </button>
        <div class="music-playing-info">
          <strong class="music-player-title">Nothing playing</strong>
          <button type="button" class="music-player-artist music-artist-link" data-artist="" title="View artist" disabled>Pick a song to start</button>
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
        <div class="music-volume-group">
          <button type="button" class="music-control music-mute" data-music-action="mute" aria-label="Mute" title="Mute">${icon("volume")}</button>
          <input class="music-range music-volume" type="range" min="0" max="100" step="1" value="80" aria-label="Volume" />
        </div>
        <button type="button" class="music-control music-now-button" data-music-action="open-now" aria-label="Now playing and lyrics" title="Now playing and lyrics" aria-pressed="false">${icon("quote")}</button>
      </div>
    </footer>
    <div class="music-notice" role="status" aria-live="polite" hidden></div>
    <audio class="music-audio" preload="metadata"></audio>`;

  const scrollRoot = page.querySelector(".music-scroll");
  const topBar = page.querySelector(".music-top");
  const player = page.querySelector(".music-player");
  const searchForm = page.querySelector(".music-search");
  const searchInput = page.querySelector(".music-search-input");
  const searchClear = page.querySelector(".music-search-clear");
  const nowButton = page.querySelector(".music-now-button");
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
    charts: page.querySelector('[data-music-panel="charts"]'),
    artist: page.querySelector('[data-music-panel="artist"]'),
    library: page.querySelector('[data-music-panel="library"]'),
    now: page.querySelector('[data-music-panel="now"]')
  };
  const navButtons = [...page.querySelectorAll(".music-tab[data-music-view]")];
  const listMap = new Map();
  const trackMap = new Map();

  let searchSeq = 0;
  let artistSeq = 0;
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
  scrollRoot.addEventListener("pointerdown", () => { cancelScrollAnim(); markLyricScrollHold(); });
  scrollRoot.addEventListener("touchstart", () => { cancelScrollAnim(); markLyricScrollHold(); }, { passive: true });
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

  function trackRowMarkup(track, listId) {
    const key = trackKey(track);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} in a new tab`;
    return `<div class="music-row${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-row-play" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}" title="${esc(actionLabel)}">${icon(playable ? "player-play" : "external-link")}</button>
      <span class="music-art music-art-sm">${artMarkup(track)}</span>
      <div class="music-row-main"><strong title="${esc(track.title)}">${esc(track.title)}</strong><button type="button" class="music-row-artist" data-artist="${esc(track.artist)}" title="View ${esc(track.artist)}">${esc(track.artist)}</button></div>
      <span class="music-row-duration">${formatTime(track.duration)}</span>
    </div>`;
  }
  function listMarkup(tracks, listId) {
    const clean = registerList(listId, tracks);
    return `<div class="music-list">${clean.map(track => trackRowMarkup(track, listId)).join("")}</div>`;
  }
  function trackCardMarkup(track, listId) {
    const key = trackKey(track);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} in a new tab`;
    return `<article class="music-card${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-card-play" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}">
        <span class="music-art">${artMarkup(track)}</span>
        <span class="music-card-info"><strong title="${esc(track.title)}">${esc(track.title)}</strong><span title="${esc(track.artist)}">${esc(track.artist)}</span></span>
      </button>
    </article>`;
  }
  function cardGridMarkup(tracks, listId) {
    const clean = registerList(listId, tracks);
    return `<div class="music-cards">${clean.map(track => trackCardMarkup(track, listId)).join("")}</div>`;
  }
  function playlistCardMarkup(playlist) {
    return `<article class="music-card">
      <button type="button" class="music-card-play" data-playlist="${esc(playlist.id)}" aria-label="Play playlist ${esc(playlist.title)}">
        <span class="music-art">${artMarkup(playlist, "playlist")}</span>
        <span class="music-card-info"><strong title="${esc(playlist.title)}">${esc(playlist.title)}</strong><span>${playlist.count ? `${playlist.count} tracks` : "Playlist"}</span></span>
      </button>
    </article>`;
  }
  function sectionHead(title, note = "") {
    return `<div class="music-section-head"><h2>${esc(title)}</h2>${note ? `<span>${esc(note)}</span>` : ""}</div>`;
  }
  function captionMarkup(left, right = "") {
    return `<div class="music-caption"><span>${esc(left)}</span>${right ? `<span>${esc(right)}</span>` : ""}</div>`;
  }
  function stateMarkup(iconName, title, text, action = "", actionLabel = "") {
    return `<div class="music-state${action === "loading" ? " is-loading" : ""}">
      ${action === "loading" ? `<span class="music-spinner" aria-hidden="true"></span>` : icon(iconName)}
      <strong>${esc(title)}</strong><p>${esc(text)}</p>
      ${action && action !== "loading" ? `<button type="button" class="music-btn" data-music-action="${esc(action)}">${action === "retry-charts" ? icon("refresh") : ""}<span>${esc(actionLabel || "Try again")}</span></button>` : ""}
    </div>`;
  }

  function renderHome() {
    const root = viewRoots.home;
    let html = "";
    if (state.recent.length) html += sectionHead("Recently played", "Pick up where you left off") + cardGridMarkup(state.recent.slice(0, 6), "home-recent");
    if (!state.charts) {
      html += state.chartsError
        ? stateMarkup("music", "Charts could not load", state.chartsError, "retry-charts", "Try again")
        : stateMarkup("music", "Loading music…", "Getting the latest top tracks.", "loading");
    } else {
      if (state.trending.length) html += sectionHead("Trending now", "US top songs right now") + cardGridMarkup(state.trending, "home-trending");
      if (state.charts.playlists.length) html += sectionHead("Mixes for you", "Playlists") + `<div class="music-cards">${state.charts.playlists.map(playlistCardMarkup).join("")}</div>`;
      if (state.charts.audius.length) html += sectionHead("Fresh finds", "Independent artists") + listMarkup(state.charts.audius.slice(0, 5), "home-audius");
      if (state.charts.netease.length) html += sectionHead("Popular now", "US favorites right now") + listMarkup(state.charts.netease.slice(0, 6), "home-netease");
    }
    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
  }

  function renderSearch() {
    const root = viewRoots.search;
    const query = state.searchQuery;
    if (!query) {
      root.innerHTML = `<div class="music-state">${icon("search")}<strong>Search Polestar Music</strong><p>Type a song, artist or album in the search bar above.</p></div>`;
      paintIcons();
      return;
    }
    let html = "";
    if (state.searchLoading) {
      html += stateMarkup("search", "Searching…", `Looking for “${query}”.`, "loading");
      root.innerHTML = html;
      paintIcons();
      return;
    }
    if (state.searchError) {
      root.innerHTML = stateMarkup("music", "Search failed", state.searchError, "retry-search", "Try again");
      paintIcons();
      return;
    }
    if (!state.searchResults.length) {
      root.innerHTML = `<div class="music-state">${icon("search")}<strong>No results for “${esc(query)}”</strong><p>Try a different spelling or search for an artist instead.</p></div>`;
      paintIcons();
      return;
    }
    html += captionMarkup(`Results for “${query}”`, `${state.searchResults.length} ${state.searchResults.length === 1 ? "track" : "tracks"}`);
    html += listMarkup(state.searchResults, "search-results");
    root.innerHTML = html;
    hydrateImages(root);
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

  function renderCharts() {
    const root = viewRoots.charts;
    if (!state.charts) {
      root.innerHTML = captionMarkup("See what is rising right now.") + (state.chartsError
        ? stateMarkup("music", "Charts could not load", state.chartsError, "retry-charts", "Try again")
        : stateMarkup("music", "Loading charts…", "Getting the latest top tracks.", "loading"));
      paintIcons();
      return;
    }
    const tracks = combinedChartTracks(state.charts);
    let html = captionMarkup("Top tracks right now.", `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`);
    if (!tracks.length) {
      html += `<div class="music-state">${icon("music")}<strong>No tracks in the charts</strong><p>Try again later.</p></div>`;
    } else {
      html += listMarkup(tracks, "chart-top");
    }
    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
  }

  function renderLibrary() {
    const root = viewRoots.library;
    let html = captionMarkup("Recent plays stay on this device.", `${state.recent.length} saved`);
    if (!state.recent.length) {
      html += `<div class="music-state">${icon("clock")}<strong>Your library is empty</strong><p>Play a track and it will show up here.</p><button type="button" class="music-btn" data-music-action="focus-search">${icon("search")}<span>Find music</span></button></div>`;
    } else {
      html += sectionHead("Recently played", "Saved in this browser") + listMarkup(state.recent.slice(0, 12), "library-recent");
    }
    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
  }

  function formatArtistFans(fans) {
    const count = Math.max(0, Math.round(Number(fans) || 0));
    if (!count) return "";
    return `${formatCount(count)} ${count === 1 ? "fan" : "fans"}`;
  }
  function artistAlbumMarkup(album) {
    const kind = album.type === "single" ? "Single" : album.type === "ep" ? "EP" : album.type === "compilation" ? "Compilation" : "Album";
    const meta = [album.year ? String(album.year) : "", kind].filter(Boolean).join(" · ");
    return `<article class="music-album">
      <span class="music-art">${artMarkup(album, "disc")}</span>
      <strong title="${esc(album.title)}">${esc(album.title)}</strong>
      <span>${esc(meta)}</span>
    </article>`;
  }
  function renderArtist() {
    const root = viewRoots.artist;
    const backButton = `<button type="button" class="music-artist-back" data-music-action="close-artist" aria-label="Back" title="Back">${icon("chevron-left")}<span>Back</span></button>`;
    if (state.artistLoading) {
      root.innerHTML = `<div class="music-artist-view">${backButton}${stateMarkup("microphone", "Loading artist…", `Getting ${state.artistName} and their top tracks.`, "loading")}</div>`;
      paintIcons();
      return;
    }
    if (state.artistError || !state.artist) {
      root.innerHTML = `<div class="music-artist-view">${backButton}<div class="music-state">${icon("microphone")}<strong>Artist could not load</strong><p>${esc(state.artistError || "This artist is not available right now.")}</p><button type="button" class="music-btn" data-music-action="close-artist">${icon("chevron-left")}<span>Go back</span></button></div></div>`;
      paintIcons();
      return;
    }
    const artist = state.artist;
    const tracks = registerTracks(artist.tracks);
    const firstTrack = tracks[0];
    const fans = formatArtistFans(artist.fans);
    let html = `<div class="music-artist-view">
      ${backButton}
      <header class="music-artist-hero">
        <span class="music-art music-artist-image">${artMarkup({ cover: artist.image, coverFallbacks: artist.imageFallbacks }, "microphone")}</span>
        <div class="music-artist-meta">
          <span class="music-artist-eyebrow">Artist</span>
          <h1>${esc(artist.name)}</h1>
          ${fans ? `<p>${esc(fans)}</p>` : ""}
          <div class="music-artist-actions">
            ${firstTrack ? `<button type="button" class="music-artist-play" data-music-action="artist-play">${icon("player-play")}<span>Play</span></button>` : ""}
            ${tracks.length > 1 ? `<button type="button" class="music-artist-shuffle" data-music-action="artist-shuffle">${icon("arrows-shuffle")}<span>Shuffle</span></button>` : ""}
          </div>
        </div>
      </header>`;
    if (tracks.length) html += sectionHead("Popular", `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`) + listMarkup(tracks, "artist-top");
    else html += `<div class="music-state">${icon("music")}<strong>No top tracks</strong><p>No playable tracks were found for this artist.</p></div>`;
    if (artist.albums && artist.albums.length) html += sectionHead("Discography", `${artist.albums.length} releases`) + `<div class="music-artist-albums">${artist.albums.map(artistAlbumMarkup).join("")}</div>`;
    html += `</div>`;
    root.innerHTML = html;
    hydrateImages(root);
    paintIcons();
  }
  async function loadArtist(name) {
    const seq = ++artistSeq;
    state.artistLoading = true;
    state.artistError = "";
    if (state.view === "artist") renderArtist();
    try {
      const response = await fetch(`/api/music/artist?name=${encodeURIComponent(name)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (seq !== artistSeq) return;
      if (!response.ok || !data) throw new Error(data && data.error ? data.error : "This artist could not be loaded.");
      const isImage = value => typeof value === "string" && value.startsWith("/api/music/image?");
      state.artist = {
        name: String(data.name || name),
        image: isImage(data.image) ? data.image : "",
        imageFallbacks: Array.isArray(data.imageFallbacks) ? data.imageFallbacks.filter(url => isImage(url)).slice(0, 5) : [],
        fans: Math.max(0, Number(data.fans) || 0),
        tracks: uniqueTracks(data.tracks || []),
        albums: Array.isArray(data.albums) ? data.albums.filter(item => item && item.title).map(item => {
          const cover = isImage(item.cover) ? item.cover : "";
          const coverFallbacks = Array.isArray(item.coverFallbacks) ? item.coverFallbacks.filter(url => isImage(url) && url !== cover).slice(0, 5) : [];
          return { id: String(item.id || item.title), title: String(item.title), cover, coverFallbacks, year: Number(item.year) || 0, type: String(item.type || "album"), count: Number(item.count) || 0 };
        }) : []
      };
    } catch (error) {
      if (seq !== artistSeq) return;
      state.artist = null;
      state.artistError = error && error.message ? error.message : "This artist could not be loaded.";
    } finally {
      if (seq === artistSeq) {
        state.artistLoading = false;
        if (state.view === "artist") renderArtist();
      }
    }
  }
  function openArtist(name) {
    const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!clean) return;
    if (state.view !== "artist") {
      state.artistReturnView = state.view;
      state.artistReturnScroll = scrollRoot.scrollTop;
    }
    state.artistName = clean;
    state.artist = null;
    state.artistError = "";
    state.artistLoading = true;
    setView("artist");
    void loadArtist(clean);
  }
  function closeArtist() {
    const target = ["home", "charts", "library", "search", "now"].includes(state.artistReturnView) ? state.artistReturnView : "home";
    if (target === "now") { setView("now", { preserveReturn: true }); return; }
    const scroll = state.artistReturnScroll;
    setView(target);
    cancelScrollAnim(); scrollRoot.scrollTop = Math.max(0, Number(scroll) || 0);
  }

  function renderNowView() {
    const root = viewRoots.now;
    const current = state.current;
    const closeButton = `<button type="button" class="music-now-close" data-music-action="close-now" aria-label="Close now playing" title="Close">${icon("chevron-down")}</button>`;
    if (!current) {
      root.innerHTML = `<div class="music-now-view">${closeButton}<div class="music-state">${icon("music")}<strong>Nothing playing yet</strong><p>Pick a song from Home, Charts or Search. It will keep playing while you browse.</p><button type="button" class="music-btn" data-music-action="focus-search">${icon("search")}<span>Find music</span></button></div></div>`;
      paintIcons();
      return;
    }
    const albumName = current.album && current.album.trim().toLowerCase() !== current.title.trim().toLowerCase() ? current.album : "";
    const rangeValue = state.duration > 0 ? String(Math.round((state.currentTime / state.duration) * 1000)) : "0";
    root.innerHTML = `<div class="music-now-view">
      <div class="music-now-ambient" aria-hidden="true">${artMarkup(current)}</div>
      ${closeButton}
      <div class="music-now-stage">
        <div class="music-now-left">
          <span class="music-art music-now-art">${artMarkup(current)}</span>
          <div class="music-now-copy">
            <h2>${esc(current.title)}</h2>
            <p><button type="button" class="music-artist-link" data-artist="${esc(current.artist)}">${esc(current.artist)}</button>${albumName ? ` <span class="music-now-album">· ${esc(albumName)}</span>` : ""}</p>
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
        </div>
        <div class="music-now-right">
          <div class="music-chips" role="tablist" aria-label="Track details">
            <button type="button" role="tab" class="music-chip${state.nowTab === "lyrics" ? " is-active" : ""}" data-now-tab="lyrics" aria-selected="${state.nowTab === "lyrics"}">${icon("quote")}<span>Lyrics</span></button>
            <button type="button" role="tab" class="music-chip${state.nowTab === "queue" ? " is-active" : ""}" data-now-tab="queue" aria-selected="${state.nowTab === "queue"}">${icon("playlist")}<span>Queue</span></button>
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
    updateProgress();
    paintIcons();
  }

  function syncViewChrome() {
    const activePanel = state.view === "search" ? "search" : state.view;
    for (const name of Object.keys(viewRoots)) viewRoots[name].hidden = name !== activePanel;
    for (const button of navButtons) {
      const active = state.view !== "search" && button.dataset.musicView === state.view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    }
    if (nowButton) {
      nowButton.classList.toggle("is-active", state.view === "now");
      nowButton.setAttribute("aria-pressed", String(state.view === "now"));
    }
  }
  function renderCurrentView() {
    syncViewChrome();
    if (state.view === "home") renderHome();
    else if (state.view === "search") renderSearch();
    else if (state.view === "charts") renderCharts();
    else if (state.view === "artist") renderArtist();
    else if (state.view === "library") renderLibrary();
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
  function setView(view, { focus = false, preserveReturn = false } = {}) {
    if (!VIEWS.includes(view)) return;
    const leavingNow = state.view === "now" && view !== "now";
    if (view === "now" && state.view !== "now" && !preserveReturn) {
      state.returnView = state.view;
      state.returnScroll = scrollRoot.scrollTop;
    }
    if (view !== "search" && view !== "now" && view !== "artist" && (state.view === "search" || searchInput.value.trim())) resetSearchInput();
    state.view = view;
    if (view !== "search" && view !== "now") state.previousView = view;
    page.classList.toggle("is-now-open", view === "now");
    syncViewChrome();
    if (view === "now") { cancelScrollAnim(); scrollRoot.scrollTop = 0; }
    renderCurrentView();
    if (leavingNow) { cancelScrollAnim(); scrollRoot.scrollTop = Math.max(0, Number(state.returnScroll) || 0); }
    else if (view !== "now" && scrollRoot.scrollTop > 0) animateScrollTo(0, 220);
    if ((view === "home" || view === "charts") && !state.charts && !state.chartsLoading) void loadCharts();
    if (view === "search" && focus) {
      searchInput.focus();
      try { searchInput.select(); } catch {}
    }
  }
  function closeNowPlaying() {
    const target = ["home", "charts", "library", "search", "artist"].includes(state.returnView) ? state.returnView : "home";
    setView(target);
  }

  async function loadCharts(force = false) {
    if (state.chartsLoading) return;
    if (state.charts && !force) return;
    state.chartsLoading = true;
    state.chartsError = "";
    if (state.view === "home") renderHome();
    else if (state.view === "charts") renderCharts();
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
      else if (state.view === "charts") renderCharts();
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
      state.searchResults = uniqueTracks(data.results || []);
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
      input.classList.remove("is-scrubbing");
      updateProgress();
    };
    input.addEventListener("pointerdown", () => { scrubbingInput = input; input.classList.add("is-scrubbing"); });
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
    muteButton.innerHTML = icon(audio.muted || audio.volume === 0 ? "volume-off" : "volume");
    const volumePercent = Math.round((audio.muted ? 0 : audio.volume) * 100);
    volumeRange.value = String(volumePercent);
    setRangeFill(volumeRange, volumePercent);
    muteButton.title = audio.muted ? "Unmute" : "Mute";
    muteButton.setAttribute("aria-label", muteButton.title);
    syncNowControls();
    paintIcons();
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
    playerArtist.dataset.artist = current ? current.artist : "";
    playerArtist.disabled = !current;
    playerArtist.title = current ? `View ${current.artist}` : "";
    hydrateImages(playerArt);
    renderPlayerState();
    updateProgress();
  }

  function lyricsSkeletonMarkup() {
    const widths = [72, 54, 86, 63, 90, 48, 78, 68, 57];
    return `<div class="music-lyrics-skeleton" role="status" aria-label="Loading lyrics">${widths.map((width, index) => `<span class="music-lyrics-skeleton-line" style="--w:${width}%;--delay:${(index * 0.09).toFixed(2)}s"></span>`).join("")}</div>`;
  }
  function lyricWordsMarkup(text) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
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
    const end = next && next.time > line.time ? next.time : line.time + 5;
    const lineDuration = Math.max(1.4, Math.min(8, end - line.time));
    const progress = Math.max(0, Math.min(1, (time - line.time) / lineDuration));
    const button = viewRoots.now.querySelector(`.music-lyric-line[data-lrc-index="${active}"]`);
    if (!button) return;
    for (const word of button.querySelectorAll(".music-lyric-word")) {
      const start = Number(word.dataset.wordStart) || 0;
      const finish = Number(word.dataset.wordEnd) || 1;
      const fill = Math.max(0, Math.min(1, (progress - start) / Math.max(0.001, finish - start)));
      word.style.setProperty("--word-fill", `${(fill * 100).toFixed(1)}%`);
    }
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
    if (state.lyrics.synced && state.lyrics.lines.length) {
      pane.innerHTML = `<div class="music-lyrics-list">${state.lyrics.lines.map((line, index) => `<button type="button" class="music-lyric-line" data-lrc-time="${line.time}" data-lrc-index="${index}" aria-label="Jump to ${esc(line.text)}"><span class="music-lyric-text">${lyricWordsMarkup(line.text)}</span></button>`).join("")}</div>`;
    } else if (state.lyrics.plain) {
      pane.innerHTML = `<div class="music-lyrics-plain">${esc(state.lyrics.plain)}</div>`;
    } else {
      pane.innerHTML = `<div class="music-pane-empty">${icon("music")}<span>Lyrics are not available for this track.</span></div>`;
    }
    lyricsActiveIndex = -2;
    updateLyricsActive(audio.currentTime, true);
    scheduleLyricTick();
    paintIcons();
  }
  function renderQueuePane() {
    const pane = viewRoots.now.querySelector('[data-now-pane="queue"]');
    if (!pane) return;
    if (!state.queue.length) {
      pane.innerHTML = `<div class="music-pane-empty">${icon("playlist")}<span>Your queue is empty.</span></div>`;
      paintIcons();
      return;
    }
    pane.innerHTML = `<div class="music-queue-list">${state.queue.map((track, index) => {
      const active = state.current && trackKey(state.current) === trackKey(track) && index === state.queueIndex;
      return `<button type="button" class="music-queue-item${active ? " is-current" : ""}" data-queue-index="${index}">
        <span class="music-art music-art-xs">${artMarkup(track)}</span>
        <span class="music-queue-main"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></span>
        <span class="music-queue-duration">${esc(formatTime(track.duration))}</span>
      </button>`;
    }).join("")}</div>`;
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
        state.lyrics = { key, loading: false, error: (data && data.error) || "Lyrics are not available for this track.", synced: false, lines: [], plain: "", source: "" };
      } else {
        const synced = typeof data.syncedLyrics === "string" ? data.syncedLyrics : "";
        const plain = typeof data.plainLyrics === "string" ? data.plainLyrics : "";
        const lines = parseLrc(synced);
        state.lyrics = { key, loading: false, error: "", synced: lines.length > 0, lines, plain, source: data.source || "lrclib" };
      }
    } catch {
      if (!state.current || trackKey(state.current) !== key) return;
      state.lyrics = { key, loading: false, error: "Lyrics are not available for this track.", synced: false, lines: [], plain: "", source: "" };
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
      if (audio.error) {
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
    state.lyrics = { key, loading: true, error: "", synced: false, lines: [], plain: "", source: "" };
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
    else if (state.view === "home" && state.recent.length) renderHome();
    else if (state.view === "library") renderLibrary();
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
    if (Number.isFinite(actual) && actual > 0) state.duration = actual;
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
  volumeRange.addEventListener("input", () => {
    const value = Math.max(0, Math.min(1, Number(volumeRange.value) / 100));
    state.volume = value;
    audio.volume = value;
    if (value > 0) audio.muted = false;
    writeStored(VOLUME_KEY, value);
    setRangeFill(volumeRange, value * 100);
    renderPlayerState();
  });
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
    const viewButton = event.target.closest("[data-music-view]");
    if (viewButton) { setView(viewButton.dataset.musicView); return; }
    const nowTabButton = event.target.closest("[data-now-tab]");
    if (nowTabButton) {
      state.nowTab = nowTabButton.dataset.nowTab === "queue" ? "queue" : "lyrics";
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
    const queueItem = event.target.closest("[data-queue-index]");
    if (queueItem) { playQueueIndex(Number(queueItem.dataset.queueIndex)); return; }
    const playlistButton = event.target.closest("[data-playlist]");
    if (playlistButton) { void playPlaylist(playlistButton.dataset.playlist); return; }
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
    const artistHit = event.target.closest("[data-artist]");
    if (artistHit) {
      const name = artistHit.dataset.artist || "";
      if (name) { event.preventDefault(); openArtist(name); }
      return;
    }
    const action = event.target.closest("[data-music-action]");
    if (!action) return;
    const name = action.dataset.musicAction;
    if (name === "play") {
      if (!state.current) return;
      if (audio.error) { retryCurrentTrack({ force: true }); return; }
      if (audio.paused) startAudio(); else audio.pause();
    }
    else if (name === "prev") { if (state.current && audio.currentTime > 3 && !audio.paused) { audio.currentTime = 0; } else stepTrack(-1); }
    else if (name === "next") stepTrack(1);
    else if (name === "shuffle") { state.shuffle = !state.shuffle; renderPlayerState(); }
    else if (name === "repeat") { const order = ["off", "all", "one"]; state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length]; renderPlayerState(); }
    else if (name === "artist-play") {
      const tracks = state.artist && Array.isArray(state.artist.tracks) ? state.artist.tracks : [];
      if (!tracks.length) return;
      const first = tracks[0];
      if (!state.current || trackKey(state.current) !== trackKey(first)) { playTrack(first, tracks); return; }
      if (audio.error) { retryCurrentTrack({ force: true }); return; }
      if (audio.paused) startAudio();
      else { try { audio.currentTime = 0; } catch {} startAudio(); }
    }
    else if (name === "artist-shuffle") {
      const tracks = state.artist && Array.isArray(state.artist.tracks) ? state.artist.tracks : [];
      if (!tracks.length) return;
      state.shuffle = true;
      const index = tracks.length > 1 ? Math.floor(Math.random() * tracks.length) : 0;
      playTrack(tracks[index], tracks);
    }
    else if (name === "close-artist") closeArtist();
    else if (name === "mute") { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) { audio.volume = 0.5; state.volume = 0.5; writeStored(VOLUME_KEY, state.volume); } renderPlayerState(); }
    else if (name === "open-now" || name === "show-lyrics") {
      if (!state.current) { showNotice("Play a song to open now playing."); return; }
      state.nowTab = "lyrics";
      setView("now");
    }
    else if (name === "close-now") closeNowPlaying();
    else if (name === "focus-search") { setView("home"); searchInput.focus(); }
    else if (name === "retry-charts") { state.chartsError = ""; state.charts = null; void loadCharts(true); }
    else if (name === "retry-search") { void runSearch(state.searchQuery); }
  });

  function load() {
    renderPlayerForTrack();
    renderCurrentView();
    updateSearchClear();
    if ((state.view === "home" || state.view === "charts") && !state.charts && !state.chartsLoading) void loadCharts();
  }

  return { page, load };
}
