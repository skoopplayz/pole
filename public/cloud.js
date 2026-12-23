export function createCloudPage({ request, launch, icon, onRender }) {
  const page = document.createElement("section");
  page.className = "cloud-page";
  page.innerHTML = `<header class="cloud-toolbar">
    <label class="cloud-search"><span class="cloud-search-icon"></span><input type="search" placeholder="Search games…" aria-label="Search cloud games" autocomplete="off"></label>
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
  const category = page.querySelector("select");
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
      const task = request(url).then(response => {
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
      image.dataset.source = game.cover;
      image.onerror = () => image.remove();
      const label = document.createElement("span");
      label.className = "cloud-game-name";
      label.textContent = game.name;
      const launchIcon = document.createElement("span");
      launchIcon.className = "cloud-launch-icon";
      launchIcon.append(icon("play"));
      play.append(placeholder, image, label, launchIcon);
      play.onclick = () => launch(game);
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
      return game.name.toLowerCase().includes(query) &&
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
        const response = await request("https://astra-education.top/api/cg/games");
        if (!response.ok) throw new Error("The game provider is unavailable.");
        const data = await response.json();
        if (!data.ok || !Array.isArray(data.games)) throw new Error("The game provider returned an invalid catalog.");
        const seen = new Set();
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
        page.setAttribute("aria-busy", "false");
      }
    })();
    return loading;
  }
  search.addEventListener("input", render);
  category.addEventListener("change", render);
  return { page, load };
}
