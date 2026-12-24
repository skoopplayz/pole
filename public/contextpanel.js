// Right-click panel for web pages inside Polestar tabs and same-origin frames
// inside them. Polestar pages (start, AI, Cloud, Roblox, extensions, settings)
// and the browser chrome keep the normal browser menu.
const PANEL_ID = "polestar-context-panel";

function cleanText(value, max = 160) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function isEditable(element) {
  return Boolean(element && (element.matches("input, textarea, [contenteditable='true'], [contenteditable='']") || element.isContentEditable));
}

// Elements from a proxied frame belong to another realm, so instanceof fails.
function isElement(node) {
  return Boolean(node && typeof node === "object" && typeof node.closest === "function" && typeof node.getAttribute === "function");
}

function selectedText(doc) {
  try { return cleanText(doc?.getSelection?.().toString() || "", 100000); } catch { return ""; }
}

export function initContextPanel({ actions, onRender }) {
  let panel = null;

  const close = () => {
    if (!panel) return;
    panel.remove();
    panel = null;
  };

  function divider() {
    const line = document.createElement("div");
    line.className = "context-menu-divider";
    return line;
  }

  function build({ x, y, title, subtitle, favicon, items }) {
    close();
    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.className = "tab-context-menu site-context-panel";
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", title || "Page options");
    if (title) {
      const head = document.createElement("div");
      head.className = "context-menu-head";
      const art = document.createElement("span");
      art.className = "context-menu-favicon";
      if (favicon instanceof Node) art.append(favicon);
      else if (typeof favicon === "string") art.innerHTML = `<i data-lucide="${favicon}"></i>`;
      else art.innerHTML = '<i data-lucide="world"></i>';
      const meta = document.createElement("span");
      meta.className = "context-menu-meta";
      const strong = document.createElement("strong");
      strong.textContent = title;
      meta.append(strong);
      if (subtitle) {
        const small = document.createElement("small");
        small.textContent = subtitle;
        meta.append(small);
      }
      head.append(art, meta);
      panel.append(head);
    }
    for (const item of items) {
      if (item === "divider") { panel.append(divider()); continue; }
      if (item.hidden) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      if (item.danger) button.classList.add("danger");
      button.disabled = Boolean(item.disabled);
      const holder = document.createElement("span");
      holder.className = "context-menu-icon";
      holder.innerHTML = `<i data-lucide="${item.icon || "chevron-right"}"></i>`;
      const label = document.createElement("span");
      label.className = "context-menu-label";
      label.textContent = item.label;
      button.append(holder, label);
      if (item.hint) {
        const hint = document.createElement("span");
        hint.className = "context-menu-hint";
        hint.textContent = item.hint;
        button.append(hint);
      }
      button.onclick = () => {
        const run = item.action;
        close();
        if (run) run();
      };
      panel.append(button);
    }
    panel.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...panel.querySelectorAll("button:not(:disabled)")];
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    });
    document.body.append(panel);
    panel.style.left = `${Math.max(8, Math.min(x, innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(y, innerHeight - panel.offsetHeight - 8))}px`;
    onRender?.();
    panel.querySelector("button:not(:disabled)")?.focus();
  }

  function menuFor({ tab, link, selection, address }) {
    const items = [];
    const linkUrl = link?.href || "";
    const linkLabel = link ? cleanText(link.dataset?.title || link.getAttribute("title") || link.textContent || linkUrl, 44) : "";
    if (link && /^https?:/i.test(linkUrl)) {
      items.push(
        { icon: "plus", label: "Open link in new tab", hint: linkLabel, action: () => actions.openTab(linkUrl) },
        { icon: "copy", label: "Copy link address", action: () => actions.copy(linkUrl, "Link address copied.") }
      );
    }
    if (selection) {
      if (items.length) items.push("divider");
      items.push(
        { icon: "copy", label: `Copy “${cleanText(selection, 24)}”`, action: () => actions.copy(selection, "Copied to clipboard.") },
        { icon: "search", label: "Search for this text", action: () => actions.openTab(actions.searchUrl(selection)) }
      );
    }
    if (items.length) items.push("divider");
    items.push(
      { icon: "arrow-left", label: "Back", action: () => actions.back(), disabled: actions.canGoBack ? !actions.canGoBack() : false },
      { icon: "arrow-right", label: "Forward", action: () => actions.forward(), disabled: actions.canGoForward ? !actions.canGoForward() : false },
      { icon: "refresh", label: "Reload page", action: () => actions.reload() },
      "divider"
    );
    if (address && /^https?:/i.test(address)) {
      items.push(
        { icon: "star", label: actions.isFavorite?.(tab) ? "Remove from favorites" : "Favorite page", action: () => actions.favorite(), disabled: !actions.canFavorite?.(tab) },
        { icon: "copy", label: "Copy page address", action: () => actions.copy(address, "Page address copied.") },
        "divider"
      );
    }
    items.push({ icon: "sparkles", label: "Ask AI", action: () => actions.askAi(selection || "") });
    return items;
  }

  function targetInfo(target) {
    if (!isElement(target)) return { link: null, editable: false };
    const link = target.closest("a[href]");
    const field = target.closest("input, textarea, [contenteditable='true'], [contenteditable='']");
    return { link: link || null, editable: isEditable(field) || isEditable(target) };
  }

  // Right-clicks inside same-origin frames (proxied pages) do not reach this
  // document. Listen in each web page frame and open the panel there.
  const attachedDocs = new WeakSet();
  function isWebFrame(iframe) {
    try {
      const owner = iframe.ownerDocument;
      return owner === document ? Boolean(iframe.closest("#frames")) : attachedDocs.has(owner);
    } catch { return false; }
  }
  function attachFrameDocument(iframe) {
    if (!iframe || !isWebFrame(iframe)) return;
    let source = "";
    try { source = iframe.getAttribute("src") || ""; } catch {}
    if (source.includes("/blox/")) return;
    let doc = null;
    try { doc = iframe.contentDocument; } catch { return; }
    if (!doc?.documentElement || attachedDocs.has(doc)) return;
    attachedDocs.add(doc);
    doc.addEventListener("pointerdown", () => { if (panel) close(); }, true);
    doc.addEventListener("contextmenu", (event) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (!isElement(target) || target.closest(`#${PANEL_ID}`)) return;
      const info = targetInfo(target);
      // Text fields keep the native menu so spelling and paste work.
      if (info.editable) return;
      event.preventDefault();
      const ownDoc = target.ownerDocument || doc;
      const tab = actions.tabForSource?.(iframe.contentWindow) || actions.activeTab?.() || null;
      const address = (tab && /^https?:/i.test(tab.url || "") ? tab.url : ownDoc.location?.href) || tab?.url || "";
      let x = event.clientX;
      let y = event.clientY;
      try {
        const rect = iframe.getBoundingClientRect();
        x += rect.left;
        y += rect.top;
      } catch {}
      build({
        x,
        y,
        title: tab?.title || labelFromUrl(address),
        subtitle: address,
        favicon: actions.favicon?.(tab) || "world",
        items: menuFor({ tab, link: info.link, selection: selectedText(ownDoc), address })
      });
    }, true);
    for (const nested of doc.querySelectorAll("iframe")) attachFrameDocument(nested);
  }
  function syncFrameDocuments() {
    for (const iframe of document.querySelectorAll("#frames iframe")) attachFrameDocument(iframe);
  }
  document.addEventListener("load", (event) => {
    if (isElement(event.target) && event.target.tagName === "IFRAME") attachFrameDocument(event.target);
  }, true);
  new MutationObserver(syncFrameDocuments).observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(syncFrameDocuments, 1500);
  syncFrameDocuments();

  // Close the panel on any click outside it, on an item pick, or on Escape.
  document.addEventListener("pointerdown", (event) => {
    if (panel && !panel.contains(event.target)) close();
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  return { close };
}

function labelFromUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Page"; }
}
