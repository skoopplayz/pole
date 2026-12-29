const LIKED_KEY = "polestar-music-liked";
const RECENT_KEY = "polestar-music-recent";
const VOLUME_KEY = "polestar-music-volume";
const SOURCE_LABEL = { deezer: "Deezer", audius: "Audius", netease: "NetEase", tidal: "TIDAL" };
const SOURCE_ORDER = ["deezer", "audius", "netease", "tidal"];
const VIEWS = ["home", "search", "charts", "library"];
const SEARCH_SUGGESTIONS = ["Never Gonna Give You Up", "The Weeknd", "Daft Punk", "Lofi hip hop", "Tyla", "Bad Bunny"];

const ICON_PATHS = {
  music: '<path d="M3 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/><path d="M13 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/><path d="M9 17v-13h10v13"/><path d="M9 8h10"/>',
  home: '<path d="M5 12l-2 0l9 -9l9 9l-2 0"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7"/><path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6"/>',
  search: '<path d="M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0"/><path d="M21 21l-6 -6"/>',
  "trending-up": '<path d="M3 17l6 -6l4 4l8 -8"/><path d="M14 7l7 0l0 7"/>',
  library: '<path d="M7 5.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666"/><path d="M4.012 7.26a2.005 2.005 0 0 0 -1.012 1.737v10c0 1.1 .9 2 2 2h10c.75 0 1.158 -.385 1.5 -1"/><path d="M11 7h5"/><path d="M11 10h6"/><path d="M11 13h3"/>',
  "player-play": '<path d="M7 4v16l13 -8l-13 -8"/>',
  "player-pause": '<path d="M6 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12"/><path d="M14 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12"/>',
  prev: '<path d="M21 5v14l-8 -7l8 -7"/><path d="M10 5v14l-8 -7l8 -7"/>',
  next: '<path d="M3 5v14l8 -7l-8 -7"/><path d="M14 5v14l8 -7l-8 -7"/>',
  shuffle: '<path d="M18 4l3 3l-3 3"/><path d="M18 20l3 -3l-3 -3"/><path d="M3 7h3a5 5 0 0 1 5 5a5 5 0 0 0 5 5h5"/><path d="M21 7h-5a4.978 4.978 0 0 0 -3 1m-4 8a4.984 4.984 0 0 1 -3 1h-3"/>',
  repeat: '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"/><path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"/>',
  "repeat-once": '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"/><path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"/><path d="M11 11l1 -1v4"/>',
  volume: '<path d="M15 8a5 5 0 0 1 0 8"/><path d="M17.7 5a9 9 0 0 1 0 14"/><path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/>',
  "volume-off": '<path d="M15 8a5 5 0 0 1 1.912 4.934m-1.377 2.602a5 5 0 0 1 -.535 .464"/><path d="M17.7 5a9 9 0 0 1 2.362 11.086m-1.676 2.299a9 9 0 0 1 -.686 .615"/><path d="M9.069 5.054l.431 -.554a.8 .8 0 0 1 1.5 .5v2m0 4v8a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l1.294 -1.664"/><path d="M3 3l18 18"/>',
  heart: '<path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572"/>',
  playlist: '<path d="M11 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M17 17v-13h4"/><path d="M13 5h-10"/><path d="M3 9l10 0"/><path d="M9 13h-6"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  external: '<path d="M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6"/><path d="M11 13l9 -9"/><path d="M15 4h5v5"/>',
  refresh: '<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/>'
};

function icon(name, size = 18) {
  return `<svg class="music-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ICON_PATHS.music}</svg>`;
}
function heartIcon(active, size = 16) {
  return `<svg class="music-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${active ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS.heart}</svg>`;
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
function sourceLabel(source) { return SOURCE_LABEL[source] || "Music"; }
function trackKey(track) { return track ? `${track.source}:${track.id}` : ""; }
function sanitizeTrack(track) {
  if (!track || typeof track !== "object") return null;
  const source = String(track.source || "");
  const id = String(track.id || "");
  if (!SOURCE_LABEL[source] || !id || !track.title) return null;
  const cover = typeof track.cover === "string" && track.cover.startsWith("/api/music/image?") ? track.cover : "";
  const playable = source !== "tidal";
  const stream = playable
    ? (typeof track.stream === "string" && track.stream.startsWith("/api/music/stream?")
      ? track.stream
      : `/api/music/stream?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`)
    : "";
  return {
    id, source, title: String(track.title), artist: String(track.artist || "Unknown artist"),
    album: String(track.album || ""), cover, duration: Math.max(0, Number(track.duration) || 0),
    stream, playable, link: typeof track.link === "string" && /^https:\/\//i.test(track.link) ? track.link : "",
    preview: Boolean(track.preview)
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
    const words = raw.replace(/\[[^\]]+\]/g, "").trim();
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
  const storedLiked = Array.isArray(readStored(LIKED_KEY, [])) ? readStored(LIKED_KEY, []) : [];
  const storedRecent = Array.isArray(readStored(RECENT_KEY, [])) ? readStored(RECENT_KEY, []) : [];
  const storedVolume = Number(readStored(VOLUME_KEY, 0.8));
  const state = {
    view: "home", searchQuery: "", searchFilter: "all", searchResults: [], searchSources: {},
    searchLoading: false, searchError: "", charts: null, chartsLoading: false, chartsError: "",
    chartsTab: "deezer", trending: [], liked: uniqueTracks(storedLiked), recent: uniqueTracks(storedRecent),
    queue: [], queueIndex: -1, current: null, playing: false, loading: false, shuffle: false, repeat: "off",
    nowTab: "lyrics", lyrics: { key: "", loading: false, error: "", synced: false, lines: [], plain: "", source: "" },
    volume: Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : 0.8
  };

  const page = document.createElement("section");
  page.className = "music-page";
  page.setAttribute("aria-label", "Music");
  page.innerHTML = `
    <div class="music-shell">
      <aside class="music-rail" aria-label="Music navigation">
        <div class="music-brand">
          <span class="music-brand-mark">${icon("music", 19)}</span>
          <div><strong>Music</strong><small>Polestar player</small></div>
        </div>
        <nav class="music-nav">
          <button type="button" class="music-nav-item is-active" data-music-view="home" aria-current="page">${icon("home")}<span>Home</span></button>
          <button type="button" class="music-nav-item" data-music-view="search">${icon("search")}<span>Search</span></button>
          <button type="button" class="music-nav-item" data-music-view="charts">${icon("trending-up")}<span>Charts</span></button>
          <button type="button" class="music-nav-item" data-music-view="library">${icon("library")}<span>Library</span></button>
        </nav>
        <div class="music-rail-card">
          <span class="music-rail-card-title">Streaming</span>
          <p>Search Deezer, Audius and NetEase. Synced lyrics come from LRCLIB.</p>
        </div>
      </aside>
      <div class="music-main">
        <header class="music-topbar">
          <form class="music-search-form" role="search" aria-label="Search music">
            ${icon("search", 16)}
            <input class="music-search-input" type="search" placeholder="Search songs, artists, albums" aria-label="Search songs, artists, albums" autocomplete="off" spellcheck="false" />
            <button type="button" class="music-search-clear" aria-label="Clear search" title="Clear search" hidden>${icon("x", 14)}</button>
          </form>
          <button type="button" class="music-now-toggle" data-music-action="toggle-now" title="Now playing" aria-label="Now playing">${icon("playlist", 17)}<span>Now playing</span></button>
        </header>
        <div class="music-scroll">
          <section class="music-view" data-music-panel="home"></section>
          <section class="music-view" data-music-panel="search" hidden></section>
          <section class="music-view" data-music-panel="charts" hidden></section>
          <section class="music-view" data-music-panel="library" hidden></section>
        </div>
      </div>
      <aside class="music-now" aria-label="Now playing">
        <div class="music-now-head">
          <div class="music-now-tabs" role="tablist" aria-label="Now playing panel">
            <button type="button" role="tab" class="music-now-tab is-active" data-now-tab="lyrics" aria-selected="true">Lyrics</button>
            <button type="button" role="tab" class="music-now-tab" data-now-tab="queue" aria-selected="false">Queue</button>
          </div>
          <button type="button" class="music-now-close" data-music-action="close-now" aria-label="Close now playing">${icon("x", 16)}</button>
        </div>
        <div class="music-now-body">
          <div class="music-now-art music-art"></div>
          <div class="music-now-info">
            <strong class="music-now-title">Nothing playing</strong>
            <span class="music-now-artist">Pick a song to start</span>
            <span class="music-source-badge music-now-source" hidden></span>
          </div>
          <div class="music-now-pane" data-now-pane="lyrics"></div>
          <div class="music-now-pane" data-now-pane="queue" hidden></div>
        </div>
      </aside>
      <footer class="music-player" aria-label="Music player">
        <div class="music-playing">
          <span class="music-player-art music-art"></span>
          <div class="music-playing-info">
            <strong class="music-player-title">Nothing playing</strong>
            <span class="music-player-artist">Pick a song to start</span>
          </div>
          <button type="button" class="music-like music-player-like" data-like="" aria-label="Like song" aria-pressed="false" disabled>${heartIcon(false, 16)}</button>
        </div>
        <div class="music-controls">
          <div class="music-buttons">
            <button type="button" class="music-control music-shuffle" data-music-action="shuffle" aria-label="Shuffle" aria-pressed="false" title="Shuffle">${icon("shuffle", 16)}</button>
            <button type="button" class="music-control music-prev" data-music-action="prev" aria-label="Previous track" title="Previous">${icon("prev", 17)}</button>
            <button type="button" class="music-control music-play" data-music-action="play" aria-label="Play" title="Play" disabled>${icon("player-play", 18)}</button>
            <button type="button" class="music-control music-next" data-music-action="next" aria-label="Next track" title="Next">${icon("next", 17)}</button>
            <button type="button" class="music-control music-repeat" data-music-action="repeat" aria-label="Repeat off" title="Repeat off" aria-pressed="false">${icon("repeat", 16)}</button>
          </div>
          <div class="music-progress">
            <span class="music-time music-time-current">0:00</span>
            <input class="music-range music-progress-range" type="range" min="0" max="1000" step="1" value="0" aria-label="Playback position" disabled />
            <span class="music-time music-time-duration">0:00</span>
          </div>
        </div>
        <div class="music-player-right">
          <button type="button" class="music-control music-lyrics-toggle" data-music-action="show-lyrics" aria-label="Lyrics" title="Lyrics">${icon("playlist", 17)}</button>
          <button type="button" class="music-control music-mute" data-music-action="mute" aria-label="Mute" title="Mute">${icon("volume", 17)}</button>
          <input class="music-range music-volume" type="range" min="0" max="100" step="1" value="80" aria-label="Volume" />
        </div>
      </footer>
      <div class="music-notice" role="status" aria-live="polite" hidden></div>
    </div>
    <audio class="music-audio" preload="metadata"></audio>`;

  const searchForm = page.querySelector(".music-search-form");
  const searchInput = page.querySelector(".music-search-input");
  const searchClear = page.querySelector(".music-search-clear");
  const nowPanel = page.querySelector(".music-now");
  const nowArt = page.querySelector(".music-now-art");
  const nowTitle = page.querySelector(".music-now-title");
  const nowArtist = page.querySelector(".music-now-artist");
  const nowSource = page.querySelector(".music-now-source");
  const nowTabs = [...page.querySelectorAll(".music-now-tab")];
  const nowPanes = [...page.querySelectorAll(".music-now-pane")];
  const lyricsPane = page.querySelector('[data-now-pane="lyrics"]');
  const queuePane = page.querySelector('[data-now-pane="queue"]');
  const player = page.querySelector(".music-player");
  const playerArt = page.querySelector(".music-player-art");
  const playerTitle = page.querySelector(".music-player-title");
  const playerArtist = page.querySelector(".music-player-artist");
  const playerLike = page.querySelector(".music-player-like");
  const playButton = page.querySelector(".music-play");
  const prevButton = page.querySelector(".music-prev");
  const nextButton = page.querySelector(".music-next");
  const shuffleButton = page.querySelector(".music-shuffle");
  const repeatButton = page.querySelector(".music-repeat");
  const muteButton = page.querySelector(".music-mute");
  const lyricsToggle = page.querySelector(".music-lyrics-toggle");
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
    library: page.querySelector('[data-music-panel="library"]')
  };
  const navButtons = [...page.querySelectorAll("[data-music-view]")];
  const listMap = new Map();
  const trackMap = new Map();
  let searchSeq = 0;
  let searchTimer = 0;
  let noticeTimer = 0;
  let lyricsActiveIndex = -2;
  let playlistBusy = false;

  audio.preload = "metadata";
  audio.volume = state.volume;
  volumeRange.value = String(Math.round(state.volume * 100));
  setRangeFill(volumeRange, state.volume * 100);

  function setRangeFill(input, percent) {
    input.style.setProperty("--fill", `${Math.max(0, Math.min(100, Number(percent) || 0))}%`);
  }
  function paintIcons() {
    try { onRender?.(); } catch {}
  }
  function hydrateImages(root) {
    if (!root) return;
    root.querySelectorAll("img.music-art-img").forEach(image => {
      image.addEventListener("error", () => { image.remove(); }, { once: true });
    });
  }
  function showNotice(message, duration = 4200) {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, duration);
  }
  function artMarkup(track, fallbackSize = 24) {
    return track && track.cover
      ? `<img class="music-art-img" loading="lazy" src="${esc(track.cover)}" alt="" />`
      : icon("music", fallbackSize);
  }
  function openTidalTrack(track) {
    const link = track && track.link;
    if (!link || !/^https:\/\/tidal\.com\//i.test(link)) {
      showNotice("This TIDAL track link is not available.");
      return;
    }
    if (typeof openExternal === "function") openExternal(link);
    else window.open(link, "_blank", "noopener,noreferrer");
    showNotice(`Opening “${track.title}” on TIDAL.`, 3000);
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
  function isLiked(key) {
    return state.liked.some(track => trackKey(track) === key);
  }
  function isCurrent(track) {
    return Boolean(state.current && trackKey(state.current) === trackKey(track));
  }

  function listMarkup(tracks, listId, { numbered = true } = {}) {
    const clean = registerList(listId, tracks);
    return `<div class="music-list">${clean.map((track, index) => trackRowMarkup(track, listId, index, numbered)).join("")}</div>`;
  }
  function trackRowMarkup(track, listId, index, numbered) {
    const key = trackKey(track);
    const liked = isLiked(key);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} on TIDAL`;
    return `<div class="music-row${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-row-play" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}">
        ${numbered ? `<span class="music-row-num">${index + 1}</span>` : ""}<span class="music-row-icon">${icon(playable ? "player-play" : "external", 14)}</span>
      </button>
      <span class="music-art music-art-sm">${artMarkup(track, 20)}</span>
      <div class="music-row-main"><strong title="${esc(track.title)}">${esc(track.title)}</strong><span title="${esc(track.artist)}">${esc(track.artist)}</span></div>
      <span class="music-row-album" title="${esc(track.album)}">${esc(track.album || "—")}</span>
      <span class="music-row-source"><span class="music-source-badge">${esc(sourceLabel(track.source))}</span></span>
      <span class="music-row-duration">${track.preview ? "Preview" : formatTime(track.duration)}</span>
      <button type="button" class="music-like music-row-like${liked ? " is-active" : ""}" data-like="${esc(key)}" aria-label="${liked ? "Remove from" : "Add to"} liked songs" aria-pressed="${liked}">${heartIcon(liked, 16)}</button>
    </div>`;
  }
  function cardGridMarkup(tracks, listId) {
    const clean = registerList(listId, tracks);
    return `<div class="music-cards">${clean.map(track => trackCardMarkup(track, listId)).join("")}</div>`;
  }
  function trackCardMarkup(track, listId) {
    const key = trackKey(track);
    const liked = isLiked(key);
    const playable = track.playable !== false;
    const actionAttribute = playable ? `data-play="${esc(key)}"` : `data-open-track="${esc(key)}"`;
    const actionLabel = playable ? `Play ${track.title} by ${track.artist}` : `Open ${track.title} on TIDAL`;
    return `<article class="music-card${isCurrent(track) ? " is-current" : ""}" data-track-key="${esc(key)}">
      <button type="button" class="music-card-play" ${actionAttribute} data-list="${esc(listId)}" aria-label="${esc(actionLabel)}">
        <span class="music-art">${artMarkup(track, 30)}</span>
        <span class="music-card-source">${esc(sourceLabel(track.source))}</span>
        <span class="music-card-play-icon">${icon(playable ? "player-play" : "external", 16)}</span>
      </button>
      <div class="music-card-meta">
        <div class="music-card-text"><strong title="${esc(track.title)}">${esc(track.title)}</strong><span title="${esc(track.artist)}">${esc(track.artist)}</span></div>
        <button type="button" class="music-like music-card-like${liked ? " is-active" : ""}" data-like="${esc(key)}" aria-label="${liked ? "Remove from" : "Add to"} liked songs" aria-pressed="${liked}">${heartIcon(liked, 16)}</button>
      </div>
    </article>`;
  }
  function playlistCardMarkup(playlist) {
    return `<article class="music-card music-playlist-card">
      <button type="button" class="music-card-play" data-playlist="${esc(playlist.id)}" aria-label="Play playlist ${esc(playlist.title)}">
        <span class="music-art">${playlist.cover ? `<img class="music-art-img" loading="lazy" src="${esc(playlist.cover)}" alt="" />` : icon("playlist", 30)}</span>
        <span class="music-playlist-count">${playlist.count ? `${playlist.count} tracks` : "Playlist"}</span>
        <span class="music-card-play-icon">${icon("player-play", 16)}</span>
      </button>
      <div class="music-card-meta"><div class="music-card-text"><strong title="${esc(playlist.title)}">${esc(playlist.title)}</strong><span>Deezer chart mix</span></div></div>
    </article>`;
  }
  function sectionHead(title, note = "") {
    return `<div class="music-section-head"><h2>${esc(title)}</h2>${note ? `<span>${esc(note)}</span>` : ""}</div>`;
  }
  function stateMarkup(iconName, title, text, action = "", actionLabel = "") {
    return `<div class="music-state${action === "loading" ? " is-loading" : ""}">
      ${action === "loading" ? `<span class="music-spinner" aria-hidden="true"></span>` : icon(iconName, 28)}
      <strong>${esc(title)}</strong><p>${esc(text)}</p>
      ${action && action !== "loading" ? `<button type="button" class="music-btn" data-music-action="${esc(action)}">${action === "retry-charts" ? icon("refresh", 15) : ""}<span>${esc(actionLabel || "Try again")}</span></button>` : ""}
    </div>`;
  }
  function viewHead(kicker, title, text) {
    return `<div class="music-view-head"><div><span class="music-kicker">${esc(kicker)}</span><h1>${esc(title)}</h1><p>${esc(text)}</p></div></div>`;
  }

  function renderHome() {
    const root = viewRoots.home;
    const hour = new Date().getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    let html = `<section class="music-hero">
      <div class="music-hero-copy">
        <span class="music-kicker">${greeting}</span>
        <h1>Music for every moment.</h1>
        <p>Songs from Deezer, Audius and NetEase, with synced lyrics from LRCLIB. Play a track and keep it going while you browse.</p>
        <div class="music-hero-actions">
          <button type="button" class="music-btn music-btn-primary" data-music-action="play-trending">${icon("player-play", 15)}<span>Play trending</span></button>
          <button type="button" class="music-btn" data-music-action="focus-search">${icon("search", 15)}<span>Search music</span></button>
        </div>
      </div>
      <div class="music-hero-art" aria-hidden="true"><span class="music-disc">${icon("music", 46)}</span></div>
    </section>`;
    if (!state.charts) {
      html += state.chartsError
        ? stateMarkup("music", "Charts could not load", state.chartsError, "retry-charts", "Try again")
        : stateMarkup("music", "Loading music…", "Getting the latest charts from Deezer, Audius and NetEase.", "loading");
    } else {
      if (state.trending.length) html += sectionHead("Trending now", "Fresh picks from three catalogs") + cardGridMarkup(state.trending.slice(0, 8), "home-trending");
      if (state.charts.playlists.length) html += sectionHead("Deezer mixes", "Chart playlists") + `<div class="music-cards">${state.charts.playlists.map(playlistCardMarkup).join("")}</div>`;
      if (state.charts.audius.length) html += sectionHead("From Audius", "Independent artists") + listMarkup(state.charts.audius.slice(0, 5), "home-audius", { numbered: false });
      if (state.charts.netease.length) html += sectionHead("Hot on NetEase", "Popular songs") + listMarkup(state.charts.netease.slice(0, 6), "home-netease", { numbered: false });
    }
    if (state.recent.length) html += sectionHead("Recently played", "Pick up where you left off") + cardGridMarkup(state.recent.slice(0, 6), "home-recent");
    root.innerHTML = html;
    hydrateImages(root);
  }

  function chipsMarkup(items, active, dataName) {
    return `<div class="music-chips" role="tablist">${items.map(item => `<button type="button" role="tab" class="music-chip${item.value === active ? " is-active" : ""}" data-${dataName}="${esc(item.value)}" aria-selected="${item.value === active}">${esc(item.label)}${item.count !== undefined ? ` <span>${item.count}</span>` : ""}</button>`).join("")}</div>`;
  }

  function renderSearch() {
    const root = viewRoots.search;
    const query = state.searchQuery;
    let html = viewHead("Catalog", "Search", "Find songs and artists across Deezer, Audius and NetEase. TIDAL catalog results open on TIDAL.");
    if (!query) {
      html += `<div class="music-state music-search-start">
        ${icon("search", 28)}
        <strong>Search Polestar Music</strong>
        <p>Type a song, artist or album in the search bar above. Try one of these to start:</p>
        <div class="music-suggestion-chips">${SEARCH_SUGGESTIONS.map(text => `<button type="button" class="music-chip" data-music-suggestion="${esc(text)}">${esc(text)}</button>`).join("")}</div>
      </div>`;
      root.innerHTML = html;
      return;
    }
    const totals = { all: state.searchResults.length };
    for (const source of SOURCE_ORDER) totals[source] = state.searchResults.filter(track => track.source === source).length;
    const chipSources = SOURCE_ORDER.filter(source => source !== "tidal" || totals[source] > 0);
    if (state.searchLoading) {
      html += `<div class="music-chips">${["all", ...SOURCE_ORDER.filter(source => source !== "tidal")].map(value => `<button type="button" class="music-chip${value === state.searchFilter ? " is-active" : ""}" data-music-filter="${value}">${value === "all" ? "All" : sourceLabel(value)}</button>`).join("")}</div>`;
      html += stateMarkup("search", "Searching…", `Looking for “${query}” across the music catalogs.`, "loading");
      root.innerHTML = html;
      return;
    }
    if (state.searchError) {
      html += stateMarkup("music", "Search failed", state.searchError, "retry-search", "Try again");
      root.innerHTML = html;
      return;
    }
    if (!state.searchResults.length) {
      html += `<div class="music-state">${icon("search", 28)}<strong>No results for “${esc(query)}”</strong><p>Try a different spelling or search for an artist instead.</p></div>`;
      root.innerHTML = html;
      return;
    }
    const chips = chipsMarkup([
      { value: "all", label: "All", count: totals.all },
      ...chipSources.map(source => ({ value: source, label: sourceLabel(source), count: totals[source] }))
    ], state.searchFilter, "music-filter");
    html += chips;
    const filtered = state.searchFilter === "all" ? state.searchResults : state.searchResults.filter(track => track.source === state.searchFilter);
    if (!filtered.length) {
      html += `<div class="music-state">${icon("search", 28)}<strong>No ${esc(sourceLabel(state.searchFilter))} results</strong><p>Choose All to see every source for this search.</p></div>`;
    } else {
      html += sectionHead(`Results for “${query}”`, `${filtered.length} ${filtered.length === 1 ? "track" : "tracks"}`);
      html += listMarkup(filtered, `search-${state.searchFilter}`, { numbered: false });
    }
    root.innerHTML = html;
    hydrateImages(root);
  }

  function renderCharts() {
    const root = viewRoots.charts;
    let html = viewHead("Top lists", "Charts", "See what is rising on Deezer, Audius and NetEase.");
    if (!state.charts) {
      html += state.chartsError
        ? stateMarkup("music", "Charts could not load", state.chartsError, "retry-charts", "Try again")
        : stateMarkup("music", "Loading charts…", "Getting the latest top tracks.", "loading");
      root.innerHTML = html;
      return;
    }
    const charts = state.charts;
    const tabs = [
      { value: "deezer", label: "Deezer Top", count: charts.deezer.length },
      { value: "audius", label: "Audius Trending", count: charts.audius.length },
      { value: "netease", label: "NetEase Hot", count: charts.netease.length }
    ];
    html += chipsMarkup(tabs, state.chartsTab, "music-chart-tab");
    const tracks = charts[state.chartsTab] || [];
    if (!tracks.length) {
      html += stateMarkup("music", "No tracks in this chart", "Try another chart tab.", "", "");
    } else {
      const title = tabs.find(tab => tab.value === state.chartsTab)?.label || "Chart";
      html += sectionHead(title, `${tracks.length} tracks`) + listMarkup(tracks, `chart-${state.chartsTab}`, { numbered: true });
    }
    root.innerHTML = html;
    hydrateImages(root);
  }

  function renderLibrary() {
    const root = viewRoots.library;
    let html = viewHead("Saved in this browser", "Your Library", "Liked songs and recent plays stay here on this device.");
    if (state.liked.length) {
      html += sectionHead("Liked songs", `${state.liked.length} saved`) + listMarkup(state.liked, "library-liked", { numbered: false });
    } else {
      html += sectionHead("Liked songs", "") + `<div class="music-state">${icon("heart", 28)}<strong>No liked songs yet</strong><p>Tap the heart on any track to keep it here.</p><button type="button" class="music-btn" data-music-view="search">${icon("search", 15)}<span>Find music</span></button></div>`;
    }
    if (state.recent.length) {
      html += sectionHead("Recently played", "Saved in this browser") + listMarkup(state.recent.slice(0, 12), "library-recent", { numbered: false });
    } else {
      html += sectionHead("Recently played", "") + `<div class="music-state music-state-compact">${icon("clock", 24)}<strong>Nothing played yet</strong><p>Start a track and it will show up here.</p></div>`;
    }
    root.innerHTML = html;
    hydrateImages(root);
  }

  function syncViewChrome() {
    for (const name of VIEWS) viewRoots[name].hidden = name !== state.view;
    for (const button of navButtons) {
      const active = button.dataset.musicView === state.view;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    }
  }
  function renderCurrentView() {
    syncViewChrome();
    if (state.view === "home") renderHome();
    else if (state.view === "search") renderSearch();
    else if (state.view === "charts") renderCharts();
    else renderLibrary();
    hydrateImages(viewRoots[state.view]);
  }
  function setView(view, { focus = false } = {}) {
    if (!VIEWS.includes(view)) return;
    state.view = view;
    syncViewChrome();
    if ((view === "home" || view === "charts") && !state.charts && !state.chartsLoading) void loadCharts();
    if (view === "home") renderHome();
    else if (view === "search") renderSearch();
    else if (view === "charts") renderCharts();
    else renderLibrary();
    hydrateImages(viewRoots[view]);
    if (view === "search" && focus) {
      searchInput.focus();
      try { searchInput.select(); } catch {}
    }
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
        playlists: Array.isArray(data.playlists) ? data.playlists.filter(item => item && item.id && item.title).map(item => ({
          id: String(item.id), title: String(item.title),
          cover: typeof item.cover === "string" && item.cover.startsWith("/api/music/image?") ? item.cover : "",
          count: Number(item.count) || 0
        })) : []
      };
      state.trending = uniqueTracks([
        ...state.charts.deezer.slice(0, 8),
        ...state.charts.audius.slice(0, 4),
        ...state.charts.netease.slice(0, 4)
      ]).slice(0, 10);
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
    clearTimeout(searchTimer);
    searchSeq++;
    state.searchQuery = "";
    state.searchResults = [];
    state.searchSources = {};
    state.searchLoading = false;
    state.searchError = "";
    searchInput.value = "";
    updateSearchClear();
    if (state.view === "search") renderSearch();
  }
  async function runSearch(query) {
    clearTimeout(searchTimer);
    const text = String(query == null ? state.searchQuery : query).trim().slice(0, 120);
    state.searchQuery = text;
    if (searchInput.value !== text) searchInput.value = text;
    updateSearchClear();
    const seq = ++searchSeq;
    state.searchFilter = "all";
    if (state.view !== "search") { state.view = "search"; syncViewChrome(); }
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

  function updateLikeButtons() {
    const currentKey = state.current ? trackKey(state.current) : "";
    for (const button of page.querySelectorAll("[data-like]")) {
      const key = button.dataset.like || (button === playerLike ? currentKey : "");
      if (!key) {
        if (button === playerLike) { button.disabled = true; button.classList.remove("is-active"); button.setAttribute("aria-pressed", "false"); button.innerHTML = heartIcon(false, 16); }
        continue;
      }
      const active = isLiked(key);
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
      button.setAttribute("aria-label", `${active ? "Remove from" : "Add to"} liked songs`);
      button.innerHTML = heartIcon(active, 16);
      if (button === playerLike) button.disabled = !state.current;
    }
  }
  function toggleLike(key) {
    if (!key) return;
    const existing = state.liked.findIndex(track => trackKey(track) === key);
    if (existing >= 0) {
      state.liked.splice(existing, 1);
    } else {
      const track = trackMap.get(key) || state.recent.find(item => trackKey(item) === key) || (state.current && trackKey(state.current) === key ? state.current : null);
      const clean = sanitizeTrack(track);
      if (!clean) return;
      state.liked.unshift(clean);
      if (state.liked.length > 200) state.liked.length = 200;
    }
    writeStored(LIKED_KEY, state.liked);
    updateLikeButtons();
    if (state.view === "library") renderLibrary();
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
  function renderPlayerState() {
    const hasTrack = Boolean(state.current);
    const canStep = hasTrack && state.queue.length > 0;
    playButton.disabled = !hasTrack;
    playButton.innerHTML = icon(state.playing ? "player-pause" : "player-play", 18);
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
    repeatButton.innerHTML = icon(state.repeat === "one" ? "repeat-once" : "repeat", 16);
    const repeatText = state.repeat === "off" ? "Repeat off" : state.repeat === "all" ? "Repeat all" : "Repeat one";
    repeatButton.title = repeatText;
    repeatButton.setAttribute("aria-label", repeatText);
    muteButton.innerHTML = icon(audio.muted || audio.volume === 0 ? "volume-off" : "volume", 17);
    const volumePercent = Math.round((audio.muted ? 0 : audio.volume) * 100);
    volumeRange.value = String(volumePercent);
    setRangeFill(volumeRange, volumePercent);
    muteButton.title = audio.muted ? "Unmute" : "Mute";
    muteButton.setAttribute("aria-label", muteButton.title);
    lyricsToggle.classList.toggle("is-active", state.nowTab === "lyrics" && nowPanel.classList.contains("is-open"));
    updateLikeButtons();
  }
  function updateProgress() {
    const current = state.current;
    const duration = current && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (current ? state.duration || 0 : 0);
    const rawTime = Number.isFinite(audio.currentTime) ? audio.currentTime : state.currentTime;
    const time = current ? Math.min(Math.max(0, Number(rawTime) || 0), duration || Infinity) : 0;
    state.currentTime = Number.isFinite(time) ? time : 0;
    state.duration = duration;
    progressRange.disabled = !current || !duration;
    progressRange.value = duration > 0 ? String(Math.round((state.currentTime / duration) * 1000)) : "0";
    setRangeFill(progressRange, duration > 0 ? (state.currentTime / duration) * 100 : 0);
    timeCurrent.textContent = formatTime(state.currentTime);
    timeDuration.textContent = formatTime(duration);
    updateLyricsActive(state.currentTime);
  }
  function renderPlayerForTrack() {
    const current = state.current;
    playerArt.innerHTML = artMarkup(current, 20);
    playerTitle.textContent = current ? current.title : "Nothing playing";
    playerArtist.textContent = current ? current.artist : "Pick a song to start";
    playerLike.dataset.like = current ? trackKey(current) : "";
    hydrateImages(playerArt);
    renderPlayerState();
    updateProgress();
  }

  function updateLyricsActive(time, force = false) {
    if (state.nowTab !== "lyrics" || !state.lyrics.synced || !state.lyrics.lines.length) return;
    let active = -1;
    for (let index = 0; index < state.lyrics.lines.length; index += 1) {
      if (state.lyrics.lines[index].time <= time + 0.15) active = index; else break;
    }
    if (!force && active === lyricsActiveIndex) return;
    lyricsActiveIndex = active;
    for (const button of lyricsPane.querySelectorAll(".music-lyric-line")) {
      const index = Number(button.dataset.lrcIndex);
      const on = index === active;
      button.classList.toggle("is-active", on);
      if (on && force) button.scrollIntoView({ block: "nearest" });
    }
  }
  function renderLyricsPane() {
    if (!state.current) {
      lyricsPane.innerHTML = `<div class="music-pane-empty">${icon("music", 24)}<span>Play a song to see its lyrics.</span></div>`;
      return;
    }
    if (state.lyrics.loading) {
      lyricsPane.innerHTML = `<div class="music-pane-empty"><span class="music-spinner" aria-hidden="true"></span><span>Looking up lyrics…</span></div>`;
      return;
    }
    if (state.lyrics.error) {
      lyricsPane.innerHTML = `<div class="music-pane-empty">${icon("music", 24)}<span>${esc(state.lyrics.error)}</span></div>`;
      return;
    }
    const credit = `<p class="music-lyrics-credit">Lyrics from ${esc(state.lyrics.source === "meting" ? "NetEase via Meting" : "LRCLIB")}</p>`;
    if (state.lyrics.synced && state.lyrics.lines.length) {
      lyricsPane.innerHTML = `<div class="music-lyrics-list">${state.lyrics.lines.map((line, index) => `<button type="button" class="music-lyric-line" data-lrc-time="${line.time}" data-lrc-index="${index}">${esc(line.text)}</button>`).join("")}</div>${credit}`;
    } else if (state.lyrics.plain) {
      lyricsPane.innerHTML = `<div class="music-lyrics-plain">${esc(state.lyrics.plain)}</div>${credit}`;
    } else {
      lyricsPane.innerHTML = `<div class="music-pane-empty">${icon("music", 24)}<span>Lyrics are not available for this track.</span></div>`;
    }
    lyricsActiveIndex = -2;
    updateLyricsActive(audio.currentTime, true);
  }
  function renderQueuePane() {
    if (!state.queue.length) {
      queuePane.innerHTML = `<div class="music-pane-empty">${icon("playlist", 24)}<span>Your queue is empty.</span></div>`;
      return;
    }
    queuePane.innerHTML = `<div class="music-queue-list">${state.queue.map((track, index) => {
      const active = state.current && trackKey(state.current) === trackKey(track) && index === state.queueIndex;
      return `<button type="button" class="music-queue-item${active ? " is-current" : ""}" data-queue-index="${index}">
        <span class="music-art music-art-xs">${artMarkup(track, 14)}</span>
        <span class="music-queue-main"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></span>
        <span class="music-queue-duration">${esc(formatTime(track.duration))}</span>
      </button>`;
    }).join("")}</div>`;
    hydrateImages(queuePane);
  }
  function renderNow() {
    const current = state.current;
    page.classList.toggle("has-track", Boolean(current));
    nowArt.innerHTML = artMarkup(current, 42);
    nowTitle.textContent = current ? current.title : "Nothing playing";
    nowArtist.textContent = current ? current.artist : "Pick a song to start";
    nowSource.hidden = !current;
    if (current) nowSource.textContent = sourceLabel(current.source);
    for (const tab of nowTabs) {
      const active = tab.dataset.nowTab === state.nowTab;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    }
    for (const pane of nowPanes) pane.hidden = pane.dataset.nowPane !== state.nowTab;
    renderLyricsPane();
    renderQueuePane();
    hydrateImages(nowPanel);
    renderPlayerState();
  }
  function toggleNow(tab) {
    if (tab) state.nowTab = tab;
    else if (nowPanel.classList.contains("is-open")) { nowPanel.classList.remove("is-open"); renderPlayerState(); return; }
    nowPanel.classList.add("is-open");
    renderNow();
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
    renderLyricsPane();
  }

  function startAudio() {
    const track = state.current;
    if (!track) return;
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
        }).catch(error => {
          if (error && error.name === "AbortError") return;
          if (!state.current || trackKey(state.current) !== key) return;
          state.loading = false;
          state.playing = false;
          renderPlayerState();
          refreshTrackStates();
          showNotice(`Could not play “${track.title}” from ${sourceLabel(track.source)}. Try another result.`);
        });
      }
    } catch {
      state.loading = false;
      state.playing = false;
      renderPlayerState();
      refreshTrackStates();
      showNotice(`Could not play “${track.title}” from ${sourceLabel(track.source)}.`);
    }
  }

  function playTrack(track, list) {
    const next = sanitizeTrack(track);
    if (!next) return;
    if (!next.playable) { openTidalTrack(next); return; }
    const key = trackKey(next);
    if (state.current && trackKey(state.current) === key) {
      if (audio.paused) startAudio(); else audio.pause();
      return;
    }
    state.current = next;
    state.loading = true;
    state.currentTime = 0;
    state.duration = next.duration || 0;
    if (Array.isArray(list) && list.length) {
      const playableList = list.map(sanitizeTrack).filter(item => item && item.playable);
      state.queue = registerTracks(playableList.length ? playableList : [next]);
      const index = state.queue.findIndex(item => trackKey(item) === key);
      if (index >= 0) { state.queueIndex = index; }
      else { state.queue.unshift(next); state.queueIndex = 0; }
    } else {
      const index = state.queue.findIndex(item => trackKey(item) === key);
      if (index >= 0) state.queueIndex = index;
      else { state.queue = [next]; state.queueIndex = 0; }
    }
    trackMap.set(key, next);
    state.lyrics = { key, loading: true, error: "", synced: false, lines: [], plain: "", source: "" };
    addRecent(next);
    audio.src = next.stream;
    audio.load();
    renderPlayerForTrack();
    renderNow();
    refreshTrackStates();
    if (state.view === "home" && state.recent.length) renderHome();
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

  audio.addEventListener("play", () => {
    state.playing = true;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
  });
  audio.addEventListener("pause", () => {
    state.playing = false;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
    if (state.view === "library") renderLibrary();
  });
  audio.addEventListener("playing", () => {
    state.playing = true;
    state.loading = false;
    renderPlayerState();
    refreshTrackStates();
  });
  audio.addEventListener("waiting", () => {
    if (state.current) state.loading = true;
  });
  audio.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
    updateProgress();
  });
  audio.addEventListener("durationchange", () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
    updateProgress();
  });
  audio.addEventListener("timeupdate", () => {
    updateProgress();
  });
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
    if (!state.current || !audio.src) return;
    state.loading = false;
    state.playing = false;
    renderPlayerState();
    refreshTrackStates();
    showNotice(`Could not play “${state.current.title}” from ${sourceLabel(state.current.source)}. Try another result.`);
  });

  progressRange.addEventListener("input", () => {
    if (!state.current || !state.duration) return;
    const position = (Number(progressRange.value) / 1000) * state.duration;
    try { audio.currentTime = position; } catch {}
    state.currentTime = position;
    progressRange.value = String(Math.round((position / state.duration) * 1000));
    setRangeFill(progressRange, (position / state.duration) * 100);
    timeCurrent.textContent = formatTime(position);
    updateLyricsActive(position, true);
  });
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
      state.view = "search";
      syncViewChrome();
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
    const suggestion = event.target.closest("[data-music-suggestion]");
    if (suggestion) {
      searchInput.value = suggestion.dataset.musicSuggestion || "";
      updateSearchClear();
      void runSearch(searchInput.value);
      return;
    }
    const filter = event.target.closest("[data-music-filter]");
    if (filter) {
      state.searchFilter = filter.dataset.musicFilter || "all";
      renderSearch();
      return;
    }
    const chartTab = event.target.closest("[data-music-chart-tab]");
    if (chartTab) {
      state.chartsTab = chartTab.dataset.musicChartTab || "deezer";
      renderCharts();
      return;
    }
    const nowTab = event.target.closest("[data-now-tab]");
    if (nowTab) {
      state.nowTab = nowTab.dataset.nowTab === "queue" ? "queue" : "lyrics";
      renderNow();
      return;
    }
    const lyricLine = event.target.closest("[data-lrc-time]");
    if (lyricLine) {
      const time = Number(lyricLine.dataset.lrcTime);
      if (Number.isFinite(time) && state.current) {
        try { audio.currentTime = time; } catch {}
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
    const likeButton = event.target.closest("[data-like]");
    if (likeButton) {
      const key = likeButton.dataset.like || (state.current ? trackKey(state.current) : "");
      toggleLike(key);
      return;
    }
    const action = event.target.closest("[data-music-action]");
    if (!action) return;
    const name = action.dataset.musicAction;
    if (name === "play") { if (state.current) { if (audio.paused) startAudio(); else audio.pause(); } }
    else if (name === "prev") { if (state.current && audio.currentTime > 3 && !audio.paused) { audio.currentTime = 0; } else stepTrack(-1); }
    else if (name === "next") stepTrack(1);
    else if (name === "shuffle") { state.shuffle = !state.shuffle; renderPlayerState(); }
    else if (name === "repeat") { const order = ["off", "all", "one"]; state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length]; renderPlayerState(); }
    else if (name === "mute") { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) { audio.volume = 0.5; state.volume = 0.5; writeStored(VOLUME_KEY, state.volume); } renderPlayerState(); }
    else if (name === "show-lyrics") { toggleNow("lyrics"); }
    else if (name === "toggle-now") { toggleNow(); }
    else if (name === "close-now") { nowPanel.classList.remove("is-open"); renderPlayerState(); }
    else if (name === "focus-search") { setView("search", { focus: true }); }
    else if (name === "play-trending") {
      void (async () => {
        if (!state.trending.length) await loadCharts();
        if (state.trending.length) playTrack(state.trending[0], state.trending);
        else showNotice("Charts are not available right now.");
      })();
    }
    else if (name === "retry-charts") { state.chartsError = ""; state.charts = null; void loadCharts(true); renderCurrentView(); }
    else if (name === "retry-search") { void runSearch(state.searchQuery); }
  });

  function load() {
    renderPlayerForTrack();
    renderNow();
    if ((state.view === "home" || state.view === "charts") && !state.charts && !state.chartsLoading) void loadCharts();
    renderCurrentView();
    updateSearchClear();
    paintIcons();
  }

  return { page, load };
}
