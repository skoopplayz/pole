export function bindSuggestions({ input, list, surface, localResults, remoteResults, navigate, askAi }) {
  const ns = "http://www.w3.org/2000/svg";
  const outline = document.createElementNS(ns, "svg");
  outline.classList.add("search-outline");
  outline.setAttribute("aria-hidden", "true");
  const trace = document.createElementNS(ns, "rect");
  trace.setAttribute("pathLength", "100");
  outline.append(trace);
  surface.append(outline);
  const field = input.closest("form, .page-url");
  function measure() {
    const bounds = surface.getBoundingClientRect();
    const fieldBounds = field.getBoundingClientRect();
    const listBounds = list.getBoundingClientRect();
    const height = surface.classList.contains("suggestions-open")
      ? listBounds.bottom - fieldBounds.top : fieldBounds.height;
    if (!fieldBounds.width || !height) return;
    outline.style.top = (fieldBounds.top - bounds.top) + "px";
    outline.style.height = height + "px";
    outline.setAttribute("viewBox", `0 0 ${fieldBounds.width} ${height}`);
    trace.setAttribute("x", "1");
    trace.setAttribute("y", "1");
    trace.setAttribute("width", Math.max(0, fieldBounds.width - 2));
    trace.setAttribute("height", Math.max(0, height - 2));
    trace.setAttribute("rx", Math.min(20, (fieldBounds.height - 2) / 2));
  }
  const observer = new ResizeObserver(measure);
  observer.observe(field);
  observer.observe(list);
  const refreshOutline = () => {
    surface.classList.toggle("trace-active", Boolean(input.value.trim()));
    requestAnimationFrame(measure);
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
    results.forEach(item => append(item.label, item.value));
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
        results.slice(0, 2).forEach(item => append(item.label, item.value));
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
