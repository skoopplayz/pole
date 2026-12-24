export function bindSuggestions({ input, list, surface, localResults, remoteResults, navigate, askAi }) {
  const ns = "http://www.w3.org/2000/svg";
  const outline = document.createElementNS(ns, "svg");
  outline.classList.add("search-outline");
  outline.setAttribute("aria-hidden", "true");
  const trace = document.createElementNS(ns, "path");
  trace.setAttribute("pathLength", "100");
  outline.append(trace);
  surface.append(outline);
  const field = input.closest("form, .page-url");
  const radiusOf = (element, corner) => {
    try { return parseFloat(getComputedStyle(element)[corner]) || 0; } catch { return 0; }
  };
  // Measure with layout offsets: the jelly scale transform on the anchor must not change the outline.
  function measure() {
    if (!field) return;
    const width = field.offsetWidth;
    const barHeight = field.offsetHeight;
    if (!width || !barHeight) return;
    const left = field.offsetLeft;
    const top = field.offsetTop;
    const open = surface.classList.contains("suggestions-open") && list.classList.contains("visible");
    let height = barHeight;
    if (open) {
      const listBottom = list.offsetTop + list.offsetHeight;
      if (listBottom > top + barHeight) height = listBottom - top;
    }
    outline.style.left = left + "px";
    outline.style.top = top + "px";
    outline.style.width = width + "px";
    outline.style.height = height + "px";
    outline.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const pad = 0.75;
    const x0 = pad;
    const y0 = pad;
    const x1 = width - pad;
    const y1 = height - pad;
    const limit = (value, available) => Math.max(0, Math.min(value, available));
    const rTL = limit(radiusOf(field, "borderTopLeftRadius"), (barHeight - pad * 2) / 2);
    const rTR = limit(radiusOf(field, "borderTopRightRadius"), (barHeight - pad * 2) / 2);
    const bottomSource = open ? list : field;
    const bottomHeight = open ? Math.max(0, list.offsetHeight) : barHeight;
    const rBL = limit(radiusOf(bottomSource, "borderBottomLeftRadius"), (bottomHeight - pad * 2) / 2);
    const rBR = limit(radiusOf(bottomSource, "borderBottomRightRadius"), (bottomHeight - pad * 2) / 2);
    const d = [
      `M ${x0 + rTL} ${y0}`,
      `H ${x1 - rTR}`,
      `A ${rTR} ${rTR} 0 0 1 ${x1} ${y0 + rTR}`,
      `V ${y1 - rBR}`,
      `A ${rBR} ${rBR} 0 0 1 ${x1 - rBR} ${y1}`,
      `H ${x0 + rBL}`,
      `A ${rBL} ${rBL} 0 0 1 ${x0} ${y1 - rBL}`,
      `V ${y0 + rTL}`,
      `A ${rTL} ${rTL} 0 0 1 ${x0 + rTL} ${y0}`,
      "Z"
    ].join(" ");
    trace.setAttribute("d", d);
  }
  let scheduled = false;
  const scheduleMeasure = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; measure(); });
  };
  const observer = new ResizeObserver(scheduleMeasure);
  observer.observe(field);
  observer.observe(list);
  observer.observe(surface);
  const surfaceObserver = new MutationObserver(scheduleMeasure);
  surfaceObserver.observe(surface, { attributes: true, attributeFilter: ["class"] });
  surfaceObserver.observe(list, { attributes: true, attributeFilter: ["class", "style"], childList: true, subtree: true });
  const refreshOutline = () => {
    surface.classList.toggle("trace-active", Boolean(input.value.trim()));
    scheduleMeasure();
  };
  let timer;
  let request;
  let generation = 0;
  let selection = -1;
  const close = () => {
    clearTimeout(timer);
    request?.abort();
    generation++;
    list.classList.remove("visible");
    surface.classList.remove("suggestions-open");
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    selection = -1;
    refreshOutline();
  };
  const select = position => {
    const buttons = [...list.querySelectorAll("button")];
    selection = (position + buttons.length) % buttons.length;
    buttons.forEach((button, index) => button.classList.toggle("suggestion-selected", index === selection));
    if (buttons[selection]) input.setAttribute("aria-activedescendant", buttons[selection].id);
  };
  function append(label, value, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.id = list.id + "-option-" + list.childElementCount;
    button.textContent = label;
    button.onclick = () => {
      close();
      (action || navigate)(value);
      input.blur();
    };
    list.append(button);
  }
  const appendAskAi = query => {
    if (typeof askAi === "function") append("Ask AI “" + query + "”", query, askAi);
  };
  const show = () => {
    surface.classList.add("suggestions-open");
    list.classList.add("visible");
    input.setAttribute("aria-expanded", "true");
    refreshOutline();
  };
  const update = () => {
    close();
    surface.classList.toggle("has-text", Boolean(input.value));
    const query = input.value.trim();
    if (!query) return;
    list.replaceChildren();
    const results = localResults(query);
    results.forEach(item => append(item.label, item.value, item.action));
    append("Search for “" + query + "”", query);
    appendAskAi(query);
    show();
    if (query.length < 2 || /^(https?:|polestar:)|\.[a-z]{2,}(\/|$)/i.test(query)) return;
    const current = generation;
    timer = setTimeout(async () => {
      request = new AbortController();
      try {
        const phrases = await remoteResults(query, request.signal);
        if (generation !== current || input.value.trim() !== query || document.activeElement !== input) return;
        list.replaceChildren();
        results.slice(0, 6).forEach(item => append(item.label, item.value, item.action));
        [...new Set(phrases)].filter(phrase => typeof phrase === "string" && phrase.toLowerCase() !== query.toLowerCase())
          .slice(0, 4).forEach(phrase => append(phrase, phrase));
        append("Search for “" + query + "”", query);
        appendAskAi(query);
      } catch {}
    }, 200);
  };
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");
  input.autocomplete = "off";
  list.setAttribute("role", "listbox");
  list.addEventListener("mousedown", event => event.preventDefault());
  input.addEventListener("input", update);
  input.addEventListener("focus", () => {
    surface.classList.toggle("has-text", Boolean(input.value));
    refreshOutline();
  });
  input.addEventListener("blur", close);
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") { close(); return; }
    if (!list.classList.contains("visible")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      select(selection + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      if (selection >= 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        list.querySelectorAll("button")[selection]?.click();
      } else close();
    }
  });
  return { close, update };
}
