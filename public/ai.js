const THREAD_KEY = "polestar-ai-thread";
const MODEL_KEY = "polestar-ai-model";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function stripThinking(source) {
  let text = String(source || "").replace(/\r\n?/g, "\n");
  const blocks = [
    /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi,
    /<reasoning>[\s\S]*?<\/reasoning>/gi,
    /<analysis>[\s\S]*?<\/analysis>/gi,
    /<thought>[\s\S]*?<\/thought>/gi,
    /<\|begin_of_thought\|>[\s\S]*?<\|end_of_thought\|>/gi,
    /<\|channel>thought[\s\S]*?<channel\|>/gi
  ];
  let previous;
  do {
    previous = text;
    for (const pattern of blocks) text = text.replace(pattern, "");
  } while (text !== previous);
  text = text
    .replace(/<think(?:ing)?>[\s\S]*$/i, "")
    .replace(/<reasoning>[\s\S]*$/i, "")
    .replace(/<analysis>[\s\S]*$/i, "")
    .replace(/<thought>[\s\S]*$/i, "")
    .replace(/<\|begin_of_thought\|>[\s\S]*$/i, "")
    .replace(/<\|channel>thought[\s\S]*$/i, "");
  return text.replace(/^\s+/, "").replace(/\s+$/, "");
}

function escapeAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeUrl(raw) {
  const value = String(raw || "").trim();
  if (/^(?:https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^www\./i.test(value)) return `https://${value}`;
  return "";
}

function formatInline(text) {
  const tokens = [];
  const stash = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  let value = String(text);
  value = value.replace(/(`+)([\s\S]*?)\1/g, (_match, _ticks, code) => stash(`<code>${escapeHtml(code.replace(/^ | $/g, ""))}</code>`));
  value = value.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_match, label, url) => {
    const href = safeUrl(url);
    if (!href) return label;
    return stash(`<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${formatInline(label)}</a>`);
  });
  value = value.replace(/https?:\/\/[^\s<>"']+/g, (url) => {
    let clean = url;
    let trailing = "";
    while (/[.,;:!?)]$/.test(clean)) {
      trailing = clean.slice(-1) + trailing;
      clean = clean.slice(0, -1);
    }
    if (!clean) return url;
    return `${stash(`<a href="${escapeAttr(clean)}" target="_blank" rel="noopener noreferrer">${escapeHtml(clean)}</a>`)}${trailing}`;
  });
  value = escapeHtml(value);
  value = value
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/\n/g, "<br>");
  return value.replace(/\u0000(\d+)\u0000/g, (_match, index) => tokens[Number(index)]);
}

const RUNNABLE_LANGUAGES = new Set(["html", "htm", "svg", "css", "js", "javascript", "mjs"]);

function isRunnableCode(language, code) {
  const lang = String(language || "").toLowerCase();
  if (RUNNABLE_LANGUAGES.has(lang)) return true;
  if (lang) return false;
  return /^\s*<(?:!doctype|html|head|body|div|main|section|style|script|svg|canvas|button|h1)/i.test(code);
}

function buildPreview(code, language) {
  const lang = String(language || "").toLowerCase();
  const safeCode = code.replace(/<\/script/gi, "<\\/script");
  if (lang === "css") {
    return `<!doctype html><html><head><style>${code}</style></head><body><main><h1>Preview</h1><p>Your CSS applies to this sample page.</p><button>Button</button></main></body></html>`;
  }
  if (lang === "svg") {
    return `<!doctype html><html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${code}</body></html>`;
  }
  if (lang === "js" || lang === "javascript" || lang === "mjs") {
    return `<!doctype html><html><body><script>${safeCode}<\/script></body></html>`;
  }
  if (/^\s*</.test(code)) return code;
  return `<!doctype html><html><body><script>${safeCode}<\/script></body></html>`;
}

function renderCodeBlock(code, language) {
  const runnable = isRunnableCode(language, code);
  const label = escapeHtml(language || "code");
  const languageAttr = language ? ` data-language="${escapeHtml(language)}"` : "";
  const runButton = runnable ? `<button class="ai-code-run" type="button" aria-expanded="false">Run</button>` : "";
  return `<div class="ai-code"${languageAttr}>
    <div class="ai-code-bar"><span class="ai-code-lang">${label}</span>${runButton}</div>
    <pre><code${language ? ` data-language="${escapeHtml(language)}"` : ""}>${escapeHtml(code)}</code></pre>
  </div>`;
}

function indentOf(line) {
  return line.match(/^\s*/)[0].replace(/\t/g, "    ").length;
}

function listMarker(line) {
  const unordered = /^(\s*)[-*+•]\s+(.*)$/.exec(line);
  if (unordered) return { indent: unordered[1].replace(/\t/g, "    ").length, ordered: false, start: 1, text: unordered[2] };
  const ordered = /^(\s*)(\d{1,9})[.)]\s+(.*)$/.exec(line);
  if (ordered) return { indent: ordered[1].replace(/\t/g, "    ").length, ordered: true, start: Number(ordered[2]), text: ordered[3] };
  return null;
}

function isTableDelimiter(line) {
  return line.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  const cells = [];
  let cell = "";
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index];
    if (character === "\\" && row[index + 1] === "|") { cell += "|"; index += 1; continue; }
    if (character === "|") { cells.push(cell.trim()); cell = ""; continue; }
    cell += character;
  }
  cells.push(cell.trim());
  return cells;
}

function renderBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let paragraph = [];
  let index = 0;
  const flushParagraph = () => {
    if (!paragraph.length) return;
    html += `<p>${formatInline(paragraph.join("\n"))}</p>`;
    paragraph = [];
  };
  const consumeListItem = (start) => {
    const marker = listMarker(lines[start]);
    const baseIndent = marker.indent;
    const itemLines = [marker.text];
    const nested = [];
    let cursor = start + 1;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (!line.trim()) {
        let next = cursor + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        if (next >= lines.length) { cursor = next; break; }
        const afterMarker = listMarker(lines[next]);
        const afterIndent = indentOf(lines[next]);
        if (afterMarker && afterMarker.indent > baseIndent) { cursor = next; continue; }
        if (afterMarker && afterMarker.indent <= baseIndent) { cursor = next; break; }
        if (afterIndent > baseIndent) { itemLines.push(""); cursor = next; continue; }
        cursor = next;
        break;
      }
      const nextMarker = listMarker(line);
      const nextIndent = indentOf(line);
      if (nextMarker) {
        if (nextMarker.indent > baseIndent) {
          const nestedList = renderListBlock(cursor, nextMarker.indent);
          nested.push(nestedList.html);
          cursor = nestedList.next;
          continue;
        }
        break;
      }
      if (nextIndent > baseIndent) {
        itemLines.push(line.trim());
        cursor += 1;
        continue;
      }
      if (/^\s{0,3}(?:#{1,6}\s|>|`{3,}|~{3,})/.test(line) || /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) break;
      itemLines.push(line.trim());
      cursor += 1;
    }
    return { marker, textLines: itemLines, nestedHtml: nested.join(""), next: cursor };
  };
  const renderListBlock = (start, baseIndent) => {
    const first = listMarker(lines[start]);
    const ordered = first.ordered;
    const tag = ordered ? "ol" : "ul";
    let htmlList = `<${tag}${ordered && first.start !== 1 ? ` start="${first.start}"` : ""}>`;
    let cursor = start;
    while (cursor < lines.length) {
      const marker = listMarker(lines[cursor]);
      if (!marker || marker.indent !== baseIndent || marker.ordered !== ordered) break;
      const item = consumeListItem(cursor);
      let content = item.textLines.join("\n");
      let prefix = "";
      let className = "";
      const task = /^\[([ xX])\]\s+/.exec(content);
      if (task) {
        const checked = task[1].toLowerCase() === "x";
        prefix = `<input type="checkbox" disabled${checked ? " checked" : ""} aria-label="${checked ? "Done" : "Not done"}"> `;
        content = content.slice(task[0].length);
        className = ' class="ai-task-item"';
      }
      htmlList += `<li${className}>${prefix}${formatInline(content)}${item.nestedHtml}</li>`;
      cursor = item.next;
    }
    htmlList += `</${tag}>`;
    return { html: htmlList, next: cursor };
  };
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }
    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*).*$/.exec(line);
    if (fence) {
      flushParagraph();
      const marker = fence[1];
      const language = (fence[2] || "").toLowerCase();
      const code = [];
      index += 1;
      while (index < lines.length) {
        const closing = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[index]);
        if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length) { index += 1; break; }
        code.push(lines[index]);
        index += 1;
      }
      html += renderCodeBlock(code.join("\n"), language);
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      html += `<h${level}>${formatInline(heading[2])}</h${level}>`;
      index += 1;
      continue;
    }
    if (/^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      flushParagraph();
      html += "<hr>";
      index += 1;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flushParagraph();
      const quote = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s{0,3}>\s?/, ""));
        index += 1;
      }
      html += `<blockquote>${renderBlocks(quote.join("\n"))}</blockquote>`;
      continue;
    }
    if (line.includes("|") && index + 1 < lines.length && isTableDelimiter(lines[index + 1])) {
      flushParagraph();
      const headers = splitTableRow(line);
      const aligns = splitTableRow(lines[index + 1]).map((cell) => {
        const left = cell.startsWith(":");
        const right = cell.endsWith(":");
        return left && right ? "center" : right ? "right" : left ? "left" : "";
      });
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      let table = '<div class="ai-table-wrap"><table><thead><tr>';
      headers.forEach((cell, cellIndex) => {
        table += `<th${aligns[cellIndex] ? ` style="text-align:${aligns[cellIndex]}"` : ""}>${formatInline(cell)}</th>`;
      });
      table += "</tr></thead><tbody>";
      for (const row of rows) {
        table += "<tr>";
        headers.forEach((_, cellIndex) => {
          table += `<td${aligns[cellIndex] ? ` style="text-align:${aligns[cellIndex]}"` : ""}>${formatInline(row[cellIndex] || "")}</td>`;
        });
        table += "</tr>";
      }
      html += `${table}</tbody></table></div>`;
      continue;
    }
    if (listMarker(line)) {
      flushParagraph();
      const result = renderListBlock(index, listMarker(line).indent);
      html += result.html;
      index = result.next;
      continue;
    }
    paragraph.push(line);
    index += 1;
  }
  flushParagraph();
  return html;
}

function renderMarkdown(source) {
  let text = stripThinking(source).replace(/\r\n?/g, "\n");
  const wrapped = /^\s*(`{3,}|~{3,})\s*(?:markdown|md)\s*\n([\s\S]*?)\n?\1\s*$/i.exec(text);
  if (wrapped) text = wrapped[2];
  return renderBlocks(text);
}

function makeSkeleton() {
  const skeleton = document.createElement("div");
  skeleton.className = "ai-skeleton";
  skeleton.setAttribute("aria-hidden", "true");
  skeleton.innerHTML = "<span></span><span></span><span></span><span></span>";
  return skeleton;
}

export function createAiPage({ icon, onRender }) {
  const page = document.createElement("section");
  page.className = "ai-page";
  page.innerHTML = `<div class="ai-main">
    <header class="ai-toolbar">
      <div class="ai-model">
        <button class="ai-model-trigger" type="button" aria-haspopup="listbox" aria-expanded="false"><img class="ai-model-logo" alt="" hidden><img class="ai-model-maker" alt="" hidden><span class="ai-model-label">Loading models…</span></button>
        <div class="ai-model-menu" role="listbox" hidden></div>
      </div>
      <button class="ai-clear" type="button" aria-label="Clear chat"><span class="ai-clear-icon"></span><span>Clear chat</span></button>
    </header>
    <div class="ai-state" role="status">Loading models…</div>
    <div class="ai-thread" aria-live="polite"></div>
    <form class="ai-composer" autocomplete="off">
      <textarea rows="1" maxlength="16000" placeholder="Type a prompt" aria-label="Prompt"></textarea>
      <button class="ai-action ai-send" type="submit" aria-label="Send" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
    </form>
  </div>
  <aside class="ai-preview-pane" hidden>
    <header class="ai-preview-head">
      <div class="ai-preview-title"><span class="ai-preview-label">Preview</span><span class="ai-preview-lang"></span></div>
      <div class="ai-preview-actions">
        <button class="ai-preview-reload" type="button" title="Reload preview" aria-label="Reload preview"><i data-lucide="refresh-cw"></i></button>
        <button class="ai-preview-close" type="button" title="Close preview" aria-label="Close preview"><i data-lucide="x"></i></button>
      </div>
    </header>
    <iframe class="ai-preview-frame" title="Code preview" sandbox="allow-scripts allow-modals allow-forms allow-popups"></iframe>
  </aside>`;
  page.querySelector(".ai-clear-icon").append(icon("trash"));
  const modelTrigger = page.querySelector(".ai-model-trigger");
  const modelLogo = page.querySelector(".ai-model-logo");
  const modelMaker = page.querySelector(".ai-model-maker");
  const modelLabel = page.querySelector(".ai-model-label");
  const previewPane = page.querySelector(".ai-preview-pane");
  const previewFrame = page.querySelector(".ai-preview-frame");
  const previewLang = page.querySelector(".ai-preview-lang");
  const previewState = { block: null, button: null, code: "", language: "" };
  modelTrigger.append(icon("chevron-down"));
  const modelMenu = page.querySelector(".ai-model-menu");
  const state = page.querySelector(".ai-state");
  const thread = page.querySelector(".ai-thread");
  const composer = page.querySelector(".ai-composer");
  const input = page.querySelector("textarea");
  const sendButton = page.querySelector(".ai-send");
  const clearButton = page.querySelector(".ai-clear");

  const stateData = { messages: [], models: [], model: "", streaming: false, controller: null, runId: 0 };
  let loaded = false;
  let loading = null;
  const streamWaiters = [];
  const releaseStreamWaiters = () => { while (streamWaiters.length) streamWaiters.shift()(); };

  function currentModel() {
    return stateData.models.find((model) => model.id === stateData.model) || stateData.models[0] || null;
  }

  function saveThread() {
    const messages = stateData.messages
      .filter((message) => !message.pending && !message.error && message.content)
      .map((message) => ({
        role: message.role,
        content: message.role === "assistant" ? stripThinking(message.content) : message.content,
        model: message.model,
        providerName: message.providerName,
        logo: message.logo
      }))
      .filter((message) => message.content)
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
            content: message.role === "assistant" ? stripThinking(message.content) : message.content,
            model: message.model,
            providerName: message.providerName,
            logo: message.logo
          }))
          .filter((message) => message.content);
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
    if (message.pending) turn.classList.add("is-loading");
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
      reply.append(makeSkeleton());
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
      updateComposer();
      onRender();
      return;
    }
    for (const message of stateData.messages) thread.append(createTurn(message));
    scrollToBottom(true);
    updateComposer();
  }

  function updateComposer() {
    const hasText = input.value.trim().length > 0;
    sendButton.disabled = stateData.streaming || !hasText;
    input.disabled = stateData.streaming;
    modelTrigger.disabled = stateData.streaming || !stateData.models.length;
    clearButton.disabled = !stateData.messages.length;
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = `${Math.max(input.scrollHeight, 40)}px`;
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
      if (model.makerLogo) {
        modelMaker.src = model.makerLogo;
        modelMaker.alt = model.maker ? `${model.maker} logo` : "";
        modelMaker.title = model.maker || "";
        modelMaker.hidden = false;
      } else {
        modelMaker.hidden = true;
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
        if (model.makerLogo) {
          const maker = document.createElement("img");
          maker.className = "ai-maker-logo";
          maker.src = model.makerLogo;
          maker.alt = model.maker ? `${model.maker} logo` : "";
          maker.title = model.maker || "";
          button.append(maker);
        }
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
    releaseStreamWaiters();
    if (!input.disabled) input.focus();
  }

  function finalizeReply(message, turn, reply) {
    message.pending = false;
    message.finished = true;
    if (message.role === "assistant") message.content = stripThinking(message.content);
    turn.classList.remove("is-loading", "typing", "generating");
    if (message.error && !message.content) {
      reply.classList.add("error");
      reply.textContent = message.error;
    } else {
      reply.classList.remove("error");
      reply.innerHTML = renderMarkdown(message.content);
    }
    finishStream();
    scrollToBottom(true);
  }

  function clearChat() {
    stateData.runId += 1;
    if (stateData.controller) {
      try { stateData.controller.abort(); } catch {}
    }
    stateData.controller = null;
    stateData.streaming = false;
    stateData.messages = [];
    releaseStreamWaiters();
    try { localStorage.removeItem(THREAD_KEY); } catch {}
    renderThread();
    resizeInput();
    input.focus();
  }

  async function sendMessage() {
    if (stateData.streaming) return;
    const text = input.value.trim();
    if (!text) return;
    const model = currentModel();
    if (!model) return;
    const runId = ++stateData.runId;
    const userMessage = { role: "user", content: text };
    const replyMessage = {
      role: "assistant",
      content: "",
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
      .map((message) => ({ role: message.role, content: message.role === "assistant" ? stripThinking(message.content) : message.content }))
      .filter((message) => message.content)
      .slice(-40);
    input.value = "";
    resizeInput();
    const empty = thread.querySelector(".ai-empty");
    if (empty) empty.remove();
    const userTurn = createTurn(userMessage);
    const replyTurn = document.createElement("div");
    replyTurn.className = "ai-turn ai-assistant is-loading";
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
    reply.append(makeSkeleton());
    replyTurn.append(meta, reply);
    thread.append(userTurn, replyTurn);
    stateData.streaming = true;
    updateComposer();
    scrollToBottom(true);
    const controller = new AbortController();
    stateData.controller = controller;
    let streamError = null;
    const handleLine = (line) => {
      if (!line || runId !== stateData.runId) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === "delta" && typeof event.text === "string") {
        replyMessage.content += event.text;
      } else if (event.type === "error") {
        streamError = typeof event.message === "string" ? event.message : "The model returned an error.";
      } else if (event.type === "done") replyMessage.finished = true;
    };
    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: model.id, messages: history }),
        signal: controller.signal
      });
      if (runId !== stateData.runId) return;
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
      while (!done && runId === stateData.runId) {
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
      if (buffer.trim() && runId === stateData.runId) handleLine(buffer.trim());
    } catch (error) {
      if (runId !== stateData.runId) return;
      if (error && error.name === "AbortError") {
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
      }
      const message = error && error.message ? error.message : "Something went wrong.";
      if (!replyMessage.content) replyMessage.error = message;
      else replyMessage.content += `\n\nError: ${message}`;
    }
    if (runId !== stateData.runId) return;
    if (streamError) {
      if (!replyMessage.content) replyMessage.error = streamError;
      else replyMessage.content += `\n\nError: ${streamError}`;
    }
    if (!replyMessage.error && !stripThinking(replyMessage.content)) replyMessage.error = "No reply was received.";
    replyMessage.pending = false;
    replyMessage.finished = true;
    finalizeReply(replyMessage, replyTurn, reply);
  }

  async function load() {
    resizeInput();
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

  function resetRunButton() {
    if (!previewState.button) return;
    previewState.button.setAttribute("aria-expanded", "false");
    previewState.button.textContent = "Run";
    previewState.block?.classList.remove("is-open");
  }
  function closePreview() {
    resetRunButton();
    previewPane.hidden = true;
    page.classList.remove("preview-open");
    previewState.block = null;
    previewState.button = null;
    previewState.code = "";
    previewState.language = "";
    try { previewFrame.srcdoc = ""; } catch {}
  }
  function showPreview(block, button) {
    const codeNode = block.querySelector("pre code");
    if (!codeNode) return;
    previewState.block = block;
    previewState.button = button;
    previewState.code = codeNode.textContent || "";
    previewState.language = block.dataset.language || "";
    previewFrame.srcdoc = buildPreview(previewState.code, previewState.language);
    previewLang.textContent = previewState.language ? previewState.language.toUpperCase() : "HTML";
    previewPane.hidden = false;
    page.classList.add("preview-open");
    block.classList.add("is-open");
    button.setAttribute("aria-expanded", "true");
    button.textContent = "Hide";
  }
  thread.addEventListener("click", (event) => {
    const button = event.target.closest(".ai-code-run");
    if (!button) return;
    const block = button.closest(".ai-code");
    if (!block) return;
    if (previewState.block === block && !previewPane.hidden) {
      closePreview();
      return;
    }
    resetRunButton();
    showPreview(block, button);
  });
  page.querySelector(".ai-preview-close").onclick = closePreview;
  page.querySelector(".ai-preview-reload").onclick = () => {
    if (!previewState.block) return;
    previewFrame.srcdoc = buildPreview(previewState.code, previewState.language);
  };

  modelTrigger.onclick = () => {
    modelMenu.hidden = !modelMenu.hidden;
    modelTrigger.setAttribute("aria-expanded", String(!modelMenu.hidden));
  };
  document.addEventListener("pointerdown", (event) => { if (!page.querySelector(".ai-model").contains(event.target)) closeModelMenu(); });
  page.querySelector(".ai-model").addEventListener("keydown", (event) => { if (event.key === "Escape") { closeModelMenu(); modelTrigger.focus(); } });
  composer.addEventListener("submit", (event) => { event.preventDefault(); void sendMessage(); });
  clearButton.onclick = clearChat;
  input.addEventListener("input", () => { resizeInput(); updateComposer(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  });
  // Ask a question from the prompt bar: wait for models and any active reply, then send it.
  async function ask(text) {
    const value = String(text || "").trim();
    if (!value) return;
    await load();
    if (stateData.streaming) await new Promise((resolve) => { streamWaiters.push(resolve); });
    input.value = value;
    resizeInput();
    updateComposer();
    input.focus();
    if (currentModel()) await sendMessage();
  }

  loadThread();
  renderThread();
  resizeInput();
  updateComposer();
  return { page, load, ask };
}
