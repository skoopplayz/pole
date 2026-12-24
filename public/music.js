import { musicPlayer, artworkUrl, trackKey, sameTrack, formatTime, loadLiked, isTrackLiked, toggleLiked } from "./music-player.js";

const ROW_LABELS = [
  ["hits", "Top hits"],
  ["pop", "Pop"],
  ["hiphop", "Hip hop"],
  ["indie", "Indie"],
  ["rock", "Rock"],
  ["rnb", "R&B"],
  ["latin", "Latin"],
  ["electronic", "Electronic"],
  ["kpop", "K-pop"],
  ["chill", "Chill"]
];

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = "";
    try {
      const data = await response.json();
      message = typeof data?.error === "string" ? data.error : data?.error?.message || "";
    } catch {}
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return response.json();
}

export function createMusicPage({ icon, onRender }) {
  const page = document.createElement("section");
  page.className = "music-page";
  page.innerHTML = `<div class="music-body">
      <aside class="music-nav">
        <div class="music-brand"><span class="music-brand-mark"></span><span>Music</span></div>
        <nav class="music-nav-links" aria-label="Music views">
          <button type="button" class="music-nav-button active" data-view="home"><span class="music-nav-icon"></span><span>Home</span></button>
          <button type="button" class="music-nav-button" data-view="search"><span class="music-nav-icon"></span><span>Search</span></button>
          <button type="button" class="music-nav-button" data-view="library"><span class="music-nav-icon"></span><span>Liked songs</span></button>
        </nav>
        <div class="music-nav-foot">Music by x8rr/music</div>
      </aside>
      <div class="music-main">
        <header class="music-top">
          <button type="button" class="music-back" aria-label="Go back" hidden></button>
          <div class="music-search" role="search">
            <span class="music-search-icon"></span>
            <input type="search" placeholder="Search songs, albums and artists" aria-label="Search music" autocomplete="off">
            <button type="button" class="music-search-clear" aria-label="Clear search" hidden></button>
          </div>
        </header>
        <div class="music-notice" role="status" hidden></div>
        <div class="music-content"></div>
      </div>
    </div>
    <footer class="music-player">
      <div class="music-now">
        <span class="music-now-cover"></span>
        <div class="music-now-meta"><strong>Nothing playing</strong><small>Pick a song to start</small></div>
      </div>
      <div class="music-center">
        <div class="music-controls">
          <button type="button" class="music-control" data-act="prev" aria-label="Previous track"></button>
          <button type="button" class="music-control music-play" data-act="toggle" aria-label="Play"></button>
          <button type="button" class="music-control" data-act="next" aria-label="Next track"></button>
        </div>
        <div class="music-progress">
          <span class="music-time music-elapsed">0:00</span>
          <input type="range" class="music-seek" min="0" max="1000" step="1" value="0" aria-label="Seek">
          <span class="music-time music-duration">0:00</span>
        </div>
      </div>
      <div class="music-now-actions">
        <button type="button" class="music-like" aria-label="Like song" aria-pressed="false"></button>
      </div>
    </footer>`;

  const iconInto = (holder, name) => {
    holder.replaceChildren(icon(name));
  };
  iconInto(page.querySelector(".music-brand-mark"), "music");
  iconInto(page.querySelector('[data-view="home"] .music-nav-icon'), "home");
  iconInto(page.querySelector('[data-view="search"] .music-nav-icon'), "search");
  iconInto(page.querySelector('[data-view="library"] .music-nav-icon'), "heart");
  iconInto(page.querySelector(".music-search-icon"), "search");
  iconInto(page.querySelector(".music-search-clear"), "x");
  iconInto(page.querySelector(".music-back"), "arrow-left");
  iconInto(page.querySelector('[data-act="prev"]'), "skip-back");
  iconInto(page.querySelector('[data-act="next"]'), "skip-forward");
  iconInto(page.querySelector(".music-like"), "heart");

  const navButtons = [...page.querySelectorAll(".music-nav-button")];
  const main = page.querySelector(".music-main");
  const backButton = page.querySelector(".music-back");
  const searchBox = page.querySelector(".music-search");
  const searchInput = searchBox.querySelector("input");
  const searchClear = searchBox.querySelector(".music-search-clear");
  const notice = page.querySelector(".music-notice");
  const content = page.querySelector(".music-content");
  const nowCover = page.querySelector(".music-now-cover");
  const nowTitle = page.querySelector(".music-now-meta strong");
  const nowSubtitle = page.querySelector(".music-now-meta small");
  const playButton = page.querySelector(".music-play");
  const prevButton = page.querySelector('[data-act="prev"]');
  const nextButton = page.querySelector('[data-act="next"]');
  const likeButton = page.querySelector(".music-like");
  const seek = page.querySelector(".music-seek");
  const elapsedLabel = page.querySelector(".music-elapsed");
  const durationLabel = page.querySelector(".music-duration");

  let view = "home";
  let detail = null;
  let detailHistory = [];
  let sourceChecked = false;
  let sourceInfo = null;
  let sourceLoading = false;
  let initialized = false;
  let browse = null;
  let browseLoading = false;
  let browseError = "";
  let lastSearch = null;
  let searchTimer;
  let searchController;
  let seekDragging = false;
  const albumCache = new Map();
  const artistCache = new Map();

  function updateNav() {
    for (const button of navButtons) button.classList.toggle("active", !detail && button.dataset.view === view);
    backButton.hidden = !detail;
  }

  function setCover(holder, image, fallbackName) {
    holder.replaceChildren();
    const fallback = document.createElement("span");
    fallback.className = "music-cover-fallback";
    fallback.append(icon(fallbackName));
    holder.append(fallback);
    if (!image) return;
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.loading = "lazy";
    img.addEventListener("load", () => img.classList.add("is-loaded"));
    img.addEventListener("error", () => img.remove());
    img.src = image;
    holder.append(img);
  }

  function emptyState(title, text) {
    const wrap = document.createElement("div");
    wrap.className = "music-empty";
    wrap.append(icon("music"));
    const heading = document.createElement("strong");
    heading.textContent = title;
    const body = document.createElement("p");
    body.textContent = text;
    wrap.append(heading, body);
    return wrap;
  }

  function errorState(message, retry) {
    const wrap = document.createElement("div");
    wrap.className = "music-state";
    const text = document.createElement("p");
    text.textContent = message;
    wrap.append(text);
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "music-retry";
      button.textContent = "Try again";
      button.onclick = retry;
      wrap.append(button);
    }
    return wrap;
  }

  function skeletonGrid(count = 10) {
    const grid = document.createElement("div");
    grid.className = "music-card-grid";
    for (let index = 0; index < count; index++) {
      const card = document.createElement("div");
      card.className = "music-skeleton-card";
      card.innerHTML = '<span class="music-skeleton"></span><span class="music-skeleton-line"></span><span class="music-skeleton-line short"></span>';
      grid.append(card);
    }
    return grid;
  }

  function skeletonRows(count = 6) {
    const list = document.createElement("div");
    list.className = "music-rows";
    for (let index = 0; index < count; index++) {
      const row = document.createElement("div");
      row.className = "music-skeleton-row";
      row.innerHTML = '<span class="music-skeleton music-skeleton-cover"></span><span class="music-skeleton-line"></span>';
      list.append(row);
    }
    return list;
  }

  function trackRow(track, queue, options = {}) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "music-row";
    row.dataset.key = trackKey(track);
    row.title = `Play ${track.title}`;
    const cover = document.createElement("span");
    cover.className = "music-row-cover";
    setCover(cover, artworkUrl(track), "music");
    const text = document.createElement("span");
    text.className = "music-row-text";
    const title = document.createElement("strong");
    title.textContent = track.title;
    const artist = document.createElement("small");
    artist.textContent = track.artist || "Unknown artist";
    text.append(title, artist);
    row.append(cover, text);
    if (options.album && track.album) {
      const album = document.createElement("span");
      album.className = "music-row-album";
      album.textContent = track.album;
      row.append(album);
    }
    const duration = document.createElement("span");
    duration.className = "music-row-duration";
    duration.textContent = formatTime(track.duration);
    row.append(duration);
    row.onclick = () => {
      const state = musicPlayer.getState();
      if (state.current && sameTrack(state.current, track) && state.hasSource) musicPlayer.toggle();
      else musicPlayer.play(track, queue);
    };
    return row;
  }

  function trackCard(track, queue) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "music-track-card";
    card.dataset.key = trackKey(track);
    card.title = `Play ${track.title}`;
    const cover = document.createElement("span");
    cover.className = "music-card-cover";
    setCover(cover, artworkUrl(track), "music");
    const title = document.createElement("strong");
    title.textContent = track.title;
    const artist = document.createElement("small");
    artist.textContent = track.artist || "Unknown artist";
    card.append(cover, title, artist);
    card.onclick = () => {
      const state = musicPlayer.getState();
      if (state.current && sameTrack(state.current, track) && state.hasSource) musicPlayer.toggle();
      else musicPlayer.play(track, queue);
    };
    return card;
  }

  function albumCard(album) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "music-card";
    card.title = `Open ${album.title}`;
    const cover = document.createElement("span");
    cover.className = "music-card-cover";
    setCover(cover, album.cover ? artworkUrl({ artwork: album.cover }) : "", "album");
    const title = document.createElement("strong");
    title.textContent = album.title;
    const artist = document.createElement("small");
    artist.textContent = album.artist?.name || album.artist || "Unknown artist";
    card.append(cover, title, artist);
    card.onclick = () => { if (album.id) openDetail({ type: "album", id: String(album.id) }); };
    return card;
  }

  function artistCard(artist) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "music-card music-artist-card";
    card.title = `Open ${artist.name}`;
    const cover = document.createElement("span");
    cover.className = "music-card-cover music-round";
    setCover(cover, artist.picture ? artworkUrl({ artwork: artist.picture }) : "", "music");
    const title = document.createElement("strong");
    title.textContent = artist.name;
    const label = document.createElement("small");
    label.textContent = "Artist";
    card.append(cover, title, label);
    card.onclick = () => { if (artist.id) openDetail({ type: "artist", id: String(artist.id) }); };
    return card;
  }

  function sectionHeading(title, subtitle) {
    const header = document.createElement("div");
    header.className = "music-heading";
    const heading = document.createElement("h2");
    heading.textContent = title;
    header.append(heading);
    if (subtitle) {
      const sub = document.createElement("span");
      sub.textContent = subtitle;
      header.append(sub);
    }
    return header;
  }

  function playAllButton(tracks, label = "Play") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "music-primary";
    button.append(icon("play"));
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.onclick = () => { if (tracks.length) musicPlayer.play(tracks[0], tracks); };
    return button;
  }

  function renderHome() {
    content.replaceChildren();
    content.append(sectionHeading("Home", browse?.albums?.length ? "Fresh picks from Tidal" : "Browse music"));
    if (!browse) { content.append(skeletonGrid()); return; }

    if (Array.isArray(browse.albums) && browse.albums.length) {
      content.append(sectionHeading("New releases"));
      const grid = document.createElement("div");
      grid.className = "music-card-grid";
      for (const album of browse.albums.slice(0, 12)) grid.append(albumCard(album));
      content.append(grid);
    }

    const rows = browse.rows || {};
    let anyRow = false;
    for (const [key, label] of ROW_LABELS) {
      const tracks = Array.isArray(rows[key]) ? rows[key] : [];
      if (!tracks.length) continue;
      anyRow = true;
      content.append(sectionHeading(label, `${tracks.length} songs`));
      const strip = document.createElement("div");
      strip.className = "music-strip";
      for (const track of tracks) strip.append(trackCard(track, tracks));
      content.append(strip);
    }
    if (!anyRow && !(browse.albums || []).length) {
      content.append(emptyState("Nothing to browse yet", "Search for a song or artist to start listening."));
    }
    updatePlayingRows();
    onRender();
  }

  async function loadBrowse(force = false) {
    if (browseLoading) return;
    if (browse && !force) { if (!detail && view === "home") renderHome(); return; }
    browseLoading = true;
    browseError = "";
    if (!detail && view === "home") renderHome();
    try {
      browse = await fetchJson("/api/music/browse", { signal: AbortSignal.timeout(40000) });
    } catch (error) {
      browseError = error.message || "Could not load music.";
      browse = null;
    } finally {
      browseLoading = false;
    }
    if (!detail && view === "home") {
      if (browseError) {
        content.replaceChildren(errorState(browseError, () => { void loadBrowse(true); }));
      } else renderHome();
    }
  }

  function renderSearchLanding() {
    content.replaceChildren();
    content.append(emptyState("Search music", "Find songs, albums and artists from Tidal and YouTube Music."));
  }

  function renderSearchResults(data) {
    content.replaceChildren();
    const items = Array.isArray(data.items) ? data.items : [];
    const albums = Array.isArray(data.albums) ? data.albums : [];
    const artists = Array.isArray(data.artists) ? data.artists : [];
    if (items.length) {
      content.append(sectionHeading("Songs", `${items.length} results`));
      const list = document.createElement("div");
      list.className = "music-rows";
      for (const track of items) list.append(trackRow(track, items, { album: true }));
      content.append(list);
    }
    if (albums.length) {
      content.append(sectionHeading("Albums"));
      const grid = document.createElement("div");
      grid.className = "music-card-grid";
      for (const album of albums.slice(0, 12)) grid.append(albumCard(album));
      content.append(grid);
    }
    if (artists.length) {
      content.append(sectionHeading("Artists"));
      const grid = document.createElement("div");
      grid.className = "music-card-grid";
      for (const artist of artists.slice(0, 10)) grid.append(artistCard(artist));
      content.append(grid);
    }
    if (!items.length && !albums.length && !artists.length) {
      content.append(emptyState("No results", "Try a different song, album or artist name."));
    }
    updatePlayingRows();
    onRender();
  }

  async function runSearch(query) {
    const text = query.trim();
    searchClear.hidden = !searchInput.value;
    if (searchController) searchController.abort();
    if (!text) {
      lastSearch = null;
      renderSearchLanding();
      return;
    }
    searchController = new AbortController();
    const { signal } = searchController;
    content.replaceChildren(skeletonRows());
    try {
      const data = await fetchJson(`/api/music/search?q=${encodeURIComponent(text)}&limit=30`, { signal });
      if (searchInput.value.trim() !== text) return;
      lastSearch = { query: text, data };
      if (!detail && view === "search") renderSearchResults(data);
    } catch (error) {
      if (error && error.name === "AbortError") return;
      if (!detail && view === "search") {
        content.replaceChildren(errorState(error.message || "Search failed.", () => { void runSearch(text); }));
      }
    }
  }

  function renderLibrary() {
    content.replaceChildren();
    const liked = loadLiked();
    content.append(sectionHeading("Liked songs", liked.length ? `${liked.length} songs` : ""));
    if (!liked.length) {
      content.append(emptyState("No liked songs yet", "Tap the heart beside the player to keep songs here."));
      return;
    }
    const actions = document.createElement("div");
    actions.className = "music-actions";
    actions.append(playAllButton(liked, "Play liked songs"));
    content.append(actions);
    const list = document.createElement("div");
    list.className = "music-rows";
    for (const track of liked) list.append(trackRow(track, liked, { album: true }));
    content.append(list);
    updatePlayingRows();
    onRender();
  }

  function renderDetail() {
    content.replaceChildren();
    updateNav();
    main.scrollTop = 0;
    if (!detail) return;
    const cached = detail.type === "album" ? albumCache.get(detail.id) : artistCache.get(detail.id);
    if (cached) {
      if (detail.type === "album") renderAlbum(cached);
      else renderArtist(cached);
      return;
    }
    content.append(skeletonRows(8));
    const loader = detail.type === "album"
      ? fetchJson(`/api/music/album/${encodeURIComponent(detail.id)}`, { signal: AbortSignal.timeout(30000) })
      : fetchJson(`/api/music/artist/${encodeURIComponent(detail.id)}`, { signal: AbortSignal.timeout(30000) });
    loader.then((data) => {
      if (detail && detail.type === (data.album ? "album" : "artist") && detail.id === String(data.album?.id ?? data.artist?.id)) {
        if (detail.type === "album") { albumCache.set(detail.id, data); renderAlbum(data); }
        else { artistCache.set(detail.id, data); renderArtist(data); }
      }
    }).catch((error) => {
      if (detail) content.replaceChildren(errorState(error.message || "Could not load this page.", () => { void reopenDetail(); }));
    });
  }

  async function reopenDetail() {
    if (!detail) return;
    const current = detail;
    if (current.type === "album") albumCache.delete(current.id);
    else artistCache.delete(current.id);
    renderDetail();
  }

  function detailHeader(coverImage, kind, title, meta, tracks) {
    const header = document.createElement("div");
    header.className = "music-detail-header";
    const cover = document.createElement("span");
    cover.className = "music-detail-cover";
    setCover(cover, coverImage, kind === "Artist" ? "music" : "album");
    const info = document.createElement("div");
    info.className = "music-detail-info";
    const label = document.createElement("span");
    label.className = "music-detail-kind";
    label.textContent = kind;
    const heading = document.createElement("h1");
    heading.textContent = title;
    const sub = document.createElement("p");
    sub.textContent = meta;
    info.append(label, heading, sub);
    if (tracks.length) {
      const actions = document.createElement("div");
      actions.className = "music-actions";
      actions.append(playAllButton(tracks));
      info.append(actions);
    }
    header.append(cover, info);
    return header;
  }

  function renderAlbum(data) {
    if (!detail || detail.type !== "album") return;
    const { album, tracks } = data;
    content.replaceChildren();
    const list = Array.isArray(tracks) ? tracks : [];
    const metaParts = [album.artist?.name || "Unknown artist"];
    if (album.releaseDate) metaParts.push(String(album.releaseDate).slice(0, 4));
    metaParts.push(`${list.length} ${list.length === 1 ? "song" : "songs"}`);
    content.append(detailHeader(album.cover ? artworkUrl({ artwork: album.cover }) : "", "Album", album.title || "Album", metaParts.join(" · "), list));
    if (list.length) {
      const rows = document.createElement("div");
      rows.className = "music-rows";
      for (const track of list) rows.append(trackRow(track, list));
      content.append(rows);
    } else content.append(emptyState("No tracks", "This album has no tracks to play."));
    updatePlayingRows();
    onRender();
  }

  function renderArtist(data) {
    if (!detail || detail.type !== "artist") return;
    const { artist, albums = [], eps = [], tracks = [] } = data;
    content.replaceChildren();
    const top = Array.isArray(tracks) ? tracks : [];
    content.append(detailHeader(artist.picture ? artworkUrl({ artwork: artist.picture }) : "", "Artist", artist.name || "Artist", `${top.length} popular ${top.length === 1 ? "song" : "songs"}`, top));
    if (top.length) {
      content.append(sectionHeading("Popular"));
      const rows = document.createElement("div");
      rows.className = "music-rows";
      for (const track of top) rows.append(trackRow(track, top, { album: true }));
      content.append(rows);
    }
    const releases = [...(Array.isArray(albums) ? albums : []), ...(Array.isArray(eps) ? eps : [])];
    if (releases.length) {
      content.append(sectionHeading("Albums and singles"));
      const grid = document.createElement("div");
      grid.className = "music-card-grid";
      for (const album of releases.slice(0, 18)) grid.append(albumCard(album));
      content.append(grid);
    }
    updatePlayingRows();
    onRender();
  }

  function openDetail(next) {
    if (detail) detailHistory.push(detail);
    else detailHistory = [];
    detail = next;
    updateNav();
    renderDetail();
  }

  function closeDetail() {
    detail = detailHistory.pop() || null;
    updateNav();
    if (detail) { renderDetail(); return; }
    main.scrollTop = 0;
    renderView();
  }

  function renderView() {
    updateNav();
    if (view === "home") {
      if (browseError) content.replaceChildren(errorState(browseError, () => { void loadBrowse(true); }));
      else renderHome();
      if (!browse && !browseLoading) void loadBrowse();
      else if (browse) updatePlayingRows();
    } else if (view === "search") {
      if (lastSearch && searchInput.value.trim() === lastSearch.query) renderSearchResults(lastSearch.data);
      else if (searchInput.value.trim()) void runSearch(searchInput.value);
      else renderSearchLanding();
    } else renderLibrary();
    if (view !== "home") onRender();
  }

  function setView(name) {
    view = name;
    detail = null;
    detailHistory = [];
    main.scrollTop = 0;
    renderView();
    if (name === "search") {
      window.setTimeout(() => searchInput.focus(), 30);
      if (lastSearch && !searchInput.value) { searchInput.value = lastSearch.query; lastSearch = null; }
      searchClear.hidden = !searchInput.value;
    }
  }

  for (const button of navButtons) button.onclick = () => setView(button.dataset.view);
  backButton.onclick = closeDetail;

  searchInput.addEventListener("input", () => {
    if (view !== "search" || detail) { view = "search"; detail = null; detailHistory = []; }
    updateNav();
    searchClear.hidden = !searchInput.value;
    window.clearTimeout(searchTimer);
    const value = searchInput.value;
    searchTimer = window.setTimeout(() => { void runSearch(value); }, 320);
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      window.clearTimeout(searchTimer);
      void runSearch(searchInput.value);
    }
  });
  searchClear.onclick = () => { searchInput.value = ""; window.clearTimeout(searchTimer); void runSearch(""); searchInput.focus(); };

  prevButton.onclick = () => musicPlayer.prev();
  nextButton.onclick = () => musicPlayer.next();
  playButton.onclick = () => musicPlayer.toggle();

  likeButton.onclick = () => {
    const track = musicPlayer.getState().current;
    if (!track) return;
    const liked = toggleLiked(track);
    likeButton.setAttribute("aria-pressed", String(liked));
    if (!detail && view === "library") renderLibrary();
  };

  seek.addEventListener("pointerdown", () => { seekDragging = true; });
  seek.addEventListener("input", () => {
    const state = musicPlayer.getState();
    elapsedLabel.textContent = formatTime((Number(seek.value) / 1000) * (state.duration || 0));
  });
  seek.addEventListener("change", () => {
    musicPlayer.seek(Number(seek.value) / 1000);
    seekDragging = false;
  });
  window.addEventListener("pointerup", () => { seekDragging = false; });

  function updatePlayingRows() {
    const state = musicPlayer.getState();
    const currentKey = state.current ? trackKey(state.current) : "";
    for (const row of content.querySelectorAll(".music-row, .music-track-card")) {
      const isCurrent = Boolean(currentKey) && row.dataset.key === currentKey;
      row.classList.toggle("is-current", isCurrent);
      row.classList.toggle("is-playing", isCurrent && state.playing);
    }
  }

  function renderPlayer() {
    let coverChanged = false;
    let playIconChanged = false;
    const state = musicPlayer.getState();
    const track = state.current;
    nowCover.classList.toggle("has-track", Boolean(track));
    const coverKey = track ? trackKey(track) : "";
    if (nowCover.dataset.key !== coverKey) {
      nowCover.dataset.key = coverKey;
      if (track) setCover(nowCover, artworkUrl(track), "music");
      else nowCover.replaceChildren(icon("music"));
      coverChanged = true;
    }
    nowTitle.textContent = track ? track.title : "Nothing playing";
    nowSubtitle.textContent = state.error
      ? state.error
      : track
        ? `${track.artist || "Unknown artist"}${state.loading ? " · Loading…" : ""}`
        : "Pick a song to start";
    nowSubtitle.classList.toggle("is-error", Boolean(state.error));
    const playIcon = state.playing ? "pause" : "play";
    if (playButton.dataset.icon !== playIcon) {
      playButton.dataset.icon = playIcon;
      playButton.replaceChildren(icon(playIcon));
      playIconChanged = true;
    }
    playButton.classList.toggle("is-loading", Boolean(state.loading));
    playButton.setAttribute("aria-label", state.playing ? "Pause" : "Play");
    playButton.disabled = !track;
    prevButton.disabled = !track;
    nextButton.disabled = !track;
    const duration = state.duration || Number(track?.duration) || 0;
    if (!seekDragging) {
      const fraction = duration > 0 ? Math.max(0, Math.min(1, state.currentTime / duration)) : 0;
      seek.value = String(Math.round(fraction * 1000));
      elapsedLabel.textContent = formatTime(state.currentTime);
    }
    durationLabel.textContent = formatTime(duration);
    likeButton.disabled = !track;
    likeButton.setAttribute("aria-pressed", String(Boolean(track && isTrackLiked(track))));
    likeButton.setAttribute("aria-label", track && isTrackLiked(track) ? "Remove from liked songs" : "Like song");
    updatePlayingRows();
    if (coverChanged || playIconChanged) onRender();
  }

  function renderNotice() {
    notice.replaceChildren();
    if (sourceLoading) {
      notice.hidden = true;
      return;
    }
    if (sourceInfo && sourceInfo.configured && sourceInfo.configured.ytm === false) {
      notice.hidden = false;
      notice.className = "music-notice is-info";
      notice.textContent = "Search works. Playback needs YTM_BASE and yt-dlp on the music server.";
      return;
    }
    if (sourceInfo && sourceInfo.configured && sourceInfo.configured.ytm) {
      notice.hidden = true;
      return;
    }
    notice.hidden = false;
    notice.className = "music-notice is-error";
    const text = document.createElement("span");
    text.textContent = "The music service is not available. Start it with npm run music or set MUSIC_URL, then try again.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.onclick = () => { void checkSource(true); };
    notice.append(text, retry);
  }

  async function checkSource(force = false) {
    if (sourceLoading) return;
    if (sourceChecked && !force) return;
    sourceChecked = true;
    sourceLoading = true;
    renderNotice();
    try {
      sourceInfo = await fetchJson("/api/music/source", { signal: AbortSignal.timeout(15000) });
    } catch {
      sourceInfo = null;
    } finally {
      sourceLoading = false;
      renderNotice();
    }
    if (sourceInfo && view === "home" && !detail && !browse && !browseLoading) void loadBrowse();
  }

  musicPlayer.subscribe(renderPlayer);
  updateNav();

  async function load() {
    if (!initialized) {
      initialized = true;
      renderView();
      renderPlayer();
      onRender();
    }
    void checkSource();
    if (sourceInfo && browse && !detail && view === "home") updatePlayingRows();
  }

  onRender();
  return { page, load };
}
