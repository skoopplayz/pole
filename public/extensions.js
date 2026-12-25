const INSTALL_LABEL = "Install";
const normalizeName = (value) => String(value || "").trim().toLowerCase();

function formatUsers(count) {
  const value = Number(count);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value >= 1e9) return `${(value / 1e9).toFixed(1).replace(/\.0$/, "")}B users`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1).replace(/\.0$/, "")}M users`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(0)}K users`;
  return `${value} users`;
}

function iconFallback(name) {
  const span = document.createElement("span");
  span.className = "extensions-icon-fallback";
  span.textContent = String(name || "?").trim().charAt(0).toUpperCase() || "?";
  return span;
}

export function createExtensionsPage({ getInstalled, onInstall, onToggle, onUninstall, icon, onRender }) {
  const page = document.createElement("section");
  page.className = "extensions-page";
  page.innerHTML = `<header class="extensions-head">
      <div>
        <h1>Extensions</h1>
        <p>Search the Chrome Web Store and install extensions into Polestar. Extensions run on proxied sites through Sapphire.</p>
      </div>
    </header>
    <form class="extensions-search-form" role="search" autocomplete="off">
      <span class="extensions-search-icon" aria-hidden="true"></span>
      <input type="search" placeholder="Search the Chrome Web Store" aria-label="Search the Chrome Web Store" spellcheck="false">
      <button type="submit">Search</button>
    </form>
    <p class="extensions-status" role="status"></p>
    <section class="extensions-section" aria-labelledby="extensions-installed-title">
      <div class="extensions-section-head"><h2 id="extensions-installed-title">Installed</h2></div>
      <div class="extensions-installed"></div>
    </section>
    <section class="extensions-section" aria-labelledby="extensions-results-title">
      <div class="extensions-section-head"><h2 id="extensions-results-title" class="extensions-results-title">Chrome Web Store</h2></div>
      <div class="extensions-grid"></div>
    </section>`;
  page.querySelector(".extensions-search-icon").append(icon("search"));
  const form = page.querySelector(".extensions-search-form");
  const input = page.querySelector("input");
  const status = page.querySelector(".extensions-status");
  const installedList = page.querySelector(".extensions-installed");
  const resultsTitle = page.querySelector(".extensions-results-title");
  const grid = page.querySelector(".extensions-grid");
  const state = { results: [], pending: new Set(), searchId: 0, loadedForYou: false };

  function setStatus(text) {
    status.textContent = text || "";
  }

  function makeIcon(src, name, className) {
    if (!src) return iconFallback(name);
    const image = document.createElement("img");
    image.className = className;
    image.alt = "";
    image.loading = "lazy";
    image.src = src;
    image.addEventListener("error", () => image.replaceWith(iconFallback(name)), { once: true });
    return image;
  }

  function renderInstalled() {
    installedList.replaceChildren();
    const installed = getInstalled();
    if (!installed.length) {
      const empty = document.createElement("p");
      empty.className = "extensions-empty";
      empty.textContent = "No extensions installed yet. Search the Chrome Web Store above.";
      installedList.append(empty);
      return;
    }
    for (const extension of installed) {
      const row = document.createElement("div");
      row.className = "extensions-item";
      row.append(makeIcon(extension.iconUrl, extension.name, "extensions-item-icon"));
      const copy = document.createElement("div");
      copy.className = "extensions-item-copy";
      const name = document.createElement("strong");
      name.textContent = extension.name;
      const detail = document.createElement("small");
      detail.textContent = [extension.version ? `v${extension.version}` : "", extension.description || ""].filter(Boolean).join(" · ");
      copy.append(name, detail);
      const actions = document.createElement("div");
      actions.className = "extensions-item-actions";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "secondary-button";
      toggle.textContent = extension.enabled ? "Disable" : "Enable";
      toggle.onclick = async () => {
        toggle.disabled = true;
        try {
          await onToggle(extension);
          setStatus(`${extension.name} ${extension.enabled ? "disabled" : "enabled"}.`);
          refresh();
        } catch (error) {
          setStatus(error.message || "Could not change the extension.");
          toggle.disabled = false;
        }
      };
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger-button extensions-remove";
      remove.textContent = "Remove";
      remove.onclick = async () => {
        if (!confirm(`Remove ${extension.name}?`)) return;
        remove.disabled = true;
        try {
          await onUninstall(extension);
          setStatus(`${extension.name} removed.`);
          refresh();
        } catch (error) {
          setStatus(error.message || "Could not remove the extension.");
          remove.disabled = false;
        }
      };
      actions.append(toggle, remove);
      row.append(copy, actions);
      installedList.append(row);
    }
  }

  function renderResults() {
    grid.replaceChildren();
    if (!state.results.length) {
      grid.hidden = true;
      return;
    }
    grid.hidden = false;
    const installedListNow = getInstalled();
    const installedIds = new Set(installedListNow.map((extension) => extension.id));
    const installedNames = new Set(installedListNow.map((extension) => normalizeName(extension.name)));
    for (const item of state.results) {
      const card = document.createElement("article");
      card.className = "extensions-card";
      card.append(makeIcon(item.icon, item.name, "extensions-card-icon"));
      const body = document.createElement("div");
      body.className = "extensions-card-body";
      const head = document.createElement("div");
      head.className = "extensions-card-head";
      const name = document.createElement("strong");
      name.textContent = item.name;
      name.title = item.name;
      head.append(name);
      const description = document.createElement("p");
      description.textContent = item.description || "";
      const footer = document.createElement("div");
      footer.className = "extensions-card-foot";
      const meta = document.createElement("span");
      meta.className = "extensions-card-meta";
      const rating = Number.isFinite(item.rating) && item.rating > 0 ? `★ ${item.rating.toFixed(1)}` : "";
      meta.textContent = [rating, formatUsers(item.users)].filter(Boolean).join(" · ");
      const button = document.createElement("button");
      button.type = "button";
      const installing = state.pending.has(item.id);
      const installed = installedIds.has(item.id) || installedNames.has(normalizeName(item.name));
      button.className = installed ? "secondary-button" : "primary-button";
      button.disabled = installing || installed;
      button.textContent = installing ? "Installing…" : installed ? "Installed" : INSTALL_LABEL;
      button.onclick = async () => {
        if (state.pending.has(item.id)) return;
        state.pending.add(item.id);
        renderResults();
        setStatus(`Installing ${item.name}…`);
        try {
          await onInstall(item);
          setStatus(`${item.name} installed. Reload open sites to apply it.`);
        } catch (error) {
          setStatus(error.message || "Install failed.");
        } finally {
          state.pending.delete(item.id);
          refresh();
        }
      };
      footer.append(meta, button);
      body.append(head, description, footer);
      card.append(body);
      grid.append(card);
    }
  }

  function refresh() {
    renderInstalled();
    if (state.results.length) renderResults();
  }

  async function search(query) {
    const value = String(query || "").trim();
    if (!value) {
      input.focus();
      return;
    }
    const current = ++state.searchId;
    state.results = [];
    renderResults();
    resultsTitle.textContent = `Results for “${value}”`;
    setStatus("Searching the Chrome Web Store…");
    try {
      const response = await fetch(`/api/webstore/search?q=${encodeURIComponent(value)}`, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) {
        let message = "The Chrome Web Store search failed. Try again.";
        try { const data = await response.json(); if (data && data.error) message = data.error; } catch {}
        throw new Error(message);
      }
      const data = await response.json();
      if (current !== state.searchId) return;
      state.results = Array.isArray(data.results) ? data.results : [];
      setStatus(state.results.length ? `${state.results.length} result${state.results.length === 1 ? "" : "s"} for “${value}”.` : `No extensions found for “${value}”.`);
      renderResults();
    } catch (error) {
      if (current !== state.searchId) return;
      setStatus(error.message || "The Chrome Web Store search failed. Try again.");
    }
  }

  async function loadForYou() {
    if (state.loadedForYou) return;
    state.loadedForYou = true;
    const current = ++state.searchId;
    resultsTitle.textContent = "For You";
    if (state.results.length) { renderResults(); return; }
    setStatus("Loading extensions…");
    try {
      const response = await fetch("/api/webstore/foryou", { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error("The Chrome Web Store is unavailable. Search for an extension above.");
      const data = await response.json();
      if (current !== state.searchId) return;
      state.results = Array.isArray(data.results) ? data.results.slice(0, 12) : [];
      setStatus(state.results.length ? "" : "No extensions found. Search the Chrome Web Store above.");
      renderResults();
    } catch (error) {
      if (current !== state.searchId) return;
      state.results = [];
      renderResults();
      setStatus(error.message || "The Chrome Web Store is unavailable. Search for an extension above.");
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void search(input.value);
  });
  let typingTimer = 0;
  input.addEventListener("input", () => {
    clearTimeout(typingTimer);
    const value = input.value.trim();
    if (!value) {
      typingTimer = setTimeout(() => {
        if (input.value.trim()) return;
        state.searchId += 1;
        state.results = [];
        state.loadedForYou = false;
        renderResults();
        void loadForYou();
      }, 220);
      return;
    }
    typingTimer = setTimeout(() => {
      if (input.value.trim() === value) void search(value);
    }, 320);
  });

  refresh();
  void loadForYou();
  onRender();
  return { page, load: () => { refresh(); void loadForYou(); }, refresh, search, loadForYou };
}
