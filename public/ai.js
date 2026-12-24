const THREAD_KEY = "polestar-ai-thread";
const MODEL_KEY = "polestar-ai-model";
const VISION_KEY = "polestar-ai-vision-model";
const DEFAULT_VISION_PROMPT = "Look at my screen. Answer the question on it. If there is no clear question, describe what is on the screen and tell me what I can do next.";
const AGENT_MAX_STEPS = 80;
const AGENT_SYSTEM_PROMPT = `You are Polestar Agent. You control one website tab that the user picked.
Reply with exactly one JSON object and no other text.
Allowed actions:
{"action":"navigate","url":"https://..."} open a URL in the tab.
{"action":"click","index":12} click an element from the current element list: buttons, links, checkboxes, tabs, menu items and other clickable elements.
{"action":"type","index":4,"text":"hello","submit":true} type into a field. submit is optional; true submits the form.
{"action":"fill","index":4,"text":"hello"} replace the text in a field; use this to fill forms.
{"action":"select","index":7,"value":"Option text or value"} choose an option in a dropdown.
{"action":"press","key":"Enter"} press a key: Enter, Tab, Escape, ArrowDown, ArrowUp, Space and so on.
{"action":"scroll","direction":"down","amount":700} scroll the page.
{"action":"back"}, {"action":"forward"}, {"action":"reload"}
{"action":"done","message":"..."} finish the task and answer the user.
Rules:
- Keep controlling the tab until the user's prompt is fully finished. Do not stop early.
- Do not send done until you checked that the task is complete.
- If an action fails or the reply is unclear, read the page and try another way.
- Use only element indices from the latest observation.
- Do one action per reply. Small steps are best: read, click, read again.
- To fill a form: click a field if needed, use fill or type for each field, use select for dropdowns, click checkboxes or radio buttons, then click the submit button or use submit:true.
- Close cookie banners, sign-in popups and overlays first when they block the page.
- If the user asks a question, answer with {"action":"done","message":"your answer"} without acting.
- When the task is complete, send done with a short summary of what you did.`;
const VISION_CSS = `
.vision-pip { display:flex; flex-direction:column; height:100%; padding:12px; gap:10px; color:#f6f5fb; font-family:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; background:radial-gradient(520px 220px at 82% -8%, rgba(143,92,255,.3), transparent 62%), #131218; }
.vision-pip * { box-sizing:border-box; }
.vision-head { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; flex:none; }
.vision-title { display:flex; align-items:center; gap:7px; font-weight:600; letter-spacing:.01em; white-space:nowrap; }
.vision-dot { width:7px; height:7px; border-radius:50%; background:#57e08a; box-shadow:0 0 0 3px rgba(87,224,138,.18); animation:vision-pulse 1.6s ease-in-out infinite; }
@keyframes vision-pulse { 50% { opacity:.45; } }
.vision-head-right { display:flex; align-items:center; gap:7px; min-width:0; }
.vision-model { color:#a8a6b3; font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:130px; }
.vision-stop { flex:none; height:26px; padding:0 10px; border-radius:8px; border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.06); color:#f6f5fb; font-size:11px; cursor:pointer; }
.vision-stop:hover { background:rgba(255,255,255,.12); }
.vision-preview { position:relative; flex:1; min-height:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; padding:16px; border-radius:12px; overflow-y:auto; background:#0d0d12; border:1px solid rgba(255,255,255,.1); }
.vision-capture { position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; }
.vision-screen-icon { display:grid; place-items:center; width:46px; height:46px; flex:none; border-radius:13px; background:rgba(181,160,255,.16); border:1px solid rgba(181,160,255,.32); color:#d9d0ff; }
.vision-screen-icon svg { width:22px; height:22px; }
.vision-response { width:100%; color:#f6f5fb; font-size:13px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
.vision-response.is-empty { color:#8f8d9a; text-align:center; }
.vision-response.is-loading { color:#b9b6c6; }
.vision-response.is-error { color:#ff9b9b; }
.vision-form { display:flex; gap:6px; align-items:center; flex:none; }
.vision-input { flex:1; min-width:0; height:36px; padding:0 11px; border-radius:10px; border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.05); color:#f6f5fb; font:inherit; font-size:12.5px; outline:none; }
.vision-input:focus { border-color:rgba(255,255,255,.35); }
.vision-input::placeholder { color:#8f8d9a; }
.vision-answer { flex:none; height:36px; padding:0 14px; border:0; border-radius:10px; background:#f6f5fb; color:#14131a; font:inherit; font-size:12.5px; font-weight:600; cursor:pointer; }
.vision-answer:hover { opacity:.86; }
.vision-answer:disabled { opacity:.45; cursor:default; }
`;

function parseAgentAction(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const candidates = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) candidates.push(fence[1].trim());
  candidates.push(text);
  const start = text.indexOf("{");
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const character = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0) { candidates.push(text.slice(start, i + 1)); break; }
      }
    }
  }
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value) && typeof value.action === "string") return value;
    } catch {}
  }
  return null;
}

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

export function createAiPage({ icon, onRender, agent = null }) {
  const page = document.createElement("section");
  page.className = "ai-page";
  page.innerHTML = `<div class="ai-main">
    <header class="ai-toolbar">
      <div class="ai-toolbar-left">
        <div class="ai-model">
          <button class="ai-model-trigger" type="button" aria-haspopup="listbox" aria-expanded="false"><img class="ai-model-logo" alt="" hidden><span class="ai-model-label">Loading models…</span></button>
          <div class="ai-model-menu" role="listbox" hidden></div>
        </div>
        <button class="ai-agent-toggle" type="button" aria-pressed="false" title="Pick a website tab for the Agent to control"><span class="ai-agent-icon"></span><span>Agent</span></button>
      </div>
      <button class="ai-clear" type="button" aria-label="Clear chat"><span class="ai-clear-icon"></span><span>Clear chat</span></button>
    </header>
    <div class="ai-state" role="status">Loading models…</div>
    <div class="ai-thread" aria-live="polite"></div>
    <form class="ai-composer" autocomplete="off">
      <textarea rows="1" maxlength="16000" placeholder="Type a prompt" aria-label="Prompt"></textarea>
      <button class="ai-action ai-vision" type="button" aria-label="Share screen" aria-pressed="false" title="Share your screen with a Vision model"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect width="20" height="14" x="2" y="3" rx="2"></rect><line x1="8" x2="16" y1="21" y2="21"></line><line x1="12" x2="12" y1="17" y2="21"></line></svg></button>
      <button class="ai-action ai-send" type="submit" aria-label="Send" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
    </form>
  </div>
  <div class="ai-agent-picker" hidden>
    <div class="ai-agent-picker-card" role="dialog" aria-modal="true" aria-labelledby="ai-agent-picker-title">
      <header class="ai-agent-picker-head">
        <div><strong id="ai-agent-picker-title">Which tab should the Agent control?</strong><span>Pick a website tab. The Agent keeps working there until it finishes your prompt.</span></div>
        <button type="button" class="ai-agent-picker-close" aria-label="Close">×</button>
      </header>
      <div class="ai-agent-picker-list"></div>
    </div>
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
  page.querySelector(".ai-agent-icon").append(icon("bot"));
  const modelTrigger = page.querySelector(".ai-model-trigger");
  const modelLogo = page.querySelector(".ai-model-logo");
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
  const visionButton = page.querySelector(".ai-vision");
  const agentToggle = page.querySelector(".ai-agent-toggle");
  const agentPicker = page.querySelector(".ai-agent-picker");
  const agentTabList = page.querySelector(".ai-agent-picker-list");
  const agentPickerClose = page.querySelector(".ai-agent-picker-close");
  const clearButton = page.querySelector(".ai-clear");

  const stateData = { messages: [], models: [], model: "", defaultModel: "", streaming: false, controller: null, runId: 0, agentMode: false };
  const vision = { active: false, stream: null, pipWindow: null, root: null, video: null, input: null, answer: null, modelEl: null, responseEl: null, cleanup: null };
  let loaded = false;
  let loading = null;
  const streamWaiters = [];
  const releaseStreamWaiters = () => { while (streamWaiters.length) streamWaiters.shift()(); };

  function currentModel() {
    return stateData.models.find((model) => model.id === stateData.model) || stateData.models[0] || null;
  }

  function modelIcon(model) {
    return (model && (model.makerLogo || model.logo)) || "";
  }

  function agentTargetInfo() {
    if (!agent || typeof agent.target !== "function") return null;
    try { return agent.target(); } catch { return null; }
  }

  function visionModel() {
    const visionModels = stateData.models.filter((model) => model.vision);
    if (!visionModels.length) return null;
    let saved = "";
    try { saved = localStorage.getItem(VISION_KEY) || ""; } catch {}
    return visionModels.find((model) => model.id === saved)
      || visionModels.find((model) => model.id === stateData.model)
      || visionModels.find((model) => model.id === stateData.defaultModel)
      || visionModels[0];
  }

  function ensureVisionModel() {
    const current = currentModel();
    if (current && current.vision) {
      try { localStorage.setItem(VISION_KEY, current.id); } catch {}
      return current;
    }
    const next = visionModel();
    if (!next) return null;
    stateData.model = next.id;
    try { localStorage.setItem(MODEL_KEY, next.id); localStorage.setItem(VISION_KEY, next.id); } catch {}
    updateTrigger();
    return next;
  }

  function formatObservation(observation) {
    const lines = [];
    lines.push(`URL: ${observation.url || "(unknown)"}`);
    lines.push(`Title: ${observation.title || "(none)"}`);
    if (observation.scroll) lines.push(`Page: ${observation.scroll}`);
    lines.push("", "Interactive elements:");
    if (observation.elements && observation.elements.length) lines.push(...observation.elements);
    else lines.push("(none found)");
    lines.push("", "Page text:", observation.text || "(empty)");
    return lines.join("\n");
  }

  function pushNotice(text) {
    const notice = document.createElement("div");
    notice.className = "ai-notice";
    notice.textContent = text;
    thread.append(notice);
    scrollToBottom(true);
    setTimeout(() => { try { notice.remove(); } catch {} }, 6000);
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
      if (message.images && message.images.length) {
        const images = document.createElement("div");
        images.className = "ai-user-images";
        for (const url of message.images) {
          const image = document.createElement("img");
          image.src = url;
          image.alt = "Shared image";
          images.append(image);
        }
        turn.append(images);
      }
      if (message.content) {
        const text = document.createElement("div");
        text.className = "ai-user-text";
        text.textContent = message.content;
        turn.append(text);
      }
      return turn;
    }
    turn.className = "ai-turn ai-assistant";
    if (message.pending) turn.classList.add("is-loading");
    const meta = document.createElement("div");
    meta.className = "ai-turn-meta";
    const logo = currentModel();
    const logoUrl = message.logo || (logo && modelIcon(logo));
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
    clearButton.disabled = !stateData.messages.length && !stateData.streaming;
    agentToggle.disabled = stateData.streaming;
    const target = stateData.agentMode ? agentTargetInfo() : null;
    const targetTitle = target && target.title ? (target.title.length > 28 ? `${target.title.slice(0, 27)}…` : target.title) : "";
    input.placeholder = stateData.agentMode ? (targetTitle ? `Tell the Agent what to do in ${targetTitle}…` : "Tell the Agent what to do…") : "Type a prompt";
    page.classList.toggle("agent-mode", stateData.agentMode);
  }

  function updateVisionUi() {
    page.classList.toggle("vision-active", vision.active);
    visionButton.classList.toggle("is-active", vision.active);
    visionButton.setAttribute("aria-pressed", String(vision.active));
    if (vision.modelEl) {
      const model = currentModel();
      vision.modelEl.textContent = model ? model.name : "";
    }
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = `${Math.max(input.scrollHeight, 40)}px`;
  }

  function updateTrigger() {
    const model = currentModel();
    if (model) {
      modelLabel.textContent = model.name;
      const logo = modelIcon(model);
      if (logo) {
        modelLogo.src = logo;
        modelLogo.alt = model.maker ? `${model.maker} logo` : (model.name ? `${model.name} logo` : "");
        modelLogo.hidden = false;
      } else {
        modelLogo.hidden = true;
      }
    }
    for (const button of modelMenu.querySelectorAll("[data-model]")) button.setAttribute("aria-selected", String(button.dataset.model === stateData.model));
    updateVisionUi();
  }

  function closeModelMenu() {
    modelMenu.hidden = true;
    modelTrigger.setAttribute("aria-expanded", "false");
  }

  function buildModelMenu() {
    modelMenu.replaceChildren();
    const providers = [];
    const byProvider = new Map();
    for (const model of stateData.models) {
      const key = model.provider || model.providerName || "ai";
      if (!byProvider.has(key)) {
        const entry = { key, name: model.providerName || key, logo: "", models: [] };
        byProvider.set(key, entry);
        providers.push(entry);
      }
      const group = byProvider.get(key);
      group.models.push(model);
      if (!group.logo && model.logo) group.logo = model.logo;
    }
    const active = currentModel();
    const activeProvider = active ? active.provider : "";
    for (const provider of providers) {
      const details = document.createElement("details");
      details.className = "ai-provider-group";
      details.dataset.provider = provider.key;
      details.open = provider.key === activeProvider;
      const summary = document.createElement("summary");
      summary.className = "ai-provider-head";
      if (provider.logo) {
        const image = document.createElement("img");
        image.className = "ai-provider-logo";
        image.src = provider.logo;
        image.alt = "";
        summary.append(image);
      }
      const providerName = document.createElement("span");
      providerName.textContent = provider.name;
      const count = document.createElement("span");
      count.className = "ai-provider-count";
      count.textContent = String(provider.models.length);
      const chevron = document.createElement("span");
      chevron.className = "ai-provider-chevron";
      chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
      summary.append(providerName, count, chevron);
      details.append(summary);
      const list = document.createElement("div");
      list.className = "ai-provider-models";
      for (const model of provider.models) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.model = model.id;
        button.setAttribute("role", "option");
        const iconUrl = modelIcon(model);
        if (iconUrl) {
          const maker = document.createElement("img");
          maker.className = "ai-maker-logo";
          maker.src = iconUrl;
          maker.alt = model.maker ? `${model.maker} logo` : "";
          maker.title = model.maker || "";
          button.append(maker);
        }
        const label = document.createElement("span");
        label.className = "ai-model-option";
        const nameRow = document.createElement("span");
        nameRow.className = "ai-model-name-row";
        const strong = document.createElement("strong");
        strong.textContent = model.name;
        nameRow.append(strong);
        if (model.vision) {
          const tag = document.createElement("span");
          tag.className = "ai-model-tag";
          tag.textContent = "Vision";
          nameRow.append(tag);
        }
        label.append(nameRow);
        button.append(label, icon("check"));
        button.onclick = () => {
          stateData.model = model.id;
          try { localStorage.setItem(MODEL_KEY, model.id); } catch {}
          if (model.vision) { try { localStorage.setItem(VISION_KEY, model.id); } catch {} }
          updateTrigger();
          updateVisionUi();
          closeModelMenu();
        };
        list.append(button);
      }
      details.append(list);
      modelMenu.append(details);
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
    if (message.fromVision && vision.active) {
      const failed = Boolean(message.error && !message.content);
      setVisionResponse(failed ? message.error : stripThinking(message.content), { error: failed });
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

  async function sendMessage(options = {}) {
    if (stateData.streaming) return;
    const fromVision = Boolean(options.fromVision);
    const text = String(options.text ?? input.value).trim();
    const images = Array.isArray(options.images) ? options.images.filter((value) => typeof value === "string" && value).slice(0, 2) : [];
    if (!text && !images.length) return;
    if (stateData.agentMode && !fromVision && !images.length) return runAgent(text);
    let model = currentModel();
    if (!model) return;
    if (images.length) {
      model = ensureVisionModel();
      if (!model) {
        const base = currentModel();
        stateData.messages.push(
          { role: "user", content: text, images },
          { role: "assistant", content: "", error: "No Vision model is available.", model: base?.id || "", providerName: base?.providerName || "AI", logo: base?.logo || "" }
        );
        renderThread();
        return;
      }
    }
    const runId = ++stateData.runId;
    const userMessage = { role: "user", content: text, images: images.length ? images : undefined };
    const replyMessage = {
      role: "assistant",
      content: "",
      pending: true,
      finished: false,
      fromVision: Boolean(fromVision),
      model: model.id,
      providerName: model.providerName,
      logo: modelIcon(model)
    };
    stateData.messages.push(userMessage, replyMessage);
    const history = stateData.messages
      .slice(0, -1)
      .filter((message) => !message.error && !message.pending && message.content)
      .map((message) => ({
        role: message.role,
        content: message.role === "assistant" ? stripThinking(message.content) : message.content,
        ...(message.role === "user" && message.images && message.images.length ? { images: message.images } : {})
      }))
      .filter((message) => message.content)
      .slice(-40);
    if (!fromVision) {
      input.value = "";
      resizeInput();
    }
    const empty = thread.querySelector(".ai-empty");
    if (empty) empty.remove();
    const userTurn = createTurn(userMessage);
    const replyTurn = document.createElement("div");
    replyTurn.className = "ai-turn ai-assistant is-loading";
    const meta = document.createElement("div");
    meta.className = "ai-turn-meta";
    const metaLogo = modelIcon(model);
    if (metaLogo) {
      const image = document.createElement("img");
      image.className = "ai-provider-logo";
      image.src = metaLogo;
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
    if (fromVision && vision.active) setVisionResponse("Thinking…", { loading: true });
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
        if (fromVision && vision.active) {
          const clean = stripThinking(replyMessage.content);
          if (clean) setVisionResponse(clean, { loading: true });
        }
      } else if (event.type === "error") {
        streamError = typeof event.message === "string" ? event.message : "The model returned an error.";
        if (fromVision && vision.active) setVisionResponse(streamError, { error: true });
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
          if (fromVision && vision.active) setVisionResponse("Stopped.", {});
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

  async function completeChat({ model, messages, system, signal, onDelta }) {
    const response = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.id, messages, ...(system ? { system } : {}) }),
      signal
    });
    if (!response.ok) {
      let message = `Request failed (${response.status}).`;
      try { const data = await response.json(); if (data && typeof data.error === "string") message = data.error; } catch {}
      throw new Error(message);
    }
    if (!response.body) throw new Error("This browser cannot read the reply stream.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let errorText = "";
    const handleLine = (line) => {
      if (!line) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === "delta" && typeof event.text === "string") { if (onDelta) onDelta(event.text); }
      else if (event.type === "error") errorText = typeof event.message === "string" ? event.message : "The model returned an error.";
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        handleLine(buffer.slice(0, newline).trim());
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer.trim());
    if (errorText) throw new Error(errorText);
  }

  async function runAgent(text) {
    if (stateData.streaming) return;
    if (!agent) { pushNotice("Agent mode is not available."); return; }
    if (typeof agent.target === "function" && !agent.target()) {
      pushNotice("Pick a website tab for the Agent first. Click Agent, then choose a tab.");
      return;
    }
    const model = currentModel();
    if (!model) return;
    const runId = ++stateData.runId;
    const userMessage = { role: "user", content: text };
    const replyMessage = { role: "assistant", content: "", pending: true, finished: false, model: model.id, providerName: model.providerName, logo: modelIcon(model) };
    stateData.messages.push(userMessage, replyMessage);
    input.value = "";
    resizeInput();
    const empty = thread.querySelector(".ai-empty");
    if (empty) empty.remove();
    const userTurn = createTurn(userMessage);
    const replyTurn = document.createElement("div");
    replyTurn.className = "ai-turn ai-assistant is-loading";
    const meta = document.createElement("div");
    meta.className = "ai-turn-meta";
    const metaLogo = modelIcon(model);
    if (metaLogo) {
      const image = document.createElement("img");
      image.className = "ai-provider-logo";
      image.src = metaLogo;
      image.alt = "";
      meta.append(image);
    }
    const metaName = document.createElement("span");
    metaName.textContent = `Agent · ${model.providerName || "AI"}`;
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
    const steps = [];
    let finalText = "";
    const renderAgent = (status) => {
      const parts = [];
      if (steps.length) parts.push(steps.map((line) => `- ${line}`).join("\n"));
      if (status) parts.push(status);
      reply.innerHTML = renderMarkdown(parts.join("\n\n") || "Working…");
      scrollToBottom();
    };
    renderAgent("Reading the website tab…");
    try {
      let observation = await agent.observe();
      if (runId !== stateData.runId) return;
      if (!observation || !observation.ok) throw new Error((observation && observation.error) || "Could not read the website tab.");
      const taskPrefix = `Task: ${text}`;
      const conversation = [{ role: "user", content: `${taskPrefix}\n\nObservation 1:\n${formatObservation(observation)}` }];
      let step = 0;
      let invalidReplies = 0;
      while (step < AGENT_MAX_STEPS && runId === stateData.runId) {
        step += 1;
        renderAgent("Thinking…");
        let raw = "";
        await completeChat({ model, messages: conversation, system: AGENT_SYSTEM_PROMPT, signal: controller.signal, onDelta: (chunk) => { raw += chunk; } });
        if (runId !== stateData.runId) return;
        const action = parseAgentAction(raw);
        if (!action) {
          invalidReplies += 1;
          if (invalidReplies >= 3) { finalText = stripThinking(raw).trim() || "I could not decide the next action."; break; }
          conversation.push({ role: "assistant", content: raw });
          conversation.push({ role: "user", content: `${taskPrefix}\n\nThat reply was not a valid JSON action. Reply with exactly one JSON object. Keep controlling the tab and do not stop until the task is complete.` });
          continue;
        }
        invalidReplies = 0;
        const verb = String(action.action || "").toLowerCase();
        if (verb === "done") { finalText = String(action.message || "").trim() || "Done."; break; }
        renderAgent("Working…");
        const result = await agent.act(action);
        if (runId !== stateData.runId) return;
        if (result && result.ok) {
          steps.push(result.detail || "Step done");
          renderAgent("Reading the page…");
          const nextObs = result.observation && result.observation.ok ? result.observation : await agent.observe();
          if (!nextObs || !nextObs.ok) throw new Error((nextObs && nextObs.error) || "The website tab is not readable now.");
          conversation.push({ role: "assistant", content: raw });
          conversation.push({ role: "user", content: `${taskPrefix}\n\nObservation ${step + 1} after your action:\n${formatObservation(nextObs)}` });
        } else {
          const detail = (result && result.detail) || "The action failed.";
          steps.push(`Could not: ${detail}`);
          renderAgent("Reading the page…");
          const nextObs = result && result.observation && result.observation.ok ? result.observation : await agent.observe();
          if (!nextObs || !nextObs.ok) throw new Error((nextObs && nextObs.error) || "The website tab is not readable now.");
          conversation.push({ role: "assistant", content: raw });
          conversation.push({ role: "user", content: `${taskPrefix}\n\nObservation ${step + 1} after your action failed (${detail}):\n${formatObservation(nextObs)}` });
        }
      }
      if (!finalText && runId === stateData.runId) finalText = `I reached the step limit (${AGENT_MAX_STEPS} steps) before finishing. Tell me to continue and I will keep going.`;
    } catch (error) {
      if (runId !== stateData.runId) return;
      if (error && error.name === "AbortError") {
        if (!steps.length) {
          const index = stateData.messages.indexOf(replyMessage);
          if (index >= 0) stateData.messages.splice(index, 1);
          replyTurn.remove();
          finishStream();
          if (!stateData.messages.length) renderEmpty();
          return;
        }
        finalText = "Stopped.";
      } else {
        const message = error && error.message ? error.message : "Something went wrong.";
        if (steps.length) finalText = `Stopped: ${message}`;
        else replyMessage.error = message;
      }
    }
    if (runId !== stateData.runId) return;
    if (!replyMessage.error) {
      const stepMarkdown = steps.length ? steps.map((line) => `- ${String(line).replace(/[`*_]/g, "")}`).join("\n") : "";
      replyMessage.content = [stepMarkdown, finalText].filter(Boolean).join("\n\n");
      if (!replyMessage.content) replyMessage.error = "No reply was received.";
    }
    replyMessage.pending = false;
    replyMessage.finished = true;
    finalizeReply(replyMessage, replyTurn, reply);
  }

  function captureVisionFrame() {
    const video = vision.video;
    if (!video || !video.videoWidth || !video.videoHeight) return "";
    const scale = Math.min(1, 1280 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    try { ctx.drawImage(video, 0, 0, canvas.width, canvas.height); } catch { return ""; }
    let url = canvas.toDataURL("image/webp", 0.82);
    if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/png");
    if (url.length > 8_000_000) {
      const factor = Math.sqrt(6_000_000 / url.length);
      const small = document.createElement("canvas");
      small.width = Math.max(1, Math.round(canvas.width * factor));
      small.height = Math.max(1, Math.round(canvas.height * factor));
      const smallCtx = small.getContext("2d");
      if (smallCtx) {
        smallCtx.drawImage(canvas, 0, 0, small.width, small.height);
        url = small.toDataURL("image/webp", 0.7);
        if (!url.startsWith("data:image/webp")) url = small.toDataURL("image/png");
      }
    }
    return url;
  }

  function setVisionResponse(text, options = {}) {
    const element = vision.responseEl;
    if (!element) return;
    element.classList.toggle("is-loading", Boolean(options.loading));
    element.classList.toggle("is-error", Boolean(options.error));
    element.classList.toggle("is-empty", Boolean(options.empty));
    element.textContent = text || "";
    try { element.scrollTop = element.scrollHeight; } catch {}
  }

  function buildVisionRoot(doc) {
    const root = doc.createElement("div");
    root.className = "vision-pip";
    root.innerHTML = `<div class="vision-head"><div class="vision-title"><span class="vision-dot"></span><span>Vision · live</span></div><div class="vision-head-right"><span class="vision-model"></span><button type="button" class="vision-stop" title="Stop sharing">Stop</button></div></div><div class="vision-preview"><video class="vision-capture" autoplay muted playsinline></video><div class="vision-screen-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8M12 16v4"></path></svg></div><div class="vision-response is-empty" aria-live="polite">Ask about your screen. Answers show here.</div></div><form class="vision-form"><input class="vision-input" type="text" placeholder="Ask about your screen, or leave empty" autocomplete="off" maxlength="2000"><button type="submit" class="vision-answer">Answer</button></form>`;
    return root;
  }

  function closeVisionPip() {
    if (vision.cleanup) {
      const cleanup = vision.cleanup;
      vision.cleanup = null;
      try { cleanup(); } catch {}
    }
    vision.root = null;
    vision.video = null;
    vision.input = null;
    vision.answer = null;
    vision.modelEl = null;
    vision.responseEl = null;
    vision.pipWindow = null;
  }

  async function openVisionPip() {
    closeVisionPip();
    let doc = document;
    let pipWindow = null;
    try {
      if ("documentPictureInPicture" in window) {
        pipWindow = await window.documentPictureInPicture.requestWindow({ width: 380, height: 340 });
        doc = pipWindow.document;
        doc.documentElement.style.cssText = "height:100%;background:#111116;color-scheme:dark";
        doc.body.style.cssText = "margin:0;height:100vh;overflow:hidden;background:#111116";
        const title = doc.createElement("title");
        title.textContent = "Polestar Vision";
        doc.head.append(title);
        const style = doc.createElement("style");
        style.textContent = VISION_CSS;
        doc.head.append(style);
        pipWindow.addEventListener("pagehide", () => { if (vision.pipWindow === pipWindow) stopVision(); });
      }
    } catch (error) {
      console.warn("Vision PiP failed", error);
      pipWindow = null;
      doc = document;
    }
    if (!pipWindow) {
      if (!document.getElementById("ai-vision-style")) {
        const style = document.createElement("style");
        style.id = "ai-vision-style";
        style.textContent = VISION_CSS;
        document.head.append(style);
      }
      doc = document;
    }
    const root = buildVisionRoot(doc);
    if (pipWindow) {
      root.style.height = "100vh";
      doc.body.append(root);
    } else {
      root.classList.add("ai-vision-pip");
      page.append(root);
    }
    const video = root.querySelector("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = vision.stream;
    try { await video.play(); } catch {}
    vision.pipWindow = pipWindow;
    vision.root = root;
    vision.video = video;
    vision.input = root.querySelector(".vision-input");
    vision.answer = root.querySelector(".vision-answer");
    vision.modelEl = root.querySelector(".vision-model");
    vision.responseEl = root.querySelector(".vision-response");
    vision.cleanup = () => {
      try { root.remove(); } catch {}
      if (pipWindow && !pipWindow.closed) { try { pipWindow.close(); } catch {} }
    };
    root.querySelector(".vision-stop").onclick = () => stopVision();
    root.querySelector(".vision-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void answerVision();
    });
    updateVisionUi();
    try { vision.input.focus(); } catch {}
  }

  function stopVision() {
    if (!vision.active) return;
    vision.active = false;
    closeVisionPip();
    if (vision.stream) {
      const stream = vision.stream;
      vision.stream = null;
      try { for (const track of stream.getTracks()) track.stop(); } catch {}
    }
    updateVisionUi();
  }

  async function startVision() {
    if (vision.active) { stopVision(); return; }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
      pushNotice("Screen sharing is not available in this browser.");
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    } catch (error) {
      if (error && error.name !== "NotAllowedError" && error.name !== "AbortError") {
        pushNotice(`Screen sharing failed: ${error.message || error.name}`);
      }
      return;
    }
    vision.stream = stream;
    vision.active = true;
    const track = stream.getVideoTracks()[0];
    if (track) track.addEventListener("ended", () => { if (vision.stream === stream) stopVision(); }, { once: true });
    if (!stateData.models.length) await load();
    const model = currentModel();
    if (!model || !model.vision) {
      const next = ensureVisionModel();
      if (!next) pushNotice("No Vision model is available.");
    } else {
      try { localStorage.setItem(VISION_KEY, model.id); } catch {}
    }
    updateVisionUi();
    await openVisionPip();
    updateVisionUi();
  }

  async function answerVision() {
    if (stateData.streaming || !vision.active) return;
    const custom = vision.input ? vision.input.value.trim() : "";
    const image = captureVisionFrame();
    if (!image) {
      if (vision.input) {
        vision.input.value = "";
        vision.input.placeholder = "Screen is not ready yet, try again";
      }
      return;
    }
    if (vision.input) {
      vision.input.value = "";
      vision.input.placeholder = "Ask about your screen, or leave empty";
    }
    const model = currentModel();
    if (!model || !model.vision) ensureVisionModel();
    updateVisionUi();
    setVisionResponse("Thinking…", { loading: true });
    await sendMessage({ text: custom || DEFAULT_VISION_PROMPT, images: [image], fromVision: true });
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
        stateData.defaultModel = data.default || models[0].id;
        let saved = "";
        try { saved = localStorage.getItem(MODEL_KEY) || ""; } catch {}
        stateData.model = models.some((model) => model.id === saved) ? saved : data.default || models[0].id;
        buildModelMenu();
        updateVisionUi();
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
  visionButton.onclick = () => { void startVision(); };
  function closeAgentPicker() {
    if (agentPicker) agentPicker.hidden = true;
  }
  function chooseAgentTab(tab) {
    if (!agent || typeof agent.selectTab !== "function") return;
    if (!agent.selectTab(tab.id)) return;
    stateData.agentMode = true;
    agentToggle.setAttribute("aria-pressed", "true");
    agentToggle.classList.add("is-active");
    closeAgentPicker();
    updateComposer();
    input.focus();
  }
  function openAgentPicker() {
    agentTabList.replaceChildren();
    const available = agent && typeof agent.tabs === "function" ? agent.tabs() : [];
    const current = agentTargetInfo();
    if (!available.length) {
      const empty = document.createElement("p");
      empty.className = "ai-agent-picker-empty";
      empty.textContent = "Open a website tab first. The Agent controls website tabs, not internal pages.";
      agentTabList.append(empty);
    } else {
      for (const tab of available) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ai-agent-tab";
        button.dataset.tabId = tab.id;
        const iconWrap = document.createElement("span");
        iconWrap.className = "ai-agent-tab-icon";
        iconWrap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
        const copy = document.createElement("span");
        copy.className = "ai-agent-tab-copy";
        const title = document.createElement("strong");
        title.textContent = tab.title || "Untitled tab";
        const url = document.createElement("small");
        url.textContent = tab.url || "";
        copy.append(title, url);
        button.append(iconWrap, copy);
        if (current && current.id === tab.id) {
          const mark = document.createElement("span");
          mark.className = "ai-agent-tab-current";
          mark.textContent = "Selected";
          button.append(mark);
        }
        button.onclick = () => chooseAgentTab(tab);
        agentTabList.append(button);
      }
    }
    agentPicker.hidden = false;
    agentPicker.querySelector(".ai-agent-tab")?.focus();
  }
  agentToggle.onclick = () => {
    if (stateData.agentMode) {
      stateData.agentMode = false;
      agentToggle.setAttribute("aria-pressed", "false");
      agentToggle.classList.remove("is-active");
      closeAgentPicker();
      updateComposer();
      input.focus();
      return;
    }
    if (agent && typeof agent.tabs === "function") {
      openAgentPicker();
      return;
    }
    stateData.agentMode = true;
    agentToggle.setAttribute("aria-pressed", "true");
    agentToggle.classList.add("is-active");
    updateComposer();
    input.focus();
  };
  agentPickerClose.onclick = closeAgentPicker;
  agentPicker.addEventListener("click", (event) => { if (event.target === agentPicker) closeAgentPicker(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !agentPicker.hidden) { closeAgentPicker(); agentToggle.focus(); } });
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
