export function createCloudPage({ request, launch, icon, onRender, startKyro }) {
  const page = document.createElement("section");
  page.className = "cloud-page";
  page.innerHTML = `<header class="cloud-toolbar">
    <div class="cloud-search" role="search"><span class="cloud-search-icon"></span><input type="search" placeholder="Search games…" aria-label="Search cloud games" autocomplete="off"><button class="cloud-search-clear" type="button" aria-label="Clear search" hidden></button></div>
    <div class="cloud-provider">
      <button class="cloud-provider-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Cloud provider"><img class="cloud-provider-logo" alt="Ottaplay logo" src="/ottaplay-logo.png"><span>Ottaplay</span></button>
      <div class="cloud-provider-menu" role="listbox" hidden></div>
    </div>
    <div class="cloud-filter"><button class="cloud-filter-trigger" type="button" aria-expanded="false"><span>All games</span></button>
      <div class="cloud-filter-menu" hidden></div>
      <select class="cloud-category" aria-label="Game category" hidden><option value="all">All games</option><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select>
    </div>
    <span class="cloud-count"></span>
  </header>
  <div class="cloud-state"></div>
  <div class="cloud-grid"></div>`;
  page.querySelector(".cloud-search-icon").append(icon("search"));
  const grid = page.querySelector(".cloud-grid");
  const state = page.querySelector(".cloud-state");
  const search = page.querySelector("input");
  const clearSearch = page.querySelector(".cloud-search-clear");
  clearSearch.append(icon("x"));
  const category = page.querySelector(".cloud-category");
  const providerControl = page.querySelector(".cloud-provider");
  const providerTrigger = providerControl.querySelector(".cloud-provider-trigger");
  const providerLogo = providerTrigger.querySelector("img");
  const providerLabel = providerTrigger.querySelector("span");
  providerTrigger.append(icon("chevron-down"));
  const providerMenu = providerControl.querySelector(".cloud-provider-menu");
  const PROVIDERS = [
    { value: "ottaplay", name: "Ottaplay", logo: "/ottaplay-logo.png" },
    { value: "astra", name: "Astra", logo: "/astra-logo.png" },
    { value: "wasmrip", name: "wasm.rip", logo: "/wasmrip-logo.svg" },
    { value: "gmshelf", name: "gmshelf", logo: "/gmshelf-logo.svg" }
  ];
  const CATALOG_ENDPOINTS = { ottaplay: "/api/ottaplay/games", wasmrip: "/api/catalogs/wasmrip", gmshelf: "/api/catalogs/gmshelf" };
  for (const entry of PROVIDERS) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = entry.value;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(entry.value === "ottaplay"));
    const image = document.createElement("img");
    image.className = "cloud-provider-logo";
    image.src = entry.logo;
    image.alt = "";
    const label = document.createElement("span");
    label.textContent = entry.name;
    button.append(image, label, icon("check"));
    button.onclick = () => { setProvider(entry.value); closeProvider(); };
    providerMenu.append(button);
  }
  function closeProvider() {
    providerMenu.hidden = true;
    providerTrigger.setAttribute("aria-expanded", "false");
  }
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
  function setProvider(value, reload = true) {
    const entry = PROVIDERS.find((item) => item.value === value) || PROVIDERS[0];
    const changed = provider !== entry.value;
    provider = entry.value;
    providerLabel.textContent = entry.name;
    providerLogo.src = entry.logo;
    providerLogo.alt = entry.name + " logo";
    for (const item of providerMenu.children) item.setAttribute("aria-selected", String(item.dataset.value === provider));
    if (!reload || !changed) return;
    loaded = false;
    games = [];
    search.value = "";
    category.value = "all";
    filterTrigger.querySelector("span").textContent = "All games";
    [...filterMenu.children].forEach((item, index) => item.setAttribute("aria-pressed", String(index === 0)));
    closeFilter();
    void load();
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
  function failCover(image) {
    const card = image.closest(".cloud-card");
    if (card) card.classList.add("is-fallback");
    image.remove();
  }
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
      const COVER_CACHE = "polestar-covers-v1";
      const readCachedCover = async () => {
        if (!("caches" in window)) return null;
        try { const cache = await caches.open(COVER_CACHE); const hit = await cache.match(url); return hit ? await hit.blob() : null; } catch { return null; }
      };
      const saveCachedCover = async (blob) => {
        if (!("caches" in window)) return;
        try {
          const cache = await caches.open(COVER_CACHE);
          await cache.put(url, new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg" } }));
          const keys = await cache.keys();
          if (keys.length > 450) for (const key of keys.slice(0, keys.length - 400)) await cache.delete(key);
        } catch {}
      };
      const task = readCachedCover().then(async cached => {
        if (cached) return cached;
        const response = url.startsWith("/api/kyro/cover/") || url.startsWith("/") ? await fetch(url, { signal: AbortSignal.timeout(15000) }) : await request(url);
        if (!response.ok) throw new Error("Cover unavailable");
        const blob = await response.blob();
        void saveCachedCover(blob);
        return blob;
      }).then(blob => {
        const objectUrl = URL.createObjectURL(blob);
        imageUrls.set(url, objectUrl);
        if (image.isConnected) image.src = objectUrl;
      }).catch(() => failCover(image)).finally(() => {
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
      if (!url) { failCover(image); continue; }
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
      image.addEventListener("load", () => image.classList.add("is-loaded"));
      if (game.cover) image.dataset.source = game.cover;
      image.onerror = () => failCover(image);
      const label = document.createElement("span");
      label.className = "cloud-game-name";
      label.textContent = game.name;
      const launchIcon = document.createElement("span");
      launchIcon.className = "cloud-launch-icon";
      launchIcon.append(icon("play"));
      play.append(placeholder, image, label, launchIcon);
      play.onclick = () => {
        if (game.provider === "ottaplay" && typeof startKyro === "function") { startKyro(game); return; }
        launch(game);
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
    clearSearch.hidden = !search.value;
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
        providerTrigger.disabled = true;
        const response = CATALOG_ENDPOINTS[provider]
          ? await fetch(CATALOG_ENDPOINTS[provider], { signal: AbortSignal.timeout(90000) })
          : await request("https://astra-education.top/api/cg/games");
        if (!response.ok) throw new Error("The game provider is unavailable.");
        const data = await response.json();
        if (!Array.isArray(data.games) || (provider === "astra" && !data.ok)) throw new Error("The game provider returned an invalid catalog.");
        const seen = new Set();
        if (CATALOG_ENDPOINTS[provider]) {
          games = data.games.filter(game => game.id && typeof game.name === "string")
            .map(game => ({ ...game, provider }));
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
        message.textContent = "Cloud could not connect. Try again.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry connection";
        retry.onclick = () => { void load(); };
        state.append(message, retry);
      } finally {
        loading = null;
        providerTrigger.disabled = false;
        search.disabled = false;
        filterTrigger.disabled = false;
        page.setAttribute("aria-busy", "false");
      }
    })();
    return loading;
  }
  search.addEventListener("input", render);
  clearSearch.onclick = () => { search.value = ""; render(); search.focus(); };
  category.addEventListener("change", render);
  providerTrigger.onclick = () => {
    providerMenu.hidden = !providerMenu.hidden;
    providerTrigger.setAttribute("aria-expanded", String(!providerMenu.hidden));
  };
  document.addEventListener("pointerdown", event => { if (!providerControl.contains(event.target)) closeProvider(); });
  providerControl.addEventListener("keydown", event => { if (event.key === "Escape") { closeProvider(); providerTrigger.focus(); } });
  setProvider("ottaplay", false);
  return { page, load };
}
