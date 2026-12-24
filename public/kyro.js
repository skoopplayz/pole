const OTTAPLAY = "https://www.ottaplay.com";
const LOGIN_URL = OTTAPLAY + "/login?redirect_uri=" + encodeURIComponent(OTTAPLAY + "/#/platform/cloudgame");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STEPS = [
  { id: "open", label: "Connecting", title: "Preparing your game", text: "Getting everything ready…" },
  { id: "account", label: "Setting up", title: "Setting up your game", text: "This can take a moment…" },
  { id: "verify", label: "Checking", title: "Checking your session", text: "This can take a moment…" },
  { id: "email", label: "Waiting", title: "Waiting for your game", text: "This can take up to a minute." },
  { id: "register", label: "Finishing", title: "Finishing setup", text: "Almost ready…" },
  { id: "queue", label: "Queue", title: "In the queue", text: "Waiting for a free slot…" },
  { id: "launch", label: "Starting", title: "Starting the game", text: "Loading your game…" }
];

// Ottaplay does not give a wait time, so estimate it from how the queue moves.
const QUEUE_ESTIMATE_WINDOW = 8 * 60 * 1000;
const QUEUE_MAX_WAIT = 30 * 60 * 1000;

function createQueueTracker(now = () => Date.now()) {
  const startedAt = now();
  const samples = [];
  let position = 0;
  let lastChangeAt = startedAt;
  return {
    startedAt,
    update(pos) {
      const value = Math.max(1, Math.round(Number(pos)) || 1);
      if (value !== position) {
        position = value;
        lastChangeAt = now();
      }
      samples.push({ at: lastChangeAt, pos: position });
      while (samples.length > 2 && now() - samples[0].at > QUEUE_ESTIMATE_WINDOW) samples.shift();
    },
    get position() { return position; },
    get lastChangeAt() { return lastChangeAt; },
    estimate() {
      if (position <= 1) return { kind: "queued", position, readyIn: 0, readyAt: null, rate: 0 };
      let readyIn = null;
      let readyAt = null;
      let rate = 0;
      // Use the first and last samples: the position moved from first to last over that time.
      if (samples.length > 1 && samples[samples.length - 1].pos < samples[0].pos) {
        const moved = samples[0].pos - samples[samples.length - 1].pos;
        const minutes = (samples[samples.length - 1].at - samples[0].at) / 60000;
        if (moved > 0 && minutes > 0.05) {
          rate = moved / minutes;
          readyIn = Math.max(1, Math.ceil((position - 1) / rate));
          readyAt = now() + readyIn * 60000;
        }
      }
      return { kind: "queued", position, readyIn, readyAt, rate };
    }
  };
}

function fatal(message) {
  const error = new Error(message);
  error.kyroFatal = true;
  return error;
}

function randomHex(bytes) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, (value) => value.toString(16).padStart(2, "0")).join("");
}

function frameDocument(iframe) {
  try {
    const doc = iframe.contentDocument;
    if (!doc || doc.URL === "about:blank") return null;
    return doc;
  } catch {
    return null;
  }
}

// Restyle Ottaplay's in-game settings modal with the Polestar settings look and Polestar fonts.
const SETTINGS_STYLE_ID = "polestar-ottasettings";
const SETTINGS_FONT_ID = "polestar-ottafonts";
const SETTINGS_STYLE = `
#videoSetting { position:fixed !important; inset:0 !important; width:100% !important; height:100% !important; z-index:2147483000 !important; color:#f4f3f9; font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif !important; -webkit-font-smoothing:antialiased; -moz-osx-font-smoothing:grayscale; }
#videoSetting * { box-sizing:border-box; }
#videoSetting .mask { position:absolute !important; inset:0 !important; width:100% !important; height:100% !important; background:radial-gradient(ellipse at 50% 18%, rgba(148,102,255,.22), transparent 58%), rgba(4,4,7,.62) !important; backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); animation:ps-fade .28s ease both; }
#videoSetting .main_option { position:absolute !important; top:50% !important; left:50% !important; transform:translate(-50%,-50%); width:min(430px,calc(100vw - 32px)) !important; height:auto !important; max-height:calc(100vh - 40px); overflow:auto; padding:22px 22px 8px !important; border:1px solid rgba(255,255,255,.11) !important; border-radius:22px !important; background:linear-gradient(165deg,#1d1c25,#131219) !important; box-shadow:0 34px 90px rgba(0,0,0,.72), inset 0 1px 0 rgba(255,255,255,.08) !important; color:#f4f3f9 !important; animation:ps-pop .42s cubic-bezier(.22,1.35,.36,1) both; }
#videoSetting .main_option.isPhone { width:min(430px,calc(100vw - 24px)) !important; height:auto !important; max-height:calc(100vh - 28px); }
#videoSetting .main_option::before { content:"Game settings"; display:block; margin:0 44px 16px 0; font-size:21px; font-weight:600; letter-spacing:-.035em; color:#f7f6fc; }
#videoSetting .main_option .setting-close { position:absolute !important; top:16px !important; right:16px !important; width:34px !important; height:34px !important; padding:0 !important; border:1px solid rgba(255,255,255,.09) !important; border-radius:11px !important; background:rgba(255,255,255,.06) !important; color:#b8b5c6 !important; font-size:20px !important; line-height:1 !important; display:grid !important; place-items:center; transition:transform .3s cubic-bezier(.34,1.56,.64,1), background .2s, color .2s !important; }
#videoSetting .main_option .setting-close:hover { background:rgba(255,255,255,.14) !important; color:#fff !important; transform:scale(1.08) rotate(6deg); }
#videoSetting .main_option .setting-close:active { transform:scale(.9); }
#videoSetting .main_option .option_select { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px 14px; margin:0 0 12px !important; padding:14px 15px !important; border:1px solid rgba(255,255,255,.07); border-radius:15px; background:rgba(255,255,255,.035); }
#videoSetting .option_select .option_tit { display:block !important; width:100% !important; margin:0; font-size:11.5px; font-weight:600; letter-spacing:.035em; text-transform:uppercase; color:#9692a4 !important; }
#videoSetting .option_select > span { display:inline-flex; align-items:center; min-width:0 !important; max-width:none !important; font-size:13px; font-weight:500; color:#eceaf4 !important; }
#videoSetting .option_select .el-radio-group { display:flex !important; flex-wrap:wrap; gap:8px; }
#videoSetting .el-radio-button { margin:0 !important; }
#videoSetting .el-radio-button__inner { height:auto !important; min-height:36px; padding:8px 14px !important; display:inline-flex !important; align-items:center; justify-content:center; border:1px solid rgba(255,255,255,.1) !important; border-radius:11px !important; background:rgba(255,255,255,.055) !important; color:#dcd9e8 !important; font-size:12.5px !important; font-weight:500 !important; line-height:1.1 !important; box-shadow:none !important; cursor:pointer; transition:transform .3s cubic-bezier(.34,1.56,.64,1), background .2s, color .2s, border-color .2s, box-shadow .2s !important; }
#videoSetting .el-radio-button__inner:hover { background:rgba(255,255,255,.12) !important; color:#fff !important; transform:translateY(-1px) scale(1.04); }
#videoSetting .el-radio-button__orig-radio:checked + .el-radio-button__inner { background:linear-gradient(145deg,#c1aeff,#8f6bff) !important; border-color:transparent !important; color:#14111d !important; font-weight:600 !important; box-shadow:0 8px 20px rgba(143,107,255,.38) !important; }
#videoSetting .el-radio-button__orig-radio:focus-visible + .el-radio-button__inner { outline:2px solid #b9a6ff; outline-offset:2px; }
#videoSetting .option_select a, #videoSetting .option_select a.btn { display:inline-flex !important; align-items:center; justify-content:center; width:auto !important; height:34px !important; margin:0 !important; padding:0 16px !important; border-radius:999px !important; background:linear-gradient(145deg,#c1aeff,#8f6bff) !important; color:#14111d !important; font-size:12px !important; font-weight:600 !important; line-height:1 !important; text-decoration:none !important; box-shadow:0 8px 20px rgba(143,107,255,.3) !important; transition:transform .3s cubic-bezier(.34,1.56,.64,1), box-shadow .2s !important; }
#videoSetting .option_select a:hover { transform:translateY(-1px) scale(1.04) !important; }
#videoSetting .footbtn { display:flex !important; justify-content:flex-end; gap:9px; margin:4px 0 0; padding:14px 0 12px !important; border-top:1px solid rgba(255,255,255,.08) !important; }
#videoSetting .footbtn button { height:40px; margin:0 !important; padding:0 18px !important; border:1px solid rgba(255,255,255,.11) !important; border-radius:12px !important; background:rgba(255,255,255,.06) !important; color:#f1effa !important; font-size:12.5px !important; font-weight:500 !important; line-height:1 !important; cursor:pointer; transition:transform .3s cubic-bezier(.34,1.56,.64,1), background .2s, border-color .2s !important; }
#videoSetting .footbtn button:hover { background:rgba(255,255,255,.13) !important; transform:translateY(-1px) scale(1.04); }
#videoSetting .footbtn button:active { transform:scale(.94); }
#videoSetting .footbtn button:last-child { background:rgba(255,92,92,.12) !important; border-color:rgba(255,92,92,.28) !important; color:#ff9d9d !important; }
#videoSetting .footbtn button:last-child:hover { background:rgba(255,92,92,.22) !important; color:#ffc2c2 !important; }
.setting_icon { position:fixed !important; right:14px !important; top:14px !important; z-index:2147483001 !important; width:40px !important; height:40px !important; padding:0 !important; display:grid !important; place-items:center; border:1px solid rgba(255,255,255,.12); border-radius:13px !important; background:rgba(17,16,23,.72) !important; backdrop-filter:blur(14px); box-shadow:0 8px 24px rgba(0,0,0,.35); cursor:pointer; transition:transform .3s cubic-bezier(.34,1.56,.64,1), background .2s !important; }
.setting_icon:hover { transform:scale(1.09) rotate(12deg); background:rgba(28,26,38,.9) !important; }
.setting_icon:active { transform:scale(.92); }
.setting_icon img { width:19px !important; height:19px !important; object-fit:contain; }
.play_info { position:fixed !important; left:14px !important; top:14px !important; width:auto !important; height:auto !important; display:inline-flex !important; align-items:center; gap:9px; padding:9px 13px !important; border:1px solid rgba(255,255,255,.1); border-radius:999px !important; background:rgba(17,16,23,.62) !important; backdrop-filter:blur(14px); color:#e9e7f3 !important; font:500 11.5px/1 "Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important; letter-spacing:.02em; box-shadow:0 8px 24px rgba(0,0,0,.3); pointer-events:none; }
.play_info span { display:inline-block; margin:0 !important; }
html[data-ps-theme="light"] #videoSetting { color:#17171b; }
html[data-ps-theme="light"] #videoSetting .mask { background:radial-gradient(ellipse at 50% 18%, rgba(148,102,255,.14), transparent 58%), rgba(244,244,247,.72) !important; }
html[data-ps-theme="light"] #videoSetting .main_option { background:linear-gradient(165deg,#ffffff,#f4f4f7) !important; border-color:rgba(0,0,0,.08) !important; box-shadow:0 30px 80px rgba(20,20,30,.25), inset 0 1px 0 #fff !important; color:#17171b !important; }
html[data-ps-theme="light"] #videoSetting .main_option::before { color:#17171b; }
html[data-ps-theme="light"] #videoSetting .main_option .setting-close { background:rgba(0,0,0,.05) !important; border-color:rgba(0,0,0,.08) !important; color:#5a5866 !important; }
html[data-ps-theme="light"] #videoSetting .option_select { border-color:rgba(0,0,0,.07); background:rgba(0,0,0,.03); }
html[data-ps-theme="light"] #videoSetting .option_select .option_tit { color:#706e7c !important; }
html[data-ps-theme="light"] #videoSetting .option_select > span { color:#1c1b22 !important; }
html[data-ps-theme="light"] #videoSetting .el-radio-button__inner { background:#fff !important; border-color:rgba(0,0,0,.12) !important; color:#2c2b34 !important; }
html[data-ps-theme="light"] #videoSetting .el-radio-button__inner:hover { background:#f1f1f5 !important; color:#111 !important; }
html[data-ps-theme="light"] #videoSetting .el-radio-button__orig-radio:checked + .el-radio-button__inner { background:linear-gradient(145deg,#a48bff,#7452f5) !important; color:#fff !important; }
html[data-ps-theme="light"] #videoSetting .footbtn { border-top-color:rgba(0,0,0,.08) !important; }
html[data-ps-theme="light"] #videoSetting .footbtn button { background:#fff !important; border-color:rgba(0,0,0,.12) !important; color:#17171b !important; }
html[data-ps-theme="light"] #videoSetting .footbtn button:hover { background:#f1f1f5 !important; }
html[data-ps-theme="light"] #videoSetting .footbtn button:last-child { background:rgba(220,50,50,.08) !important; border-color:rgba(220,50,50,.22) !important; color:#c33 !important; }
html[data-ps-theme="light"] .setting_icon { background:rgba(255,255,255,.86) !important; border-color:rgba(0,0,0,.09); box-shadow:0 8px 24px rgba(20,20,30,.14); }
html[data-ps-theme="light"] .setting_icon img { filter:brightness(.32); }
html[data-ps-theme="light"] .play_info { background:rgba(255,255,255,.82) !important; border-color:rgba(0,0,0,.08); color:#17171b !important; box-shadow:0 8px 24px rgba(20,20,30,.12); }
/* Polished Polestar look: layered surface, clearer hierarchy, calmer controls. */
#videoSetting .main_option {
  width:min(450px,calc(100vw - 32px)) !important;
  padding:26px 24px 6px !important;
  border-radius:24px !important;
  border:1px solid rgba(255,255,255,.1) !important;
  background:radial-gradient(120% 80% at 50% -20%, rgba(148,102,255,.2), transparent 60%), linear-gradient(170deg,#1c1b25,#111017 72%) !important;
  box-shadow:0 36px 100px rgba(0,0,0,.72), inset 0 1px 0 rgba(255,255,255,.09), inset 0 0 0 1px rgba(255,255,255,.02) !important;
  scrollbar-width:thin;
  scrollbar-color:rgba(255,255,255,.18) transparent;
}
#videoSetting .main_option::-webkit-scrollbar { width:6px; }
#videoSetting .main_option::-webkit-scrollbar-track { background:transparent; }
#videoSetting .main_option::-webkit-scrollbar-thumb { background:rgba(255,255,255,.16); border-radius:99px; }
#videoSetting .main_option::before {
  margin:0 46px 4px 0 !important;
  font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  font-size:22px !important;
  font-weight:600 !important;
  letter-spacing:-.03em !important;
  color:#f8f7fc !important;
}
#videoSetting .main_option .setting-close {
  top:18px !important; right:18px !important;
  width:36px !important; height:36px !important;
  border-radius:12px !important;
  background:rgba(255,255,255,.055) !important;
  border-color:rgba(255,255,255,.09) !important;
  color:#c3c0d2 !important;
}
#videoSetting .main_option .setting-close:hover { background:rgba(255,255,255,.13) !important; color:#fff !important; }
#videoSetting .option_select {
  padding:15px 16px !important;
  margin:0 0 10px !important;
  border-radius:16px !important;
  border:1px solid rgba(255,255,255,.065) !important;
  background:rgba(255,255,255,.032) !important;
  transition:background .2s ease, border-color .2s ease !important;
}
#videoSetting .option_select:hover { background:rgba(255,255,255,.05) !important; border-color:rgba(255,255,255,.1) !important; }
#videoSetting .option_select .option_tit {
  font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  font-size:11px !important;
  font-weight:600 !important;
  letter-spacing:.085em !important;
  color:#908c9f !important;
}
#videoSetting .option_select > span { font-size:13.5px !important; font-weight:500 !important; color:#efedf7 !important; }
#videoSetting .option_select .el-radio-group { gap:8px !important; }
#videoSetting .el-radio-button__inner {
  min-height:38px !important;
  padding:0 15px !important;
  border-radius:12px !important;
  border:1px solid rgba(255,255,255,.09) !important;
  background:rgba(255,255,255,.05) !important;
  color:#dedbe9 !important;
  font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  font-size:12.5px !important;
  font-weight:500 !important;
  letter-spacing:.005em;
}
#videoSetting .el-radio-button__inner:hover { background:rgba(255,255,255,.1) !important; color:#fff !important; transform:translateY(-1px) !important; }
#videoSetting .el-radio-button__orig-radio:checked + .el-radio-button__inner {
  background:linear-gradient(145deg,#c6b4ff,#8f6bff) !important;
  color:#14111d !important;
  font-weight:600 !important;
  box-shadow:0 8px 22px rgba(143,107,255,.34), inset 0 1px 0 rgba(255,255,255,.35) !important;
}
#videoSetting .option_select a, #videoSetting .option_select a.btn {
  height:36px !important;
  padding:0 17px !important;
  background:linear-gradient(145deg,#c6b4ff,#8f6bff) !important;
  color:#14111d !important;
  font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  font-weight:600 !important;
  box-shadow:0 8px 22px rgba(143,107,255,.3), inset 0 1px 0 rgba(255,255,255,.35) !important;
}
#videoSetting .footbtn {
  margin:6px 0 0 !important;
  padding:16px 0 14px !important;
  border-top:1px solid rgba(255,255,255,.075) !important;
  gap:10px !important;
}
#videoSetting .footbtn button {
  height:42px !important;
  padding:0 20px !important;
  border-radius:13px !important;
  border:1px solid rgba(255,255,255,.1) !important;
  background:rgba(255,255,255,.055) !important;
  color:#f2f0fa !important;
  font-family:"Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  font-size:13px !important;
  font-weight:500 !important;
}
#videoSetting .footbtn button:hover { background:rgba(255,255,255,.12) !important; }
#videoSetting .footbtn button:last-child { background:rgba(255,92,92,.1) !important; border-color:rgba(255,92,92,.24) !important; color:#ff9f9f !important; }
#videoSetting .footbtn button:last-child:hover { background:rgba(255,92,92,.2) !important; }
.setting_icon {
  width:42px !important; height:42px !important;
  border-radius:14px !important;
  border:1px solid rgba(255,255,255,.11) !important;
  background:rgba(17,16,23,.68) !important;
  backdrop-filter:blur(16px) saturate(1.2) !important;
  box-shadow:0 10px 28px rgba(0,0,0,.36), inset 0 1px 0 rgba(255,255,255,.08) !important;
}
.setting_icon:hover { transform:scale(1.06) !important; background:rgba(28,26,38,.9) !important; }
.play_info {
  padding:10px 14px !important;
  border-color:rgba(255,255,255,.085) !important;
  background:rgba(17,16,23,.58) !important;
  font:500 12px/1 "Google Sans",Outfit,Geist,ui-sans-serif,system-ui,sans-serif !important;
  letter-spacing:.015em !important;
}
html[data-ps-theme="light"] #videoSetting .main_option {
  background:radial-gradient(120% 80% at 50% -20%, rgba(148,102,255,.12), transparent 60%), linear-gradient(170deg,#ffffff,#f5f5f8 72%) !important;
  border-color:rgba(0,0,0,.08) !important;
  box-shadow:0 30px 80px rgba(20,20,30,.22), inset 0 1px 0 #fff !important;
}
html[data-ps-theme="light"] #videoSetting .main_option::before { color:#15141b !important; }
html[data-ps-theme="light"] #videoSetting .option_select { background:rgba(0,0,0,.025) !important; border-color:rgba(0,0,0,.06) !important; }
html[data-ps-theme="light"] #videoSetting .option_select:hover { background:rgba(0,0,0,.04) !important; border-color:rgba(0,0,0,.1) !important; }
html[data-ps-theme="light"] #videoSetting .option_select > span { color:#1b1a22 !important; }
html[data-ps-theme="light"] #videoSetting .el-radio-button__inner { background:#fff !important; border-color:rgba(0,0,0,.1) !important; color:#2d2c35 !important; }
html[data-ps-theme="light"] #videoSetting .el-radio-button__inner:hover { background:#f2f2f6 !important; color:#111 !important; }
html[data-ps-theme="light"] #videoSetting .footbtn { border-top-color:rgba(0,0,0,.07) !important; }
html[data-ps-theme="light"] #videoSetting .footbtn button { background:#fff !important; border-color:rgba(0,0,0,.1) !important; color:#17171b !important; }
html[data-ps-theme="light"] #videoSetting .footbtn button:hover { background:#f2f2f6 !important; }
html[data-ps-theme="light"] .setting_icon { background:rgba(255,255,255,.84) !important; border-color:rgba(0,0,0,.08) !important; box-shadow:0 10px 26px rgba(20,20,30,.12), inset 0 1px 0 #fff !important; }
@keyframes ps-fade { from { opacity:0; } to { opacity:1; } }
@keyframes ps-pop { 0% { opacity:0; transform:translate(-50%,-46%) scale(.92); } 60% { opacity:1; transform:translate(-50%,-50.5%) scale(1.015,.99); } 100% { opacity:1; transform:translate(-50%,-50%) scale(1); } }
`;

function injectPlayerTheme(iframe) {
  const doc = frameDocument(iframe);
  if (!doc || !doc.documentElement) return;
  const theme = document.body.dataset.theme === "light" ? "light" : "dark";
  if (doc.documentElement.getAttribute("data-ps-theme") !== theme) doc.documentElement.setAttribute("data-ps-theme", theme);
  if (!doc.getElementById(SETTINGS_FONT_ID)) {
    // Use the same local fonts as Polestar (Google Sans, Outfit, Geist) inside the game page.
    const link = doc.createElement("link");
    link.id = SETTINGS_FONT_ID;
    link.rel = "stylesheet";
    link.href = `${location.origin}/fonts/polestar-fonts.css`;
    (doc.head || doc.documentElement).append(link);
  }
  if (!doc.getElementById(SETTINGS_STYLE_ID)) {
    const style = doc.createElement("style");
    style.id = SETTINGS_STYLE_ID;
    style.textContent = SETTINGS_STYLE;
    (doc.head || doc.documentElement).append(style);
  }
  hideRecharge(doc);
}

// The Ottaplay in-game settings carry a recharge button. Polestar hides it.
function hideRecharge(doc) {
  try {
    const setting = doc.getElementById("videoSetting");
    if (!setting) return;
    const pattern = /recharge|top\s*-?up|充值/i;
    const rows = setting.querySelectorAll(".option_select, button, a, li, [role=button], .footbtn > *, [class*=recharge], [id*=recharge], [class*=Recharge], [id*=Recharge]");
    for (const row of rows) {
      if (row.dataset.psHidden) continue;
      const marked = /recharge/i.test(String(row.className || "") + " " + String(row.id || ""));
      const text = (row.textContent || "").replace(/\s+/g, " ").trim();
      const label = /^.{0,80}$/.test(text) && (marked || pattern.test(text));
      if (!label) continue;
      row.dataset.psHidden = "1";
      row.style.setProperty("display", "none", "important");
    }
  } catch {}
}

function pageError(doc) {
  try {
    return Array.from(doc.querySelectorAll(".erro_msg .box_mes"))
      .filter((el) => el.getClientRects().length)
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean)
      .join(" | ");
  } catch {
    return "";
  }
}

function setField(win, field, value) {
  if (!field) return;
  if (win && win.HTMLInputElement) {
    const descriptor = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value");
    if (descriptor && descriptor.set) descriptor.set.call(field, value);
    else field.value = value;
  } else {
    field.value = value;
  }
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  field.dispatchEvent(new win.Event("change", { bubbles: true }));
  field.dispatchEvent(new win.Event("blur", { bubbles: true }));
}

function launchError(doc) {
  try {
    const toast = doc.querySelector(".el-message");
    const text = toast ? (toast.textContent || "").trim() : "";
    if (text) return text;
  } catch {}
  return pageError(doc);
}

export function createKyroLauncher({ createFrame, releaseFrame, getHost }) {
  const loader = document.createElement("div");
  loader.className = "kyro-loader";
  loader.hidden = true;
  loader.innerHTML = `<div class="kyro-loader-card" role="region" aria-label="Ottaplay game loader">
      <div class="kyro-loader-hero" aria-hidden="true">
        <span class="kyro-loader-streaks"><i></i><i></i><i></i></span>
        <span class="kyro-loader-mark">
          <span class="kyro-loader-orbit kyro-loader-orbit-a"></span>
          <span class="kyro-loader-orbit kyro-loader-orbit-b"></span>
          <svg class="kyro-loader-ring" viewBox="0 0 128 128">
            <circle class="kyro-loader-ring-track" cx="64" cy="64" r="54"></circle>
            <circle class="kyro-loader-ring-fill" cx="64" cy="64" r="54"></circle>
          </svg>
          <span class="kyro-loader-logo"><img src="/ottaplay-logo.png" alt="Ottaplay" /></span>
        </span>
      </div>
      <div class="kyro-loader-head">
        <p class="kyro-loader-eyebrow">Ottaplay Cloud</p>
        <span class="kyro-loader-spin" aria-hidden="true"></span>
      </div>
      <h2 class="kyro-loader-title">Starting your game</h2>
      <p class="kyro-loader-game"></p>
      <div class="kyro-loader-progress-row">
        <span class="kyro-loader-stage">Connecting</span>
        <span class="kyro-loader-progress">0%</span>
      </div>
      <div class="kyro-loader-bar" role="progressbar" aria-label="Loading game" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="kyro-loader-fill"></span></div>
      <p class="kyro-loader-text" aria-live="polite">Getting things ready…</p>
      <div class="kyro-queue" hidden>
        <span class="kyro-queue-badge" aria-hidden="true"></span>
        <div class="kyro-queue-copy">
          <div class="kyro-queue-pos"></div>
          <div class="kyro-queue-eta"></div>
        </div>
      </div>
      <ol class="kyro-steps" aria-label="Launch steps"></ol>
      <div class="kyro-loader-actions">
        <button type="button" class="kyro-loader-cancel">Cancel</button>
        <button type="button" class="kyro-loader-retry" hidden>Try again</button>
      </div>
    </div>
    <div class="kyro-live-bar" hidden>
      <img class="kyro-live-logo" src="/ottaplay-logo.png" alt="" />
      <span class="kyro-live-title"></span>
      <button type="button" class="kyro-live-exit">Exit game</button>
    </div>`;
  const card = loader.querySelector(".kyro-loader-card");
  const loaderBar = loader.querySelector(".kyro-loader-bar");
  const loaderFill = loader.querySelector(".kyro-loader-fill");
  const progressEl = loader.querySelector(".kyro-loader-progress");
  const textEl = loader.querySelector(".kyro-loader-text");
  const gameEl = loader.querySelector(".kyro-loader-game");
  const stepsEl = loader.querySelector(".kyro-steps");
  const queueBox = loader.querySelector(".kyro-queue");
  const queuePosEl = loader.querySelector(".kyro-queue-pos");
  const queueEtaEl = loader.querySelector(".kyro-queue-eta");
  const cancelButton = loader.querySelector(".kyro-loader-cancel");
  const retryButton = loader.querySelector(".kyro-loader-retry");
  const ringFill = loader.querySelector(".kyro-loader-ring-fill");
  const stageEl = loader.querySelector(".kyro-loader-stage");
  const titleEl = loader.querySelector(".kyro-loader-title");
  const RING_LENGTH = 2 * Math.PI * 54;
  if (ringFill) {
    ringFill.style.strokeDasharray = `${RING_LENGTH}`;
    ringFill.style.strokeDashoffset = `${RING_LENGTH}`;
  }
  const liveBar = loader.querySelector(".kyro-live-bar");
  const liveTitle = loader.querySelector(".kyro-live-title");
  const liveExit = loader.querySelector(".kyro-live-exit");
  for (const step of STEPS) {
    const item = document.createElement("li");
    item.dataset.step = step.id;
    item.textContent = step.label;
    stepsEl.append(item);
  }

  function hostElement() {
    try { return typeof getHost === "function" ? getHost() : null; } catch { return null; }
  }
  function syncMount() {
    const host = hostElement();
    if (host) {
      if (loader.parentElement !== host) host.append(loader);
      host.classList.toggle("is-playing", !loader.hidden);
    } else if (!loader.isConnected) {
      document.body.append(loader);
    }
  }

  let loading = null;
  let frame = null;
  let currentFrame = null;
  let pixelTimer = null;
  let playerThemeTimer = null;
  let playerThemeObserver = null;
  let busy = false;
  let generation = 0;
  let currentGame = null;

  // ---------- loader ----------
  const GENERIC_STATUS = ["Getting things ready…", "Setting things up…", "Still working on it…", "This can take a moment…", "Almost there…", "Finishing up…", "Starting your game…"];
  function setProgress(percent) {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    loaderFill.style.width = `${value}%`;
    loaderBar.setAttribute("aria-valuenow", String(value));
    progressEl.textContent = `${value}%`;
    if (ringFill) ringFill.style.strokeDashoffset = `${RING_LENGTH * (1 - value / 100)}`;
  }
  function setStep(id) {
    const step = STEPS.find((entry) => entry.id === id);
    if (!step) return;
    const index = STEPS.indexOf(step);
    for (const item of stepsEl.children) {
      const itemIndex = STEPS.findIndex((entry) => entry.id === item.dataset.step);
      item.classList.toggle("is-done", itemIndex >= 0 && itemIndex < index);
      item.classList.toggle("is-active", itemIndex === index);
      item.classList.remove("is-failed");
      if (itemIndex === index) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
    if (stageEl) stageEl.textContent = step.label;
    if (titleEl && step.title) titleEl.textContent = step.title;
    textEl.textContent = GENERIC_STATUS[index] || GENERIC_STATUS[0];
    setProgress(Math.min(94, Math.max(6, Math.round(((index + 1) / STEPS.length) * 94))));
  }

  function resetLoader(game) {
    loader.hidden = false;
    loader.classList.remove("is-live", "has-error");
    card.hidden = false;
    liveBar.hidden = true;
    retryButton.hidden = true;
    cancelButton.textContent = "Cancel";
    liveTitle.textContent = game ? game.name : "Cloud game";
    gameEl.textContent = game && game.name ? game.name : "Cloud game";
    queueBox.hidden = true;
    queueBox.classList.remove("is-turn");
    queuePosEl.textContent = "";
    queueEtaEl.textContent = "";
    for (const item of stepsEl.children) {
      item.classList.remove("is-done", "is-active", "is-failed");
      item.removeAttribute("aria-current");
    }
    textEl.textContent = "";
    setProgress(0);
    setStep("open");
    syncMount();
  }

  function queueLabel(tracker) {
    const estimate = tracker && typeof tracker.estimate === "function"
      ? tracker.estimate()
      : { position: tracker && tracker.position ? tracker.position : 1, readyIn: null };
    const position = Math.max(1, Number(estimate.position) || Math.max(1, Number(tracker && tracker.position) || 1));
    queueBox.hidden = false;
    queueBox.classList.remove("is-turn");
    queuePosEl.textContent = position > 1 ? `Position #${position} in queue` : "You are next in the queue";
    if (position <= 1) queueEtaEl.textContent = "A game slot will open soon.";
    else if (Number.isFinite(estimate.readyIn) && estimate.readyIn > 0) queueEtaEl.textContent = `Estimated wait: about ${Math.max(1, Math.round(estimate.readyIn))} min`;
    else queueEtaEl.textContent = "Estimating your wait time…";
    if (stageEl) stageEl.textContent = position > 1 ? "In queue" : "Next up";
    if (titleEl) titleEl.textContent = "In the queue";
    textEl.textContent = "Waiting for a free game slot…";
    setProgress(Math.max(parseInt(progressEl.textContent, 10) || 0, 68));
  }

  function queueTurn(tracker) {
    queueBox.hidden = false;
    queueBox.classList.add("is-turn");
    queuePosEl.textContent = "It's your turn!";
    queueEtaEl.textContent = "Starting your game now…";
    setStep("launch");
    textEl.textContent = "Starting your game…";
    setProgress(95);
  }

  function startPlayerStyling(iframe) {
    stopPlayerStyling();
    const apply = () => { if (!liveFrame) return; try { injectPlayerTheme(iframe); } catch {} };
    apply();
    playerThemeTimer = setInterval(apply, 900);
    playerThemeObserver = new MutationObserver(apply);
    playerThemeObserver.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
  }

  function stopPlayerStyling() {
    if (playerThemeTimer) { clearInterval(playerThemeTimer); playerThemeTimer = null; }
    playerThemeObserver?.disconnect();
    playerThemeObserver = null;
  }

  function detachFrame() {
    stopPlayerStyling();
    if (pixelTimer) {
      clearInterval(pixelTimer);
      pixelTimer = null;
    }
    liveFrame = null;
    if (currentFrame) {
      try { currentFrame.src = "about:blank"; } catch {}
      if (frame && typeof releaseFrame === "function") {
        try { releaseFrame(frame); } catch {}
      }
      frame = null;
      try { currentFrame.remove(); } catch {}
      currentFrame = null;
    }
  }

  function fail() {
    detachFrame();
    loader.classList.remove("is-live");
    loader.classList.add("has-error");
    if (stageEl) stageEl.textContent = "Stopped";
    card.hidden = false;
    liveBar.hidden = true;
    retryButton.hidden = false;
    cancelButton.textContent = "Close";
    queueBox.hidden = true;
    stepsEl.querySelectorAll("li.is-active").forEach((item) => {
      item.classList.remove("is-active");
      item.classList.add("is-failed");
      item.removeAttribute("aria-current");
    });
    textEl.textContent = "Could not start the game. Try again.";
    syncMount();
  }

  function stop() {
    generation += 1;
    detachFrame();
    loader.hidden = true;
    loader.classList.remove("is-live", "has-error");
    card.hidden = false;
    liveBar.hidden = true;
    busy = false;
    syncMount();
  }

  cancelButton.onclick = () => stop();
  liveExit.onclick = () => stop();
  retryButton.onclick = () => {
    const game = currentGame;
    stop();
    if (game) void start(game);
  };

  // ---------- keyboard ----------
  let liveFrame = null;

  function focusGame(iframe) {
    try { iframe.focus({ preventScroll: true }); } catch {}
    try { iframe.contentWindow.focus(); } catch {}
  }

  function typingInField() {
    const active = document.activeElement;
    if (!active) return false;
    return Boolean(active.isContentEditable) || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
  }

  // Send keys pressed on the Polestar page into the game when the game frame does not hold focus.
  function forwardKey(event) {
    if (!liveFrame || loader.hidden || !loader.classList.contains("is-live")) return;
    if (typingInField()) return;
    if (event.target && event.target.closest && event.target.closest(".kyro-live-exit")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    let win;
    try { win = liveFrame.contentWindow; } catch { return; }
    if (!win) return;
    try {
      win.dispatchEvent(new win.KeyboardEvent(event.type, {
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        which: event.which,
        charCode: event.charCode,
        location: event.location,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        bubbles: true,
        cancelable: true,
        composed: true
      }));
      win.focus();
    } catch {}
  }
  window.addEventListener("keydown", forwardKey, true);
  window.addEventListener("keyup", forwardKey, true);
  liveBar.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    if (liveFrame && loader.classList.contains("is-live")) focusGame(liveFrame);
  });

  // ---------- page probes ----------
  function waitFor(probe, timeout, label, stale) {
    const end = Date.now() + timeout;
    let lastProbeError = null;
    return (async () => {
      for (;;) {
        if (stale()) throw fatal("Cancelled");
        try {
          const value = probe();
          if (value) return value;
        } catch (error) {
          if (error && error.kyroFatal) throw error;
          lastProbeError = error;
        }
        if (Date.now() >= end) {
          throw new Error("Timed out waiting for " + label + (lastProbeError && lastProbeError.message ? " (" + lastProbeError.message + ")" : ""));
        }
        await sleep(150);
      }
    })();
  }

  // ---------- puzzle ----------
  function solvePuzzle(bgImg, pieceImg) {
    const doc = bgImg.ownerDocument;
    const W = bgImg.naturalWidth;
    const H = bgImg.naturalHeight;
    const bgRect = bgImg.getBoundingClientRect();
    const pieceRect = pieceImg.getBoundingClientRect();
    const pieceSize = Math.max(8, Math.round((pieceRect.width * W) / bgRect.width));
    const pieceY = Math.max(0, Math.round(((pieceRect.top - bgRect.top) * H) / bgRect.height));
    const canvas = doc.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bgImg, 0, 0);
    const pixels = ctx.getImageData(0, 0, W, H).data;
    const gray = new Float32Array(W * H);
    for (let i = 0; i < W * H; i += 1) gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
    const edges = new Float32Array(W * H);
    let maxEdge = 0;
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const gx = gray[y * W + x + 1] - gray[y * W + x - 1];
        const gy = gray[(y + 1) * W + x] - gray[(y - 1) * W + x];
        const e = Math.sqrt(gx * gx + gy * gy);
        edges[y * W + x] = e;
        if (e > maxEdge) maxEdge = e;
      }
    }
    if (maxEdge) for (let i = 0; i < edges.length; i += 1) edges[i] /= maxEdge;
    const pieceCanvas = doc.createElement("canvas");
    pieceCanvas.width = pieceSize;
    pieceCanvas.height = pieceSize;
    const pctx = pieceCanvas.getContext("2d", { willReadFrequently: true });
    pctx.drawImage(pieceImg, 0, 0, pieceSize, pieceSize);
    const pd = pctx.getImageData(0, 0, pieceSize, pieceSize).data;
    const alpha = new Float32Array(pieceSize * pieceSize);
    for (let i = 0; i < pieceSize * pieceSize; i += 1) alpha[i] = pd[i * 4 + 3] > 20 ? 1 : 0;
    const mask = new Float32Array(pieceSize * pieceSize);
    for (let y = 0; y < pieceSize; y += 1) {
      for (let x = 0; x < pieceSize; x += 1) {
        const i = y * pieceSize + x;
        const right = x + 1 < pieceSize ? alpha[i + 1] : 0;
        const down = y + 1 < pieceSize ? alpha[i + pieceSize] : 0;
        if (alpha[i] !== right || alpha[i] !== down) mask[i] = 1;
      }
    }
    let best = -1;
    let bestX = 8;
    const yStart = Math.max(0, pieceY - 14);
    for (let x = 8; x <= W - pieceSize - 4; x += 1) {
      let score = 0;
      for (let dy = 0; dy < 29; dy += 1) {
        const y0 = yStart + dy;
        if (y0 < 0 || y0 + pieceSize > H) continue;
        for (let py = 0; py < pieceSize; py += 1) {
          const row = (y0 + py) * W + x;
          const mrow = py * pieceSize;
          for (let px = 0; px < pieceSize; px += 1) {
            if (mask[mrow + px]) score += edges[row + px];
          }
        }
      }
      if (score > best) {
        best = score;
        bestX = x;
      }
    }
    return { offset: bestX, width: W, pieceSize, pieceY };
  }

  async function slidePuzzle(iframe, root, offset, pieceSize, width, stale) {
    const win = iframe.contentWindow;
    const doc = root.ownerDocument;
    const track = root.querySelector(".registration-puzzle-track");
    const thumb = root.querySelector(".registration-puzzle-thumb");
    if (!track || !thumb) throw new Error("The security check controls are missing.");
    const maximum = Math.max(0, track.clientWidth - thumb.offsetWidth);
    const progress = Math.max(0, Math.min(1, offset / Math.max(1, width - pieceSize)));
    const target = Math.max(5, Math.min(maximum, Math.round(progress * maximum)));
    const rect = thumb.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    const startY = rect.top + rect.height / 2;
    const send = (node, type, x) => node.dispatchEvent(new win.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: x,
      clientY: startY,
      screenX: x,
      screenY: startY,
      button: 0,
      buttons: type === "mouseup" ? 0 : 1
    }));
    send(thumb, "mousedown", startX);
    await sleep(40);
    for (let i = 1; i <= 20; i += 1) {
      if (stale()) throw fatal("Cancelled");
      send(doc, "mousemove", startX + (target * i) / 20);
      await sleep(16);
    }
    await sleep(40);
    send(doc, "mouseup", startX + target);
  }

  // Find the game key that the site's Play button sends to its launch API.
  function readGameKey(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      if (!root) return null;
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const vm = queue.shift();
        if (!vm || seen.has(vm)) continue;
        seen.add(vm);
        const game = vm.game;
        if (game && typeof game === "object") {
          const key = game.game_key || game.gameKey;
          if (typeof key === "string" && key) return key;
        }
        for (const child of vm.$children || []) queue.push(child);
      }
    } catch {}
    return null;
  }

  // The site loads its game SDK on each page before it can start a game.
  function sdkReady(iframe) {
    try {
      const win = iframe.contentWindow;
      const sdk = win && win.sdk;
      return Boolean(sdk && typeof sdk.isInitialized === "function" && sdk.isInitialized());
    } catch {
      return false;
    }
  }

  // Pixels is fixed at Standard (display_grade 7) in the Ottaplay player.
  const STANDARD_PIXELS = 7;

  function findCloudPlayVm(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      if (!root) return null;
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const vm = queue.shift();
        if (!vm || seen.has(vm)) continue;
        seen.add(vm);
        const name = vm.$options && vm.$options.name;
        if ((name === "cloudplay" || (vm.display_grade !== undefined && vm.pixels && typeof vm.setDisplayGrade === "function")) &&
            typeof vm.setDisplayGrade === "function") return vm;
        for (const child of vm.$children || []) queue.push(child);
      }
    } catch {}
    return null;
  }

  function lockStandardPixels(doc, allowSet) {
    const vm = findCloudPlayVm(doc);
    if (!vm) return;
    const label = (vm.pixels && vm.pixels[STANDARD_PIXELS]) || "Standard";
    if (!vm.__polestarStandard) {
      const original = vm.setDisplayGrade;
      vm.__polestarStandard = { original, scId: 0, attempts: 0, lastTry: 0 };
      vm.setDisplayGrade = function () {
        vm.display_grade = STANDARD_PIXELS;
        return original();
      };
    }
    if (Number(vm.display_grade) !== STANDARD_PIXELS) vm.display_grade = STANDARD_PIXELS;
    const keys = Object.keys(vm.pixels || {});
    if (keys.length !== 1 || keys[0] !== String(STANDARD_PIXELS) || vm.pixels[STANDARD_PIXELS] !== label) {
      vm.pixels = { [STANDARD_PIXELS]: label };
    }
    if (!allowSet) return;
    const video = doc.querySelector("#remoteVideo");
    const ready = Boolean((video && video.videoWidth > 0) || vm.is_playing);
    const scId = Number(vm.sc_id) || 0;
    if (!ready || scId <= 0 || Number(vm.org_display_grade) === STANDARD_PIXELS) return;
    const state = vm.__polestarStandard;
    if (state.scId !== scId) {
      state.scId = scId;
      state.attempts = 0;
      state.lastTry = 0;
    }
    const now = Date.now();
    if (state.attempts >= 3 || now - state.lastTry < 1500) return;
    state.lastTry = now;
    state.attempts += 1;
    try { vm.setDisplayGrade(); } catch {}
  }

  function startPixelLock(iframe, stale) {
    if (pixelTimer) clearInterval(pixelTimer);
    const apply = () => {
      if (stale()) {
        if (pixelTimer) clearInterval(pixelTimer);
        pixelTimer = null;
        return;
      }
      const current = frameDocument(iframe);
      if (current) lockStandardPixels(current, true);
    };
    apply();
    pixelTimer = setInterval(apply, 1000);
  }

  // Find the site's queue component that holds the live queue state.
  function findQueueVm(doc) {
    try {
      const app = doc.querySelector("#app");
      const root = app && app.__vue__;
      if (!root) return null;
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const vm = queue.shift();
        if (!vm || seen.has(vm)) continue;
        seen.add(vm);
        const name = vm.$options && vm.$options.name;
        // The queue component is global: check that it also has the queue fields.
        if (name === "queue" && "play_queue_id" in vm && typeof vm.playQueue === "function") return vm;
        for (const child of vm.$children || []) queue.push(child);
      }
    } catch {}
    return null;
  }

  // Read the queue state from the Ottaplay page: the queue component or the visible queue popup.
  function readQueue(doc) {
    const vm = findQueueVm(doc);
    const queued = Boolean(vm && Number(vm.play_queue_id) > 0);
    if (queued) {
      const pos = Math.max(1, Number(vm.pos) || 1);
      if (vm.success_pup && Number(vm.time) > -1) return { state: "turn", position: pos, vm };
      return { state: "waiting", position: pos, vm };
    }
    const popup = doc.querySelector(".play_queue .pos_text");
    if (popup && popup.getClientRects().length) {
      const match = (popup.textContent || "").match(/\d+/);
      return { state: "waiting", position: match ? Number(match[0]) : 1, vm };
    }
    return null;
  }

  // Click the site's "play" button when our turn comes. Do not let the site auto-cancel it.
  function takeTurn(doc, vm) {
    if (vm && vm.success_pup) {
      // Keep the site's 30 second turn window from closing while the play click is sent.
      if (vm.time !== null && vm.time !== undefined) {
        try { vm.time = Math.max(Number(vm.time) || 0, 30); } catch {}
      }
      try { if (typeof vm.playGame === "function") vm.playGame(vm.play_queue_id); } catch {}
      return;
    }
    const button = doc.querySelector(".queue_pup .primary-btn");
    if (button && button.getClientRects().length) button.click();
  }

  // Wait for the site's own player to start the stream, following its progress text.
  // When Ottaplay puts the launch in a queue, show the position and an estimate.
  async function waitForPlayer(iframe, stale, onStep) {
    const start = Date.now();
    let deadline = start + 90000;
    const readyAt = start + 8000;
    const tracker = createQueueTracker();
    let queued = false;
    let turn = false;
    let stopped = false;
    let lastToast = "";
    let lastWait = null;
    let lastCancelAt = 0;
    while (Date.now() < deadline) {
      if (stale()) throw fatal("Cancelled");
      const current = frameDocument(iframe);
      if (!current) {
        await sleep(300);
        continue;
      }
      lockStandardPixels(current, false);
      const video = current.querySelector("#remoteVideo");
      if (video && video.videoWidth > 0 && !video.paused) return true;
      // Wait until the site's queue state is known (it starts with /jyapi/myqueue).
      if (!queued && Date.now() < readyAt) {
        await sleep(200);
        continue;
      }
      const queue = readQueue(current);
      if (queue) {
        if (!queued) {
          queued = true;
          if (onStep) onStep("queue");
        }
        // Keep waiting while Ottaplay holds the queue; stop when the queue is gone.
        stopped = false;
        lastWait = Date.now();
        deadline = lastWait + 30000;
        if (Date.now() - start > QUEUE_MAX_WAIT) {
          throw new Error("The queue is too long right now. Try again later.");
        }
        tracker.update(queue.position || 1);
        if (queue.state === "turn") {
          if (!turn) {
            turn = true;
            queueTurn(tracker);
          }
          takeTurn(current, queue.vm);
        } else {
          turn = false;
          queueLabel(tracker);
        }
        // If the site shows the queue but has no queue record yet, keep our queue for up to 30 s.
        if (!queue.vm && lastWait && Date.now() - lastWait > 30000) {
          stopped = true;
          deadline = Math.min(deadline, Date.now() + 8000);
          await sleep(400);
          continue;
        }
        await sleep(250);
        continue;
      }
      if (queued && !stopped) {
        // The queue is gone (the site may have moved this launch to the player page). Give it a moment.
        stopped = true;
        deadline = Math.min(deadline, Date.now() + 8000);
      }
      // Show the site's own error, but ignore old toasts that are still on the page.
      const toast = launchError(current);
      if (toast && toast !== lastToast) {
        lastToast = toast;
        if (!queued || !/already in the queue/i.test(toast)) throw new Error(toast);
      }
      await sleep(400);
    }
    return false;
  }

  async function openMailbox() {
    const response = await fetch("/api/kyro/mail/session", { method: "POST", signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.address || !data.token) throw new Error((data && data.error) || "Temporary mail is unavailable. Try again in a moment.");
    return data;
  }

  async function start(game) {
    if (busy) return;
    busy = true;
    currentGame = game;
    const session = ++generation;
    detachFrame();
    resetLoader(game);
    const iframe = document.createElement("iframe");
    iframe.className = "kyro-frame";
    iframe.title = game && game.name ? game.name : "Cloud game";
    iframe.allow = "autoplay; fullscreen; gamepad";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock allow-presentation");
    currentFrame = iframe;
    loader.insertBefore(iframe, loader.firstChild);
    textEl.textContent = "";
    try {
      frame = await createFrame(iframe);
    } catch (error) {
      console.error("[kyro]", error);
      if (session === generation) fail();
      return;
    }
    if (session !== generation) {
      if (frame && typeof releaseFrame === "function") {
        try { releaseFrame(frame); } catch {}
      }
      frame = null;
      return;
    }
    try {
      await run(game, iframe, session);
    } catch (error) {
      if (session === generation) {
        console.error("[kyro]", error);
        fail();
      }
    }
  }

  async function signUp(frameObj, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    const step = (id, text) => { if (onStep) onStep(id); if (onText && text) onText(text); };

    // 1. Open the sign-up page.
    step("open", "Preparing your game…");
    frameObj.go(LOGIN_URL);
    const loginDoc = await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      return current.querySelector(".register-link-btn") ? current : null;
    }, 60000, "Ottaplay to open. Check that Polestar is connected to Wisp.", stale);

    // 2. Switch to the register form and fill it.
    step("account", "Setting up your game…");
    loginDoc.querySelector(".register-link-btn").click();

    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      return email && email.getClientRects().length ? current : null;
    }, 15000, "the sign-up form", stale);

    if (onText) onText("Setting up your game…");
    const mail = await openMailbox();
    const nickname = "Player" + randomHex(3);
    const password = "Aa1!" + randomHex(4);
    const form = doc();
    if (!form) throw new Error("The sign-up form closed. Try again.");
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) throw new Error("The sign-up form closed. Try again.");
    setField(frameWindow, form.querySelector("#nickname"), nickname);
    setField(frameWindow, form.querySelector("#email_register"), mail.address);
    setField(frameWindow, form.querySelector("#password_register"), password);
    setField(frameWindow, form.querySelector("#confirm_password"), password);
    const dropdown = form.querySelector("#dropdownButton");
    if (dropdown) {
      dropdown.click();
      const option = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const list = current.querySelector("#dropdownContent");
        const target = list && (list.querySelector('p[data-value="Malaysia"]') || list.querySelector('[data-value="Malaysia"]'));
        return target && target.getClientRects().length ? target : null;
      }, 6000, "the country list", stale).catch(() => null);
      if (option) option.click();
    }
    const agree = form.querySelector("#statecheck_register");
    if (agree && !agree.checked) agree.click();
    await sleep(150);

    // 3. Request the email code and solve the slide puzzle.
    step("verify", "Checking your session…");
    const verifyButton = form.querySelector("#verify");
    if (!verifyButton) throw new Error("The verify button was not found.");
    verifyButton.click();

    let verified = false;
    let lastStatus = "";
    for (let attempt = 1; attempt <= 3 && !verified; attempt += 1) {
      const puzzle = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const popup = pageError(current);
        if (popup) throw fatal(popup);
        const root = current.querySelector("#registrationPuzzle");
        if (!root) return null;
        if (root.classList.contains("is-failed")) {
          const status = ((root.querySelector(".registration-puzzle-status") || {}).textContent || "").trim();
          if (/too many|try again later/i.test(status)) throw fatal("Ottaplay rate limited the security check. Wait a minute and try again.");
          return null;
        }
        if (!root.classList.contains("is-ready")) return null;
        const bg = root.querySelector(".registration-puzzle-background");
        const piece = root.querySelector(".registration-puzzle-piece");
        if (!bg || !piece || !bg.naturalWidth || !piece.naturalWidth) return null;
        const rect = bg.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return null;
        return { root, bg, piece };
      }, 50000, "the security check", stale);
      const solution = solvePuzzle(puzzle.bg, puzzle.piece);
      await slidePuzzle(iframe, puzzle.root, solution.offset, solution.pieceSize, solution.width, stale);
      const outcome = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const popup = pageError(current);
        if (popup) throw fatal(popup);
        const root = current.querySelector("#registrationPuzzle");
        if (!root) return null;
        if (root.classList.contains("is-verified")) return { ok: true };
        if (root.classList.contains("is-failed")) return { ok: false, status: ((root.querySelector(".registration-puzzle-status") || {}).textContent || "").trim() };
        return null;
      }, 12000, "the security check result", stale);
      if (outcome.ok) {
        verified = true;
        break;
      }
      lastStatus = outcome.status || "";
      if (/too many|try again later/i.test(lastStatus)) throw fatal("Ottaplay rate limited the security check. Wait a minute and try again.");
      await sleep(1500);
    }
    if (!verified) throw new Error(lastStatus ? "The security check was not accepted: " + lastStatus : "The security check was not accepted. Try again.");

    // 4. Wait for the email code.
    step("email", "This can take up to a minute.");
    let code = null;
    const mailDeadline = Date.now() + 95000;
    while (!code && Date.now() < mailDeadline) {
      if (stale()) throw fatal("Cancelled");
      const current = doc();
      const popup = current && pageError(current);
      if (popup) throw fatal(popup);
      try {
        const response = await fetch("/api/kyro/mail/code?token=" + encodeURIComponent(mail.token), { signal: AbortSignal.timeout(15000) });
        if (response.status === 404) throw fatal("The temporary mail session expired. Try again.");
        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data && data.code) code = String(data.code);
        }
      } catch (error) {
        if (error && error.kyroFatal) throw error;
      }
      if (!code) await sleep(2500);
    }
    if (!code) throw new Error("The verification email did not arrive in time. Check the mail service and try again.");

    // 5. Enter the code and register.
    step("register", "Finishing setup…");
    const registerDoc = doc();
    if (!registerDoc) throw new Error("The Ottaplay page closed. Try again.");
    setField(iframe.contentWindow, registerDoc.querySelector("#code"), code);
    const registerButton = registerDoc.querySelector('button[onclick="register()"]') || registerDoc.querySelector("button.register_need");
    if (!registerButton) throw new Error("The register button was not found.");
    registerButton.click();
    await waitFor(() => {
      const current = doc();
      if (!current) return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const email = current.querySelector("#email_register");
      if (!email && current.body && current.body.childElementCount) return current;
      return null;
    }, 45000, "the new account to sign in", stale);
    return { nickname, email: mail.address, password };
  }

  async function launchGame(game, iframe, stale, { onStep, onText }) {
    const doc = () => frameDocument(iframe);
    // 6. Open the game page and start the game in the site's player.
    if (onStep) onStep("launch");
    if (onText) onText("Preparing your game…");
    frame.go(OTTAPLAY + "/#/platform/cloudgame/gamedetail/" + encodeURIComponent(game.id));
    const detail = await waitFor(() => {
      const current = doc();
      if (!current || current.readyState !== "complete") return null;
      const popup = pageError(current);
      if (popup) throw fatal(popup);
      const play = current.querySelector(".playbtn");
      return play && play.getClientRects().length ? current : null;
    }, 45000, "the game page to load", stale).catch((error) => {
      if (error && error.kyroFatal) throw error;
      return null;
    });
    if (detail) {
      if (onText) onText("Starting " + game.name + "…");
      // Wait until the site's game SDK on the detail page is ready and the game key is known.
      const gameKey = await waitFor(() => {
        const current = doc();
        if (!current) return null;
        const key = readGameKey(current);
        return key && sdkReady(iframe) ? key : null;
      }, 25000, "the game details to load", stale).catch((error) => {
        if (error && error.kyroFatal) throw error;
        return null;
      });
      if (gameKey) {
        try {
          iframe.contentWindow.sessionStorage.setItem("__standalone_play_game__", JSON.stringify({ game_key: gameKey, game_id: game.id, game_name: game.name }));
        } catch {}
        if (onText) onText("Starting the game…");
        // The extra query parameter forces a fresh page load, so the site's player page opens cleanly.
        frame.go(OTTAPLAY + "/?kyro=1#/platform/cloudgame/play?standalone_launch=1");
        const player = await waitFor(() => {
          const current = doc();
          if (!current || current.readyState !== "complete") return null;
          const app = current.querySelector("#app");
          const vm = app && app.__vue__;
          return vm && vm.$route && vm.$route.name === "play" && current.querySelector("#remoteVideo") ? current : null;
        }, 45000, "the game player to open", stale).catch((error) => {
          if (error && error.kyroFatal) throw error;
          return null;
        });
        if (player) {
          await waitForPlayer(iframe, stale, onStep);
          if (!stale()) startPixelLock(iframe, stale);
        }
      }
    }
  }

  async function run(game, iframe, session) {
    const stale = () => session !== generation;
    const ui = { onStep: setStep, onText: () => {} };
    await signUp(frame, iframe, stale, ui);
    await launchGame(game, iframe, stale, ui);
    if (stale()) return;
    loader.classList.add("is-live");
    card.hidden = true;
    liveBar.hidden = false;
    liveFrame = iframe;
    startPlayerStyling(iframe);
    focusGame(iframe);
  }

  return { start, stop };
}
