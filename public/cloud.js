export function createCloudPage({ request, launch, icon, onRender }) {
  const page = document.createElement("section");
  page.className = "cloud-page";
  page.innerHTML = `<header class="cloud-toolbar">
    <label class="cloud-search"><span class="cloud-search-icon"></span><input type="search" placeholder="Search games…" aria-label="Search cloud games" autocomplete="off"></label>
    <div class="cloud-provider"><label>Provider <select aria-label="Cloud provider"><option value="ottaplay">Ottaplay</option><option value="astra">Astra</option><option value="kyro" hidden disabled>Kyro</option></select></label></div>
    <div class="cloud-filter"><button class="cloud-filter-trigger" type="button" aria-expanded="false"><span>All games</span></button>
      <div class="cloud-filter-menu" hidden></div>
      <select class="cloud-category" aria-label="Game category" hidden><option value="all">All games</option><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select>
    </div>
    <span class="cloud-count" aria-live="polite"></span>
  </header>
  <div class="cloud-state" role="status"></div>
  <div class="cloud-grid"></div>`;
  page.querySelector(".cloud-search-icon").append(icon("search"));
  const grid = page.querySelector(".cloud-grid");
  const state = page.querySelector(".cloud-state");
  const search = page.querySelector("input");
  const category = page.querySelector(".cloud-category");
  const providerControl = page.querySelector(".cloud-provider");
  const providerSelect = providerControl.querySelector("select");
  const categorySelect = page.querySelector(".cloud-category");
  const filter = page.querySelector(".cloud-filter");
  const filterTrigger = filter.querySelector("button");
  const filterMenu = filter.querySelector(".cloud-filter-menu");
  filterTrigger.append(icon("chevron-down"));
  function closeFilter() {
    filterMenu.hidden = true;
    filterTrigger.setAttribute("aria-expanded", "false");
  }
  for (const option of category.options) {
    const button = document.createElement("button");
    button.type = "button";
    const label = document.createElement("span");
    label.textContent = option.textContent;
    button.append(label, icon("check"));
    button.setAttribute("aria-pressed", String(option.selected));
    button.onclick = () => {
      category.value = option.value;
      filterTrigger.querySelector("span").textContent = option.textContent;
      for (const item of filterMenu.children) item.setAttribute("aria-pressed", String(item === button));
      closeFilter();
      render();
    };
    filterMenu.append(button);
  }
  filterTrigger.onclick = () => {
    filterMenu.hidden = !filterMenu.hidden;
    filterTrigger.setAttribute("aria-expanded", String(!filterMenu.hidden));
  };
  document.addEventListener("pointerdown", event => { if (!filter.contains(event.target)) closeFilter(); });
  filter.addEventListener("keydown", event => { if (event.key === "Escape") { closeFilter(); filterTrigger.focus(); } });
  let games = [];
  let loading;
  let loaded = false;
  let provider = "ottaplay";
  let kyroOrigin;
  let kyroPrivate = false;
  let kyroLauncherUrl = null;
  let configLoaded = false;
  const launchDialog = document.createElement("dialog");
  launchDialog.className = "kyro-launch-dialog";
  launchDialog.innerHTML = `<h2>Open in Kyro</h2><p class="kyro-launch-description"></p>
    <div><button type="button" class="kyro-cancel">Cancel</button><a class="kyro-native" target="_blank" rel="noopener noreferrer">Open in browser</a><button type="button" class="kyro-open">Open in proxy</button></div>`;
  page.append(launchDialog);
  launchDialog.querySelector(".kyro-cancel").onclick = () => launchDialog.close();
  let selectedGame;
  launchDialog.querySelector(".kyro-open").onclick = () => {
    launchDialog.close();
    if (selectedGame?.provider === "ottaplay") {
      launch({ name: "Ottaplay", url: "https://www.ottaplay.com/#/platform/cloudgame" });
    }
  };
  const sessionOverlay = document.createElement("div");
  sessionOverlay.className = "kyro-session";
  sessionOverlay.hidden = true;
  sessionOverlay.setAttribute("role", "dialog");
  sessionOverlay.setAttribute("aria-modal", "true");
  sessionOverlay.setAttribute("aria-label", "Kyro game session");
  sessionOverlay.innerHTML = `<iframe class="kyro-session-frame" title="Kyro game" allow="autoplay; fullscreen; gamepad; microphone; camera"></iframe>
    <div class="kyro-session-screen">
      <div class="kyro-session-spinner" aria-hidden="true"></div>
      <h2 class="kyro-session-title"></h2>
      <p class="kyro-session-text"></p>
      <div class="kyro-session-actions">
        <button type="button" class="kyro-session-retry" hidden>Try again</button>
        <button type="button" class="kyro-session-close">Cancel</button>
      </div>
    </div>`;
  document.body.append(sessionOverlay);
  const sessionFrame = sessionOverlay.querySelector(".kyro-session-frame");
  const sessionScreen = sessionOverlay.querySelector(".kyro-session-screen");
  const sessionTitle = sessionOverlay.querySelector(".kyro-session-title");
  const sessionText = sessionOverlay.querySelector(".kyro-session-text");
  const sessionSpinner = sessionOverlay.querySelector(".kyro-session-spinner");
  const sessionRetry = sessionOverlay.querySelector(".kyro-session-retry");
  const sessionClose = sessionOverlay.querySelector(".kyro-session-close");
  let kyroSession = null;
  let lastKyroGame = null;
  function kyroScreen(title, text, { error = false, retry = false } = {}) {
    sessionScreen.hidden = false;
    sessionTitle.textContent = title || "";
    sessionText.textContent = text || "";
    sessionSpinner.hidden = error;
    sessionRetry.hidden = !retry;
    sessionClose.textContent = error ? "Close" : "Cancel";
  }
  function stopKyroFrame() {
    try { sessionFrame.contentWindow?.postMessage({ source: "polestar", type: "quit" }, "*"); } catch {}
    try { sessionFrame.src = "about:blank"; } catch {}
  }
  function closeKyroSession() {
    if (kyroSession) clearTimeout(kyroSession.timeout);
    kyroSession = null;
    sessionOverlay.hidden = true;
    sessionOverlay.classList.remove("live");
    stopKyroFrame();
  }
  function startKyroSession(game) {
    if (!kyroLauncherUrl) return false;
    if (kyroSession) stopKyroFrame();
    lastKyroGame = game;
    const url = new URL(kyroLauncherUrl, location.origin);
    url.searchParams.set("game", String(game.id));
    kyroSession = { game, live: false, timeout: null };
    const session = kyroSession;
    session.timeout = setTimeout(() => {
      if (kyroSession !== session || session.live) return;
      kyroScreen("Could not start the game.", "The Kyro launcher did not respond. Check the Kyro service and try again.", { error: true, retry: true });
    }, 45000);
    sessionOverlay.hidden = false;
    sessionOverlay.classList.remove("live");
    kyroScreen("Starting " + game.name, "Creating a new Ottaplay account... This can take up to a minute.");
    sessionFrame.src = url.href;
    return true;
  }
  sessionClose.onclick = () => closeKyroSession();
  sessionRetry.onclick = () => { if (lastKyroGame) startKyroSession(lastKyroGame); };
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== "kyro-launcher" || !kyroSession) return;
    if (event.source !== sessionFrame.contentWindow) return;
    clearTimeout(kyroSession.timeout);
    if (data.type === "status") {
      if (kyroSession.live) return;
      const name = kyroSession.game.name;
      if (data.status === "creating_account") kyroScreen("Starting " + name, "Creating a new Ottaplay account... This can take up to a minute.");
      else if (data.status === "account_ready") kyroScreen("Starting " + name, "Account ready. Requesting the game slot...");
      else if (data.status === "requesting_game") kyroScreen("Starting " + name, "Requesting the game...");
      else if (data.status === "queue") kyroScreen("Waiting for a game slot", "Queue position " + (data.queue_pos != null ? data.queue_pos : "...") + ". The 20 minute timer starts when the stream opens.");
      else if (data.status === "finished_queue") kyroScreen("Starting " + name, "Slot ready. Opening the stream...");
    } else if (data.type === "live") {
      kyroSession.live = true;
      sessionOverlay.classList.add("live");
      sessionScreen.hidden = true;
    } else if (data.type === "error") {
      if (kyroSession.live) return;
      kyroScreen(data.title || "Could not start the game.", data.text || data.message || "Try again.", { error: true, retry: true });
    } else if (data.type === "ended") {
      if (!kyroSession.live) kyroScreen(data.title || "Session ended.", data.text || "The game session ended.", { error: true, retry: true });
    } else if (data.type === "closed") {
      closeKyroSession();
    }
  });
  async function loadConfig() {
    if (configLoaded) return;
    try {
      const response = await fetch("/api/config", { signal: AbortSignal.timeout(6000) });
      if (response.ok) {
        const config = await response.json();
        if (config.kyroEnabled || config.kyroCloudUrl) {
          kyroOrigin = config.kyroCloudUrl ? new URL(config.kyroCloudUrl).origin : null;
          kyroPrivate = Boolean(config.kyroPrivate) && !kyroOrigin;
          kyroLauncherUrl = kyroOrigin
            ? kyroOrigin + "/kyro/launcher.html"
            : config.kyroLauncherUrl ? new URL(config.kyroLauncherUrl, location.origin).href : null;
          const option = providerSelect.querySelector('[value="kyro"]');
          option.hidden = false;
          option.disabled = false;
        }
      }
      configLoaded = true;
    } catch {}
  }
  const imageUrls = new Map();
  const pendingCovers = new Map();
  const coverQueue = [];
  let activeCovers = 0;
  let visibleCount = 0;
  let matches = [];
  const more = document.createElement("div");
  more.className = "cloud-more";
  more.hidden = true;
  page.append(more);
  function pumpCovers() {
    while (activeCovers < 6 && coverQueue.length) {
      const { image, url } = coverQueue.shift();
      if (!image.isConnected) continue;
      if (imageUrls.has(url)) { image.src = imageUrls.get(url); continue; }
      if (pendingCovers.has(url)) {
        void pendingCovers.get(url).then(() => {
          if (image.isConnected && imageUrls.has(url)) image.src = imageUrls.get(url);
        });
        continue;
      }
      activeCovers++;
      const task = (url.startsWith("/api/kyro/cover/") ? fetch(url, { signal: AbortSignal.timeout(15000) }) : request(url)).then(response => {
        if (!response.ok) throw new Error("Cover unavailable");
        return response.blob();
      }).then(blob => {
        const objectUrl = URL.createObjectURL(blob);
        imageUrls.set(url, objectUrl);
        if (image.isConnected) image.src = objectUrl;
      }).catch(() => image.remove()).finally(() => {
        pendingCovers.delete(url);
        activeCovers--;
        pumpCovers();
      });
      pendingCovers.set(url, task);
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const image = entry.target;
      const url = image.dataset.source;
      if (!url) { image.remove(); continue; }
      coverQueue.push({ image, url });
    }
    pumpCovers();
  }, { rootMargin: "180px" });
  function appendBatch() {
    const batch = matches.slice(visibleCount, visibleCount + 72);
    visibleCount += batch.length;
    const fragment = document.createDocumentFragment();
    for (const game of batch) {
      const card = document.createElement("article");
      card.className = "cloud-card";
      const play = document.createElement("button");
      play.className = "cloud-play";
      play.type = "button";
      play.setAttribute("aria-label", "Play " + game.name);
      play.title = game.name;
      const placeholder = document.createElement("span");
      placeholder.className = "cloud-cover-placeholder";
      placeholder.append(icon("gamepad"));
      const image = document.createElement("img");
      image.alt = "";
      image.decoding = "async";
      if (game.cover) image.dataset.source = game.cover;
      image.onerror = () => image.remove();
      const label = document.createElement("span");
      label.className = "cloud-game-name";
      label.textContent = game.name;
      const launchIcon = document.createElement("span");
      launchIcon.className = "cloud-launch-icon";
      launchIcon.append(icon("play"));
      play.append(placeholder, image, label, launchIcon);
      play.onclick = () => {
        if (game.provider === "ottaplay") {
          selectedGame = game;
          const native = launchDialog.querySelector(".kyro-native");
          launchDialog.querySelector("h2").textContent = "Open in Ottaplay";
          native.hidden = false;
          native.href = "https://www.ottaplay.com/#/platform/cloudgame";
          native.onclick = () => launchDialog.close();
          launchDialog.querySelector(".kyro-open").hidden = false;
          launchDialog.querySelector(".kyro-launch-description").textContent =
            `Find “${game.name}” on Ottaplay. Sign in there to check availability and start your session.`;
          launchDialog.showModal();
          return;
        }
        if (game.provider === "kyro") {
          if (game.launchUrl) { launch({ name: game.name, url: game.launchUrl }); return; }
          if (startKyroSession(game)) return;
          selectedGame = game;
          launchDialog.querySelector("h2").textContent = "Open in Kyro";
          launchDialog.querySelector(".kyro-native").hidden = true;
          launchDialog.querySelector(".kyro-open").hidden = true;
          launchDialog.querySelector(".kyro-launch-description").textContent =
            "This Kyro service has no launcher URL configured. Ask the deployment operator to check the Kyro service.";
          launchDialog.showModal();
        } else launch(game);
      };
      card.append(play);
      fragment.append(card);
      observer.observe(image);
    }
    grid.append(fragment);
    more.hidden = visibleCount >= matches.length;
    onRender();
  }
  const batchObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting) && !more.hidden) appendBatch();
  }, { rootMargin: "400px" });
  batchObserver.observe(more);
  function render() {
    observer.disconnect();
    coverQueue.length = 0;
    grid.replaceChildren();
    visibleCount = 0;
    const query = search.value.trim().toLowerCase();
    matches = games.filter(game => {
      const mobile = ["tertiary", "quaternary"].includes(game.provider);
      return [game.name, ...(game.labels || [])].join(" ").toLowerCase().includes(query) &&
        (category.value === "all" || (category.value === "mobile" ? mobile : !mobile));
    });
    page.querySelector(".cloud-count").textContent = loaded ? `${matches.length} games` : "";
    if (loaded) {
      state.replaceChildren();
      state.textContent = matches.length ? "" : "No matching games. Try another search or category.";
      state.hidden = matches.length > 0;
    }
    appendBatch();
  }
  async function load() {
    if (loaded || loading) return loading;
    state.hidden = false;
    state.textContent = "Loading games…";
    search.disabled = true;
    filterTrigger.disabled = true;
    grid.replaceChildren();
    for (let index = 0; index < 18; index++) {
      const skeleton = document.createElement("div");
      skeleton.className = "cloud-skeleton";
      skeleton.setAttribute("aria-hidden", "true");
      grid.append(skeleton);
    }
    page.setAttribute("aria-busy", "true");
    loading = (async () => {
      try {
        await loadConfig();
        providerSelect.disabled = true;
        const response = provider === "ottaplay"
          ? await fetch("/api/ottaplay/games", { signal: AbortSignal.timeout(90000) })
          : provider === "kyro" && kyroPrivate
          ? await fetch("/api/kyro/games", { signal: AbortSignal.timeout(20000) })
          : await request(provider === "kyro" ? kyroOrigin + "/otta/v1/games" : "https://astra-education.top/api/cg/games");
        if (!response.ok) throw new Error("The game provider is unavailable.");
        const data = await response.json();
        if (!Array.isArray(data.games) || (provider === "astra" && !data.ok)) throw new Error("The game provider returned an invalid catalog.");
        const seen = new Set();
        if (provider === "ottaplay") {
          games = data.games.filter(game => game.id && typeof game.name === "string")
            .map(game => ({ ...game, provider: "ottaplay" }));
          loaded = true;
          render();
          return;
        }
        if (provider === "kyro") {
          games = data.games.flatMap(game => {
            if (!game.id || typeof game.name !== "string" || seen.has(game.id)) return [];
            if (kyroPrivate) {
              seen.add(game.id);
              return [{ id: game.id, name: game.name, provider: "kyro", cover: game.cover, launchUrl: game.launchUrl }];
            }
            let cover;
            try {
              if (game.img || game.icon) {
                cover = new URL(game.img || game.icon, kyroOrigin);
                if (cover.protocol !== "https:" || cover.username || cover.password) cover = null;
              }
            } catch { cover = null; }
            seen.add(game.id);
            return [{ id: game.id, name: game.name, provider: "kyro", cover: cover?.href }];
          });
          loaded = true;
          render();
          return;
        }
        games = data.games.flatMap(game => {
          if (!game.embedId || !/^[a-z0-9_-]+$/i.test(game.embedId) || typeof game.gameName !== "string" || seen.has(game.gameId)) return [];
          const cover = new URL(game.logo || "/astra-logo.png", "https://astra-education.top");
          if (cover.origin !== "https://astra-education.top") return [];
          seen.add(game.gameId);
          return [{
            id: game.gameId,
            name: game.gameName,
            provider: game.provider,
            cover: cover.href,
            url: "https://astra-education.top/embed/astra/" + encodeURIComponent(game.embedId)
          }];
        });
        loaded = true;
        render();
      } catch (error) {
        grid.replaceChildren();
        more.hidden = true;
        state.replaceChildren();
        const message = document.createElement("p");
        message.textContent = error.message || "Cloud could not connect. Check the proxy connection and retry.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry connection";
        retry.onclick = () => { void load(); };
        state.append(message, retry);
      } finally {
        loading = null;
        providerSelect.disabled = false;
        search.disabled = false;
        filterTrigger.disabled = false;
        page.setAttribute("aria-busy", "false");
      }
    })();
    return loading;
  }
  search.addEventListener("input", render);
  category.addEventListener("change", render);
  providerSelect.addEventListener("change", () => {
    provider = providerSelect.value;
    loaded = false;
    games = [];
    search.value = "";
    category.value = "all";
    filterTrigger.querySelector("span").textContent = "All games";
    [...filterMenu.children].forEach((item, index) => item.setAttribute("aria-pressed", String(index === 0)));
    closeFilter();
    void load();
  });
  return { page, load };
}
