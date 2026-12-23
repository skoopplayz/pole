const THREAD_KEY = "polestar-ai-thread";
const MODEL_KEY = "polestar-ai-model";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function formatInline(text) {
  return text
    .split(/(`[^`\n]+`)/g)
    .map((part) => {
      if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return `<code>${part.slice(1, -1)}</code>`;
      return part
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
        .replace(/\n/g, "<br>");
    })
    .join("");
}

function renderMarkdown(source) {
  const parts = String(source || "").split(/```/);
  let output = "";
  parts.forEach((part, index) => {
    if (index % 2 === 1) {
      let body = part;
      let language = "";
      const firstBreak = body.indexOf("\n");
      if (firstBreak >= 0) {
        const firstLine = body.slice(0, firstBreak).trim();
        if (/^[a-zA-Z0-9_+-]{1,20}$/.test(firstLine)) {
          language = firstLine;
          body = body.slice(firstBreak + 1);
        }
      }
      const languageAttr = language ? ` data-language="${escapeHtml(language)}"` : "";
      output += `<pre><code${languageAttr}>${escapeHtml(body.replace(/\n$/, ""))}</code></pre>`;
      return;
    }
    part.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean).forEach((paragraph) => {
      output += `<p>${formatInline(escapeHtml(paragraph))}</p>`;
    });
  });
  return output;
}

export function createAiPage({ icon, onRender }) {
  const page = document.createElement("section");
  page.className = "ai-page";
  page.innerHTML = `<header class="ai-toolbar">
    <div class="ai-brand"><span class="ai-brand-icon"></span><div class="ai-brand-text"><strong>AI</strong><small>Free chat models</small></div></div>
    <div class="ai-model">
      <button class="ai-model-trigger" type="button" aria-haspopup="listbox" aria-expanded="false"><img class="ai-model-logo" alt="" hidden><span class="ai-model-label">Loading models…</span></button>
      <div class="ai-model-menu" role="listbox" hidden></div>
    </div>
    <button class="ai-new" type="button">New chat</button>
  </header>
  <div class="ai-state" role="status">Loading models…</div>
  <div class="ai-thread" aria-live="polite"></div>
  <form class="ai-composer" autocomplete="off">
    <textarea rows="1" maxlength="16000" placeholder="Type a prompt" aria-label="Prompt"></textarea>
    <button class="ai-action ai-send" type="submit" aria-label="Send" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
    <button class="ai-action ai-stop" type="button" aria-label="Stop" hidden><svg viewBox="0 0 24 24" fill="currentColor"><rect x="8" y="8" width="8" height="8"/></svg></button>
  </form>`;
  const brandIcon = page.querySelector(".ai-brand-icon");
  brandIcon.append(icon("sparkles"));
  const modelTrigger = page.querySelector(".ai-model-trigger");
  const modelLogo = page.querySelector(".ai-model-logo");
  const modelLabel = page.querySelector(".ai-model-label");
  modelTrigger.append(icon("chevron-down"));
  const modelMenu = page.querySelector(".ai-model-menu");
  const state = page.querySelector(".ai-state");
  const thread = page.querySelector(".ai-thread");
  const composer = page.querySelector(".ai-composer");
  const input = page.querySelector("textarea");
  const sendButton = page.querySelector(".ai-send");
  const stopButton = page.querySelector(".ai-stop");
  const newButton = page.querySelector(".ai-new");

  const stateData = { messages: [], models: [], model: "", streaming: false, controller: null };
  let loaded = false;
  let loading = null;

  function currentModel() {
    return stateData.models.find((model) => model.id === stateData.model) || stateData.models[0] || null;
  }

  function saveThread() {
    const messages = stateData.messages
      .filter((message) => !message.pending && !message.error && message.content)
      .map((message) => ({ role: message.role, content: message.content, model: message.model, providerName: message.providerName, logo: message.logo }))
      .slice(-80);
    try { localStorage.setItem(THREAD_KEY, JSON.stringify(messages)); } catch {}
  }

  function loadThread() {
    try {
      const stored = JSON.parse(localStorage.getItem(THREAD_KEY) || "[]");
      if (Array.isArray(stored)) {
        stateData.messages = stored
          .filter((message) => message && typeof message.content === "string" && message.content && (message.role === "user" || message.role === "assistant"))
          .map((message) => ({
            role: message.role === "assistant" ? "assistant" : "user",
            content: message.content,
            model: message.model,
            providerName: message.providerName,
            logo: message.logo
          }));
      }
    } catch { stateData.messages = []; }
  }

  function nearBottom() {
    return thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
  }

  function scrollToBottom(force) {
    if (force || nearBottom()) thread.scrollTop = thread.scrollHeight;
  }

  function createTurn(message) {
    const turn = document.createElement("div");
    if (message.role === "user") {
      turn.className = "ai-turn ai-user";
      turn.textContent = message.content;
      return turn;
    }
    turn.className = "ai-turn ai-assistant";
    if (message.pending) turn.classList.add("typing");
    const meta = document.createElement("div");
    meta.className = "ai-turn-meta";
    const logo = currentModel();
    const logoUrl = message.logo || (logo && logo.logo);
    if (logoUrl) {
      const image = document.createElement("img");
      image.className = "ai-provider-logo";
      image.src = logoUrl;
      image.alt = "";
      meta.append(image);
    }
    const name = document.createElement("span");
    name.textContent = message.providerName || (logo && logo.providerName) || "AI";
    meta.append(name);
    const reply = document.createElement("div");
    reply.className = "ai-reply";
    if (message.error) {
      reply.classList.add("error");
      reply.textContent = message.error;
    } else if (message.pending) {
      reply.textContent = message.content || "";
    } else {
      reply.innerHTML = renderMarkdown(message.content);
    }
    turn.append(meta, reply);
    return turn;
  }

  function renderEmpty() {
    const empty = document.createElement("div");
    empty.className = "ai-empty";
    const title = document.createElement("strong");
    title.textContent = "Ask anything";
    const text = document.createElement("p");
    text.textContent = "Pick a model and type a prompt. No account is needed.";
    const providers = document.createElement("div");
    providers.className = "ai-providers";
    const seen = new Set();
    for (const model of stateData.models) {
      if (seen.has(model.provider)) continue;
      seen.add(model.provider);
      const chip = document.createElement("span");
      chip.className = "ai-provider-chip";
      if (model.logo) {
        const image = document.createElement("img");
        image.className = "ai-provider-logo";
        image.src = model.logo;
        image.alt = "";
        chip.append(image);
      }
      chip.append(document.createTextNode(model.providerName || model.provider));
      providers.append(chip);
    }
    empty.append(title, text, providers);
    thread.append(empty);
  }

  function renderThread() {
    thread.replaceChildren();
    if (!stateData.messages.length) {
      renderEmpty();
      onRender();
      return;
    }
    for (const message of stateData.messages) thread.append(createTurn(message));
    scrollToBottom(true);
  }

  function updateComposer() {
    const hasText = input.value.trim().length > 0;
    sendButton.disabled = stateData.streaming || !hasText;
    sendButton.hidden = stateData.streaming;
    stopButton.hidden = !stateData.streaming;
    input.disabled = stateData.streaming;
    modelTrigger.disabled = stateData.streaming || !stateData.models.length;
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  }

  function updateTrigger() {
    const model = currentModel();
    if (model) {
      modelLabel.textContent = model.name;
      if (model.logo) {
        modelLogo.src = model.logo;
        modelLogo.alt = model.providerName ? `${model.providerName} logo` : "";
        modelLogo.hidden = false;
      } else {
        modelLogo.hidden = true;
      }
    }
    for (const button of modelMenu.querySelectorAll("[data-model]")) button.setAttribute("aria-selected", String(button.dataset.model === stateData.model));
  }

  function closeModelMenu() {
    modelMenu.hidden = true;
    modelTrigger.setAttribute("aria-expanded", "false");
  }

  function buildModelMenu() {
    modelMenu.replaceChildren();
    const groups = new Map();
    for (const model of stateData.models) {
      const key = model.provider || "ai";
      if (!groups.has(key)) groups.set(key, { providerName: model.providerName || model.provider || "AI", logo: model.logo, models: [] });
      groups.get(key).models.push(model);
    }
    for (const group of groups.values()) {
      const section = document.createElement("div");
      section.className = "ai-provider-group";
      const head = document.createElement("div");
      head.className = "ai-provider-head";
      if (group.logo) {
        const image = document.createElement("img");
        image.className = "ai-provider-logo";
        image.src = group.logo;
        image.alt = "";
        head.append(image);
      }
      const name = document.createElement("span");
      name.textContent = group.providerName;
      head.append(name);
      section.append(head);
      for (const model of group.models) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.model = model.id;
        button.setAttribute("role", "option");
        const label = document.createElement("span");
        label.className = "ai-model-option";
        const strong = document.createElement("strong");
        strong.textContent = model.name;
        const small = document.createElement("small");
        small.textContent = model.description || "";
        label.append(strong, small);
        button.append(label, icon("check"));
        button.onclick = () => {
          stateData.model = model.id;
          try { localStorage.setItem(MODEL_KEY, model.id); } catch {}
          updateTrigger();
          closeModelMenu();
        };
        section.append(button);
      }
      modelMenu.append(section);
    }
    onRender();
    updateTrigger();
  }

  function finishStream() {
    stateData.streaming = false;
    stateData.controller = null;
    saveThread();
    updateComposer();
    if (!input.disabled) input.focus();
  }

  function finalizeReply(message, turn, reply) {
    message.pending = false;
    turn.classList.remove("typing");
    if (message.error && !message.content) {
      reply.classList.add("error");
      reply.textContent = message.error;
    } else {
      reply.innerHTML = renderMarkdown(message.content);
    }
    finishStream();
    scrollToBottom(true);
  }

  async function sendMessage() {
    if (stateData.streaming) return;
    const text = input.value.trim();
    if (!text) return;
    const model = currentModel();
    if (!model) return;
    const userMessage = { role: "user", content: text };
    const replyMessage = {
      role: "assistant",
      content: "",
      shown: 0,
      pending: true,
      finished: false,
      model: model.id,
      providerName: model.providerName,
      logo: model.logo
    };
    stateData.messages.push(userMessage, replyMessage);
    const history = stateData.messages
      .slice(0, -1)
      .filter((message) => !message.error && !message.pending && message.content)
      .map((message) => ({ role: message.role, content: message.content }))
      .slice(-40);
    input.value = "";
    resizeInput();
    const empty = thread.querySelector(".ai-empty");
    if (empty) empty.remove();
    const userTurn = createTurn(userMessage);
    const replyTurn = document.createElement("div");
    replyTurn.className = "ai-turn ai-assistant typing";
    const meta = document.createElement("div");
    meta.className = "ai-turn-meta";
    if (model.logo) {
      const image = document.createElement("img");
      image.className = "ai-provider-logo";
      image.src = model.logo;
      image.alt = "";
      meta.append(image);
    }
    const metaName = document.createElement("span");
    metaName.textContent = model.providerName || "AI";
    meta.append(metaName);
    const reply = document.createElement("div");
    reply.className = "ai-reply";
    replyTurn.append(meta, reply);
    thread.append(userTurn, replyTurn);
    stateData.streaming = true;
    updateComposer();
    scrollToBottom(true);
    const controller = new AbortController();
    stateData.controller = controller;
    let streamError = null;
    let frame = 0;
    const pump = () => {
      const total = replyMessage.content.length;
      if (replyMessage.shown < total) {
        replyMessage.shown = Math.min(total, replyMessage.shown + Math.max(1, Math.ceil((total - replyMessage.shown) / 40)));
        reply.textContent = replyMessage.content.slice(0, replyMessage.shown);
        scrollToBottom(false);
      }
      if (replyMessage.finished && replyMessage.shown >= replyMessage.content.length) {
        finalizeReply(replyMessage, replyTurn, reply);
        return;
      }
      frame = requestAnimationFrame(pump);
    };
    frame = requestAnimationFrame(pump);
    const handleLine = (line) => {
      if (!line) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === "delta" && typeof event.text === "string") replyMessage.content += event.text;
      else if (event.type === "error") streamError = typeof event.message === "string" ? event.message : "The model returned an error.";
      else if (event.type === "done") replyMessage.finished = true;
    };
    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: model.id, messages: history }),
        signal: controller.signal
      });
      if (!response.ok) {
        let message = `Request failed (${response.status}).`;
        try {
          const data = await response.json();
          if (data && typeof data.error === "string") message = data.error;
        } catch {}
        throw new Error(message);
      }
      if (!response.body) throw new Error("This browser cannot read the reply stream.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
          if (line) handleLine(line);
        }
        done = replyMessage.finished;
      }
      if (buffer.trim()) handleLine(buffer.trim());
    } catch (error) {
      if (error && error.name === "AbortError") {
        cancelAnimationFrame(frame);
        if (!replyMessage.content) {
          const index = stateData.messages.indexOf(replyMessage);
          if (index >= 0) stateData.messages.splice(index, 1);
          replyTurn.remove();
          finishStream();
          if (!stateData.messages.length) renderEmpty();
        } else {
          replyMessage.pending = false;
          replyMessage.finished = true;
          finalizeReply(replyMessage, replyTurn, reply);
        }
        return;
      } else {
        const message = error && error.message ? error.message : "Something went wrong.";
        if (!replyMessage.content) replyMessage.error = message;
        else replyMessage.content += `\n\nError: ${message}`;
      }
    }
    if (streamError) {
      if (!replyMessage.content) replyMessage.error = streamError;
      else replyMessage.content += `\n\nError: ${streamError}`;
    }
    if (!replyMessage.error && !replyMessage.content) replyMessage.error = "No reply was received.";
    replyMessage.pending = false;
    replyMessage.finished = true;
  }

  async function load() {
    if (loaded || loading) return loading;
    loading = (async () => {
      state.hidden = false;
      state.textContent = "Loading models…";
      try {
        const response = await fetch("/api/ai/models", { cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("The model list is unavailable.");
        const data = await response.json();
        const models = Array.isArray(data && data.models) ? data.models : [];
        if (!models.length) throw new Error("No models are available.");
        stateData.models = models;
        let saved = "";
        try { saved = localStorage.getItem(MODEL_KEY) || ""; } catch {}
        stateData.model = models.some((model) => model.id === saved) ? saved : data.default || models[0].id;
        buildModelMenu();
        state.hidden = true;
        loaded = true;
        renderThread();
        updateComposer();
      } catch (error) {
        state.replaceChildren();
        const message = document.createElement("p");
        message.textContent = error.message || "AI could not connect. Check the server and retry.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry";
        retry.onclick = () => { loaded = false; void load(); };
        state.append(message, retry);
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  modelTrigger.onclick = () => {
    modelMenu.hidden = !modelMenu.hidden;
    modelTrigger.setAttribute("aria-expanded", String(!modelMenu.hidden));
  };
  document.addEventListener("pointerdown", (event) => { if (!page.querySelector(".ai-model").contains(event.target)) closeModelMenu(); });
  page.querySelector(".ai-model").addEventListener("keydown", (event) => { if (event.key === "Escape") { closeModelMenu(); modelTrigger.focus(); } });
  newButton.onclick = () => {
    if (stateData.controller) stateData.controller.abort();
    stateData.messages = [];
    try { localStorage.removeItem(THREAD_KEY); } catch {}
    renderThread();
    updateComposer();
    input.focus();
  };
  composer.addEventListener("submit", (event) => { event.preventDefault(); void sendMessage(); });
  input.addEventListener("input", () => { resizeInput(); updateComposer(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  });
  stopButton.onclick = () => { if (stateData.controller) stateData.controller.abort(); };
  loadThread();
  renderThread();
  resizeInput();
  updateComposer();
  return { page, load };
}
