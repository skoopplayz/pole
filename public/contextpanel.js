// Right-click side panel used across Polestar. A right-click inside the
// browser chrome (tabs, sidebar, toolbars, internal pages) and inside proxied
// pages opens the same clean panel at the pointer.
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

  function menuFor({ tab, page, link, image, editable, selection, address, doc }) {
    const items = [];
    const internal = tab?.internal || null;
    const system = !page && Boolean(tab); // New tab and Polestar pages.
    const linkUrl = link?.href || "";
    const linkLabel = link ? cleanText(link.dataset?.title || link.getAttribute("title") || link.textContent || linkUrl, 44) : "";
    if (link && /^https?:/i.test(linkUrl)) {
      items.push(
        { icon: "plus", label: "Open link in new tab", hint: linkLabel, action: () => actions.openTab(linkUrl) },
        { icon: "copy", label: "Copy link address", action: () => actions.copy(linkUrl, "Link address copied.") },
        "divider"
      );
    }
    if (image) {
      const src = image.currentSrc || image.src || "";
      if (src) {
        items.push(
          { icon: "download", label: "Save image", action: () => actions.download(src, cleanText(image.alt, 60)) },
          "divider"
        );
      }
    }
    if (editable && page) {
      items.push(
        { icon: "scissors", label: "Cut", action: () => actions.edit("cut") },
        { icon: "copy", label: "Copy", action: () => actions.edit("copy") },
        { icon: "clipboard", label: "Paste", action: () => actions.edit("paste") },
        "divider"
      );
    }
    if (selection && !editable) {
      items.push(
        { icon: "copy", label: `Copy “${cleanText(selection, 24)}”`, action: () => actions.copy(selection, "Copied to clipboard.") },
        { icon: "search", label: "Search for this text", action: () => actions.openTab(actions.searchUrl(selection)) },
        "divider"
      );
    }
    if (page && tab) {
      items.push(
        { icon: "arrow-left", label: "Back", action: () => actions.back(), disabled: actions.canGoBack ? !actions.canGoBack() : false },
        { icon: "arrow-right", label: "Forward", action: () => actions.forward(), disabled: actions.canGoForward ? !actions.canGoForward() : false },
        { icon: "refresh", label: "Reload page", action: () => actions.reload() },
        "divider"
      );
    }
    if (system) {
      items.push(
        { icon: "plus", label: "New tab", action: () => actions.newTab?.() }
      );
      if (internal === "ai" && typeof actions.newChat === "function") {
        items.push({ icon: "square-pen", label: "New chat", hint: "Clear the AI chat", action: () => actions.newChat() });
      }
      if (internal === "cloud" && typeof actions.exitCloud === "function") {
        items.push({ icon: "log-out", label: "Exit cloud game", action: () => actions.exitCloud(), disabled: actions.cloudLive ? !actions.cloudLive() : false });
      }
      if (internal && typeof actions.copy === "function") {
        items.push({ icon: "copy", label: "Copy page link", action: () => actions.copy(`polestar://${internal}`, "Page link copied.") });
      }
      items.push("divider");
      if (typeof actions.openInternal === "function") {
        const places = [
          ["cloud", "Cloud", "cloud"],
          ["ai", "AI", "sparkles"],
          ["roblox", "Roblox", "gamepad-2"],
          ["extensions", "Extensions", "puzzle"],
          ["settings", "Settings", "settings-2"]
        ].filter(([key]) => key !== internal);
        for (const [key, label, icon] of places) {
          items.push({ icon, label: `Open ${label}`, action: () => actions.openInternal(key) });
        }
      }
      items.push("divider");
    }
    if (address && /^https?:/i.test(address)) {
      items.push(
        { icon: "copy", label: "Copy page address", action: () => actions.copy(address, "Page address copied.") },
        { icon: "star", label: actions.isFavorite?.(tab) ? "Remove from favorites" : "Favorite page", action: () => actions.favorite(), disabled: page && !actions.canFavorite?.(tab) },
        "divider"
      );
    }
    if (typeof actions.screenshotAi === "function") {
      items.push(
        { icon: "camera", label: "Screenshot an area for AI", action: () => actions.screenshotAi() },
        "divider"
      );
    }
    if (page) {
      items.push({ icon: "puzzle", label: "Open Extensions", action: () => actions.openExtensions() });
    }
    items.push(
      { icon: "search", label: "Search the web", action: () => actions.openSearch() },
      { icon: "refresh", label: "Reload Polestar", action: () => location.reload() }
    );
    return items;
  }

  function targetInfo(target) {
    if (!isElement(target)) return { link: null, image: null, editable: false };
    const link = target.closest("a[href]");
    const image = target.closest("img");
    const field = target.closest("input, textarea, [contenteditable='true'], [contenteditable='']");
    return { link: link || null, image: image || null, editable: isEditable(field) || isEditable(target) };
  }

  // Right-clicks inside same-origin frames (proxied pages, Roblox sign-in,
  // internal apps) do not reach this document. Listen in each frame instead and
  // open the same panel. Roblox game frames keep the native menu for mouse look.
  const attachedDocs = new WeakSet();
  function attachFrameDocument(iframe) {
    if (!iframe) return;
    let source = "";
    try { source = iframe.getAttribute("src") || ""; } catch {}
    if (source.includes("/blox/")) return;
    let doc = null;
    try { doc = iframe.contentDocument; } catch { return; }
    if (!doc?.documentElement || attachedDocs.has(doc)) return;
    attachedDocs.add(doc);
    doc.addEventListener("pointerdown", (event) => { if (panel && !isElement(event.target)) close(); }, true);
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
        items: menuFor({ tab, page: true, link: info.link, image: info.image, editable: false, selection: selectedText(ownDoc), address, doc: ownDoc })
      });
    }, true);
  }
  function syncFrameDocuments() {
    for (const iframe of document.querySelectorAll("iframe")) {
      attachFrameDocument(iframe);
      let doc = null;
      try { doc = iframe.contentDocument; } catch {}
      if (!doc?.documentElement) continue;
      for (const nested of doc.querySelectorAll("iframe")) attachFrameDocument(nested);
    }
  }
  document.addEventListener("load", (event) => {
    if (isElement(event.target) && event.target.tagName === "IFRAME") attachFrameDocument(event.target);
  }, true);
  new MutationObserver(syncFrameDocuments).observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(syncFrameDocuments, 1500);
  syncFrameDocuments();

  document.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!isElement(target)) return;
    if (target.closest(`#${PANEL_ID}`)) return;
    // Tab rows keep their own richer menu (zoom, duplicate, close other tabs).
    if (target.closest(".tab-item")) return;
    const tab = actions.activeTab?.() || null;
    const info = targetInfo(target);
    // Text fields keep the native menu so spelling and paste work.
    if (info.editable && !target.closest("[data-polestar-panel]")) return;
    if (target.closest("dialog[open]")) return;
    event.preventDefault();
    const address = actions.currentUrl?.() || "";
    const page = Boolean(tab?.frame) && !tab?.isNewTab && !tab?.internal;
    const selection = info.editable ? "" : selectedText(document);
    const title = tab?.title || "Polestar";
    const subtitle = tab?.internal ? "Polestar page" : tab?.isNewTab ? "New tab" : address;
    const favicon = actions.favicon?.(tab) || "sparkles";
    build({
      x: event.clientX,
      y: event.clientY,
      title,
      subtitle,
      favicon,
      items: menuFor({ tab, page, link: info.link, image: info.image, editable: info.editable, selection, address: page ? "" : address, doc: document })
    });
  });

  // A right-click inside a proxied page is forwarded here, because the page's
  // document is outside our listeners. The panel is built from the page's data.
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.data?.type !== "polestar-context") return;
    const data = event.data;
    const tab = actions.tabForSource?.(event.source) || actions.activeTab?.() || null;
    if (!tab) return;
    const link = data.link ? { href: data.link.href, dataset: { title: data.link.title || "" }, getAttribute: () => data.link.title || "", textContent: data.link.text || "" } : null;
    const image = data.image ? { currentSrc: data.image.src, src: data.image.src, alt: data.image.alt || "" } : null;
    const editable = Boolean(data.editable && data.editableTarget);
    const address = actions.currentUrl?.() || tab.url || "";
    build({
      x: data.x,
      y: data.y,
      title: tab.title || labelFromUrl(address),
      subtitle: address,
      favicon: actions.favicon?.(tab) || "world",
      items: menuFor({
        tab,
        page: true,
        link,
        image,
        editable,
        selection: editable ? "" : cleanText(data.selection || "", 100000),
        address,
        doc: null
      })
    });
  });

  document.addEventListener("pointerdown", (event) => { if (panel && !panel.contains(event.target)) close(); }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  window.addEventListener("blur", close);
  return { close };
}

function labelFromUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Page"; }
}

// Runs inside proxied pages (Scramjet controller injection) and asks the
// parent for the shared side panel on right-click.
export function installPageContextBridge() {
  if (window.top === window || document.documentElement.dataset.polestarContextBridge) return;
  document.documentElement.dataset.polestarContextBridge = "1";
  document.addEventListener("contextmenu", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const linkNode = target.closest("a[href]");
    const image = target.closest("img");
    const field = target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']");
    const editable = Boolean(field);
    if (editable) return;
    if (target.closest("#polestar-context-panel")) return;
    event.preventDefault();
    const link = linkNode ? { href: linkNode.href, title: linkNode.getAttribute("title") || linkNode.dataset?.title || "", text: (linkNode.textContent || "").trim().slice(0, 80) } : null;
    const img = image ? { src: image.currentSrc || image.src || "", alt: image.alt || "" } : null;
    let selection = "";
    try { selection = String(document.getSelection?.().toString() || ""); } catch {}
    try {
      window.top.postMessage({
        type: "polestar-context",
        x: event.clientX,
        y: event.clientY,
        link,
        image: img,
        editable: false,
        selection
      }, location.origin);
    } catch {}
  }, true);
}
