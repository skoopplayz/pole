const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');
const { WebSocket, WebSocketServer } = require('ws');
const { chromium } = require('playwright-core');
const { createSessionManager, createCloudRouter, friendlyError: cloudFriendlyError } = require('./stratus');
const { createAccountQueue } = require('./account-queue');

const PORT = Number(process.env.OTTA_PORT || process.env.KYRO_PORT || process.env.PORT || 3012);
const HOST = process.env.OTTA_HOST || process.env.KYRO_HOST || process.env.HOST || '127.0.0.1';
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Kyro: port must be between 1 and 65535');
const OTTAPLAY = 'https://www.ottaplay.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME = process.env.OTTA_CHROME || process.env.KYRO_CHROME || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '';
const MAIL_HOST = process.env.OTTA_MAIL_HOST || process.env.KYRO_MAIL_HOST || 'http://127.0.0.1:4400';
const LOGIN_URL = OTTAPLAY + '/login?redirect_uri=https%3A%2F%2Fwww.ottaplay.com%2F%23%2Fplatform%2Fcloudgame';

const TOR_SOCKS = process.env.OTTA_TOR_SOCKS || 'socks5://127.0.0.1:9050';
const TOR_SOCKS_CURL = process.env.OTTA_TOR_SOCKS_CURL || '127.0.0.1:9050';
const TOR_CONTROL_PORT = Number(process.env.OTTA_TOR_CONTROL_PORT || 9051);
const TOR_COOKIE_FILE = process.env.OTTA_TOR_COOKIE || '/var/lib/tor/otta_control_auth_cookie';
const TOR_NEWNYM_GAP_MS = 11000;
const TOR_READY_WAIT_MS = 90000;
const MAIL_READY_WAIT_MS = 60000;

// becareful on what you change

const MAX_SESSION_SECONDS = 20 * 60;
// change how many sessions at once can happen
const MAX_CONCURRENT_SESSIONS = 20;
const MAX_ACCOUNT_CREATIONS = 2;
const ACCOUNT_TIMEOUT_MS = 260000;
const ACCOUNT_ATTEMPTS = 4;
// Account pool (stratus-style): pre-made accounts, made at a fixed rate per hour.
// On by default so launches take a ready account at once. Set
// OTTA_ACCOUNT_POOL=0 to turn the pool off and make every account on demand.
const POOL_TARGET = Number(process.env.OTTA_POOL_TARGET || 10);
const ACCOUNTS_PER_HOUR = Number(process.env.OTTA_ACCOUNTS_PER_HOUR || 20);
const POOL_SPACING_MS = Number(process.env.OTTA_POOL_SPACING_MS || Math.ceil(3600000 / Math.max(1, ACCOUNTS_PER_HOUR)));
const POOL_MAX_AGE_MS = Number(process.env.OTTA_POOL_MAX_AGE_MS || 45 * 60 * 1000);
const POOL_ENABLED = process.env.OTTA_ACCOUNT_POOL !== '0';
// Public origin used for "Open game in another window" links.
const PUBLIC_ORIGIN = (process.env.OTTA_PUBLIC_URL || `http://${HOST}:${PORT}`).replace(/\/$/, '');
let poolWantedUntil = 0;
const QUEUE_TIMEOUT_MS = 8 * 60 * 1000;
const STARTGAME_TIMEOUT_MS = 30000;
const READY_TIMEOUT_MS = 150000;
const PING_TIMEOUT_MS = 120000;
const COST_INTERVAL_MS = 25000;
const GAMES_CACHE_FILE = process.env.KYRO_CACHE_FILE || path.join(process.env.KYRO_DATA_DIR || __dirname, 'games-cache.json');
const GAMES_CACHE_MS = 6 * 60 * 60 * 1000;

const QUALITY_GRADES = { 6: 'Speed', 7: 'Standard', 8: 'High', 9: 'Very-High', 10: 'Top' };
const STANDARD_QUALITY = 7;
const OTTA_QUALITY = Number(process.env.OTTA_QUALITY || STANDARD_QUALITY);
// OTTA_QUALITY sets the grade for new Kyro sessions. Invalid values use Standard.
const DEFAULT_QUALITY = QUALITY_GRADES[OTTA_QUALITY] ? OTTA_QUALITY : STANDARD_QUALITY;

// Keep a valid grade from a session (for example after a fallback to Standard);
// otherwise use the configured OTTA_QUALITY grade.
function normalizeQuality(value) {
  const grade = Number(value);
  return QUALITY_GRADES[grade] ? grade : DEFAULT_QUALITY;
}

const AES_KEY = Buffer.from('fd39e724f7c1e4b3d34bc7c72b5349c3', 'utf8');
const AES_IV = Buffer.from('dd39e4a3337fe25a', 'utf8');

const sessions = new Map();
const accountQueue = createAccountQueue({
  create: (purpose) => createOttaAccountNow(purpose),
  concurrency: MAX_ACCOUNT_CREATIONS,
  maxQueue: Number(process.env.OTTA_ACCOUNT_QUEUE_MAX || 20),
  log: (message) => log(message),
});

function log(message) {
  console.log(`[otta] ${new Date().toISOString()} ${message}`);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function randomSn() {
  return crypto.randomBytes(16).toString('hex');
}
function decodeToken(raw) {
  try { return decodeURIComponent(raw); } catch { return raw; }
}
function deviceParams(sn, extra = {}) {
  return {
    sn: sn || randomSn(),
    model: 'Chrome/131.0.0.0',
    version_code: '1',
    version_name: '1.0.0',
    device_name: 'My Computer',
    os: 'web',
    'manufacturer;': '',
    ...extra,
  };
}

async function fetchJsonWithTimeout(url, options = {}, ms = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { res, text, json };
  } finally {
    clearTimeout(timer);
  }
}

async function publicGet(pathname, params = {}) {
  const query = new URLSearchParams(deviceParams(randomSn(), params));
  const { res, text, json } = await fetchJsonWithTimeout(`${OTTAPLAY}${pathname}?${query}`, {
    headers: { 'user-agent': UA, accept: 'application/json' },
  });
  if (!res.ok || !json || json.status !== 200) {
    throw new Error(`Ottaplay ${pathname} failed (HTTP ${res.status}${json && json.msg ? ': ' + json.msg : ''})`);
  }
  return json;
}

async function accountPost(account, pathname, fields = {}) {
  const body = new URLSearchParams(deviceParams(account.sn, { user_token: account.token, ...fields }));
  const { res, json, text } = await fetchJsonWithTimeout(`${OTTAPLAY}${pathname}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      cookie: `as_user_token=${account.tokenRaw}`,
      origin: OTTAPLAY,
      referer: `${OTTAPLAY}/#/platform/cloudgame`,
      'user-agent': UA,
      'x-requested-with': 'XMLHttpRequest',
      accept: '*/*',
    },
    body,
  });
  if (!res.ok) throw new Error(`Ottaplay ${pathname} failed (HTTP ${res.status})`);
  if (!json) throw new Error(`Ottaplay ${pathname} returned invalid JSON`);
  return json;
}

// Daily check-ins and weekly rewards from Ottaplay's gifts page. Rewards are
// claimed right after an account is made or signed in, so the next game gets
// them. Every failure is logged and ignored: a launch never waits on gifts.
const giftCollected = new Map();
function giftSummary(items) {
  const parts = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const goods = item.goods !== undefined && item.goods !== null ? item.goods : item.num;
    const hasGoods = goods !== undefined && goods !== null && String(goods) !== '';
    const name = item.goods_name ? String(item.goods_name) : '';
    if (item.type === 1 && hasGoods) parts.push(`gold x ${goods}`);
    else if (item.type === 2 && hasGoods) parts.push(`active value x ${goods}`);
    else if (item.type === 3 && name && hasGoods) parts.push(`${name} x ${goods}`);
    else if ((item.type === 4 || item.type === 5) && name && hasGoods) parts.push(`${name} x ${goods} mins`);
  }
  return parts;
}

async function collectDailyGifts(account, tag = 'session') {
  if (!account || !account.token || !account.tokenRaw) return { ok: false, skipped: true };
  const key = String(account.sn || account.email || '');
  const day = new Date().toISOString().slice(0, 10);
  if (key && giftCollected.get(key) === day) return { ok: true, skipped: true };
  const result = { ok: true, signed: false, awards: 0, rewards: [] };
  try {
    let week = null;
    try { week = await accountPost(account, '/api/sign/week', {}); } catch (e) {
      log(`gifts ${tag}: sign/week failed for ${key}: ${e.message}`);
    }
    const alreadySigned = Boolean(week && week.data && week.data.is_done);
    if (!alreadySigned) {
      try {
        const res = await accountPost(account, '/api/sign/signIn', {});
        if (res && Number(res.status) === 200) {
          result.signed = true;
          result.rewards.push(...giftSummary(res.data && res.data.list));
        } else {
          log(`gifts ${tag}: signIn refused for ${key}: ${res && res.msg ? res.msg : 'status ' + (res && res.status)}`);
        }
      } catch (e) {
        log(`gifts ${tag}: signIn failed for ${key}: ${e.message}`);
      }
    }
    try {
      const weekRewards = await accountPost(account, '/api/actives/week', {});
      const data = (weekRewards && weekRewards.data) || {};
      const stages = data.list && typeof data.list === 'object' ? data.list : {};
      const progress = Number(data.actives) || 0;
      for (const entry of Object.values(stages)) {
        for (const reward of Array.isArray(entry) ? entry : [entry]) {
          if (!reward || reward.has_done || !reward.id) continue;
          if (progress < (Number(reward.stage_value) || 0)) continue;
          try {
            const award = await accountPost(account, '/api/actives/award', { award_id: reward.id });
            if (award && Number(award.status) === 200) {
              result.awards += 1;
              result.rewards.push(...giftSummary(award.data && award.data.list));
            } else {
              log(`gifts ${tag}: award ${reward.id} refused for ${key}: ${award && award.msg ? award.msg : 'status ' + (award && award.status)}`);
            }
          } catch (e) {
            log(`gifts ${tag}: award ${reward.id} failed for ${key}: ${e.message}`);
          }
        }
      }
    } catch (e) {
      log(`gifts ${tag}: actives/week failed for ${key}: ${e.message}`);
    }
    if (key) {
      giftCollected.set(key, day);
      if (giftCollected.size > 500) giftCollected.delete(giftCollected.keys().next().value);
    }
    if (result.signed || result.awards) {
      const extra = result.rewards.length ? `: ${result.rewards.join('; ')}` : '';
      log(`gifts ${tag}: ${key} signed=${result.signed} awards=${result.awards}${extra}`);
    }
    return result;
  } catch (e) {
    log(`gifts ${tag}: failed for ${key}: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

function decryptPlayData(result) {
  const decipher = crypto.createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
  const raw = decipher.update(result, 'base64', 'utf8') + decipher.final('utf8');
  return JSON.parse(raw);
}

let lastTorNewnymAt = 0;
let lastTorExitIp = '';
let torRotateChain = Promise.resolve();
const badTorExits = new Map();

function torControl(steps) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(TOR_CONTROL_PORT, '127.0.0.1');
    let buf = '';
    let step = 0;
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      if (err) reject(err); else resolve();
    };
    sock.setTimeout(9000, () => finish(new Error('Tor control timed out')));
    sock.on('error', (e) => finish(new Error('Tor control error: ' + e.message)));
    const send = () => {
      if (step >= steps.length) return finish(null);
      sock.write(steps[step] + '\r\n');
    };
    sock.on('connect', send);
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (/^\d{3}-/.test(line)) continue;
        if (/^\d{3} /.test(line)) {
          if (!/^250 /.test(line)) return finish(new Error('Tor control: ' + line));
          step++;
          send();
          return;
        }
      }
    });
  });
}

async function torNewNym() {
  const cookie = fs.readFileSync(TOR_COOKIE_FILE);
  await torControl(['AUTHENTICATE ' + cookie.toString('hex'), 'SIGNAL NEWNYM']);
}

function curlText(args, ms) {
  return new Promise((resolve) => {
    execFile('curl', args, { timeout: ms, maxBuffer: 256 * 1024 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || '').trim());
    });
  });
}

async function torExitIp() {
  const out = await curlText(
    ['-s', '-m', '18', '--socks5-hostname', TOR_SOCKS_CURL, 'https://check.torproject.org/api/ip'],
    22000,
  );
  try {
    const json = JSON.parse(out);
    if (json && json.IP) return String(json.IP);
  } catch {}
  const plain = await curlText(
    ['-s', '-m', '14', '--socks5-hostname', TOR_SOCKS_CURL, 'https://api.ipify.org'],
    18000,
  );
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(plain) ? plain : '';
}

async function waitForTorCookie(maxWaitMs) {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    try {
      if (fs.statSync(TOR_COOKIE_FILE).size > 0) return;
    } catch {}
    if (Date.now() >= deadline) throw new Error('Tor exit is not available. Wait a moment and try again.');
    await sleep(500);
  }
}

async function waitForTorReady(maxWaitMs) {
  const deadline = Date.now() + maxWaitMs;
  await waitForTorCookie(maxWaitMs);
  for (;;) {
    const ip = await torExitIp();
    if (ip) return ip;
    if (Date.now() >= deadline) throw new Error('Tor exit is not available. Wait a moment and try again.');
    await sleep(1500);
  }
}

function rotateTorIdentity(reason) {
  const job = torRotateChain.then(async () => {
    // Tor starts with the container; wait until it can carry signup traffic.
    const ready = await waitForTorReady(TOR_READY_WAIT_MS);
    const before = lastTorExitIp;
    // The first fresh circuit is new, so use it without waiting for NEWNYM.
    if (!before) {
      lastTorExitIp = ready;
      log(`tor exit ${ready}${reason ? ' (' + reason + ')' : ''}`);
      return ready;
    }
    let fallback = '';
    let seenNew = false;
    for (let round = 1; round <= 4; round++) {
      const gap = TOR_NEWNYM_GAP_MS - (Date.now() - lastTorNewnymAt);
      if (gap > 0) await sleep(gap);
      try {
        await torNewNym();
        lastTorNewnymAt = Date.now();
      } catch (e) {
        log('Tor NEWNYM failed: ' + e.message);
      }
      for (let check = 1; check <= 3; check++) {
        await sleep(check === 1 ? 700 : 800);
        const candidate = await torExitIp();
        if (!candidate) continue;
        fallback = candidate;
        const blocked = (badTorExits.get(candidate) || 0) > Date.now();
        if (candidate !== before && !blocked) {
          lastTorExitIp = candidate;
          log(`tor exit ${candidate}${reason ? ' (' + reason + ')' : ''}`);
          return candidate;
        }
        if (candidate !== before) { seenNew = true; break; }
      }
    }
    if (fallback && seenNew) {
      lastTorExitIp = fallback;
      log(`tor exit ${fallback} (reused)`);
      return fallback;
    }
    throw new Error('Tor exit is not available. Wait a moment and try again.');
  });
  torRotateChain = job.catch(() => {});
  return job;
}

const badMailDomains = new Map();
const badMailProviders = new Map();

function noteBadMail(mail, reason) {
  if (!mail) return;
  const until = Date.now() + 30 * 60 * 1000;
  if (mail.domain) badMailDomains.set(mail.domain, until);
  if (mail.provider) badMailProviders.set(mail.provider, until);
  log(`mail ${mail.provider || '?'} (${mail.domain || mail.address}) skipped: ${String(reason).slice(0, 90)}`);
}

async function mailSession() {
  let fallback = null;
  // malq loads mail providers after the container starts, so keep retrying for a while.
  const waitingUntil = Date.now() + MAIL_READY_WAIT_MS;
  for (let attempt = 1; attempt <= 16 || Date.now() < waitingUntil; attempt++) {
    let failed = false;
    try {
      const { res, json } = await fetchJsonWithTimeout(`${MAIL_HOST}/api/v1/session`, {}, 10000);
      if (res.ok && json && json.address && json.token) {
        json.domain = String(json.address).split('@').pop().toLowerCase();
        if (!fallback) fallback = json;
        const badDomain = (badMailDomains.get(json.domain) || 0) > Date.now();
        const badProvider = json.provider && (badMailProviders.get(json.provider) || 0) > Date.now();
        if (!badDomain && !badProvider) return json;
      }
    } catch (e) {
      failed = true;
    }
    if (!fallback && Date.now() >= waitingUntil) break;
    await sleep(failed ? 1000 : 250);
  }
  if (fallback) return fallback;
  throw new Error('Temporary mail service is unavailable. Try again in a moment.');
}

async function mailCode(token, deadline, page) {
  let wait = 600;
  let lastError = '';
  let pageNote = '';
  for (;;) {
    let rateLimited = false;
    try {
      const { res, json } = await fetchJsonWithTimeout(`${MAIL_HOST}/api/v1/inbox/${encodeURIComponent(token)}`, {}, 10000);
      if (res.ok && json) {
        for (const msg of (json.mail || []).slice(0, 8)) {
          const text = [msg && msg.subject, msg && msg.body].filter(Boolean).join(' ');
          const match = text.match(/\b\d{6}\b/);
          if (match) return match[0];
        }
      } else if (res.status === 429) {
        wait = Math.max(wait, 4000);
        rateLimited = true;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (e) {
      lastError = e.message;
    }
    if (page && !pageNote) {
      pageNote = await pageErrorText(page);
      if (pageNote) {
        log(`signup popup while waiting for the code: ${pageNote.slice(0, 120)}`);
        pageNote = '; page: ' + pageNote;
      }
    }
    if (Date.now() >= deadline) break;
    await sleep(Math.min(wait, Math.max(0, deadline - Date.now())));
    if (!rateLimited) wait = Math.min(Math.round(wait * 1.4), 2000);
  }
  throw new Error(`Verification email did not arrive${lastError ? ' (' + lastError + ')' : ''}${pageNote}`);
}

const TRACKER_RE = /^https?:\/\/([^/]+\.)?(googletagmanager\.com|google-analytics\.com|doubleclick\.net|googleadservices\.com|hotjar\.com|clarity\.ms)\//i;
const BLOCKED_SIGNUP_RE = /^https?:\/\/([^/]+\.)?(google\.com|gstatic\.com|recaptcha\.net|facebook\.net|hcaptcha\.com|cloudflare\.com)\//i;

function solvePuzzleInPage(payload) {
  const { bg, piece, pieceY, pieceSize } = payload;
  const load = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
  return Promise.all([load(bg), load(piece)]).then(([bgImg, pcImg]) => {
    const W = bgImg.naturalWidth;
    const H = bgImg.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bgImg, 0, 0);
    const pixels = ctx.getImageData(0, 0, W, H).data;

    const gray = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
    }
    const edges = new Float32Array(W * H);
    let maxEdge = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const gx = gray[y * W + x + 1] - gray[y * W + x - 1];
        const gy = gray[(y + 1) * W + x] - gray[(y - 1) * W + x];
        const e = Math.sqrt(gx * gx + gy * gy);
        edges[y * W + x] = e;
        if (e > maxEdge) maxEdge = e;
      }
    }
    if (maxEdge) for (let i = 0; i < edges.length; i++) edges[i] /= maxEdge;

    const p = document.createElement('canvas');
    p.width = pieceSize;
    p.height = pieceSize;
    const pctx = p.getContext('2d');
    pctx.drawImage(pcImg, 0, 0, pieceSize, pieceSize);
    const pd = pctx.getImageData(0, 0, pieceSize, pieceSize).data;
    const alpha = new Float32Array(pieceSize * pieceSize);
    for (let i = 0; i < pieceSize * pieceSize; i++) alpha[i] = pd[i * 4 + 3] > 20 ? 1 : 0;
    const mask = new Float32Array(pieceSize * pieceSize);
    for (let y = 0; y < pieceSize; y++) {
      for (let x = 0; x < pieceSize; x++) {
        const i = y * pieceSize + x;
        const right = x + 1 < pieceSize ? alpha[i + 1] : 0;
        const down = y + 1 < pieceSize ? alpha[i + pieceSize] : 0;
        if (alpha[i] !== right || alpha[i] !== down) mask[i] = 1;
      }
    }

    let best = -1;
    let bestX = 8;
    const yStart = Math.max(0, (pieceY || 60) - 14);
    for (let x = 8; x <= W - pieceSize - 4; x++) {
      let score = 0;
      for (let dy = 0; dy < 29; dy++) {
        const y0 = yStart + dy;
        if (y0 < 0 || y0 + pieceSize > H) continue;
        for (let py = 0; py < pieceSize; py++) {
          const row = (y0 + py) * W + x;
          const mrow = py * pieceSize;
          for (let px = 0; px < pieceSize; px++) {
            if (mask[mrow + px]) score += edges[row + px];
          }
        }
      }
      if (score > best) {
        best = score;
        bestX = x;
      }
    }
    return { offset: bestX, score: best, W, H };
  });
}

async function pageErrorText(page) {
  try {
    return await page.evaluate(() =>
      Array.from(document.querySelectorAll('.erro_msg .box_mes'))
        .map((e) => (e.textContent || '').trim())
        .filter(Boolean)
        .join(' | ')
    );
  } catch {
    return '';
  }
}

async function createOttaAccountOnce(deadline) {
  const mail = await mailSession();
  const email = mail.address;
  const password = 'Aa1!' + crypto.randomBytes(4).toString('hex');
  const nickname = 'Player' + crypto.randomBytes(3).toString('hex');

  let exitIp = '';
  let br = null;
  try {
  exitIp = await rotateTorIdentity('signup');
  log(`signup with ${mail.provider || 'mail'} (${mail.domain || '?'})`);
  const launchOptions = {
    headless: true,
    proxy: { server: TOR_SOCKS },
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--ignore-certificate-errors',
      '--disable-background-networking',
    ],
  };
  if (CHROME) launchOptions.executablePath = CHROME;
  br = await chromium.launch(launchOptions);
  const context = await br.newContext({
    userAgent: UA,
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    locale: 'en-US',
  });
  await context.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type !== 'document' && TRACKER_RE.test(route.request().url())) return route.abort();
    if (['xhr', 'fetch'].includes(type) && BLOCKED_SIGNUP_RE.test(route.request().url())) {
      blockedRequests.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });

  const page = await context.newPage();
  const puzzles = [];
  const sentEmails = [];
  const registrations = [];
  const blockedRequests = [];

  page.on('response', async (res) => {
    try {
      const url = res.url();
      const method = res.request().method();
      if (method === 'GET' && /\/users\/emailRegisterCaptcha(\?|$)/.test(url) && res.status() === 200) {
        const json = await res.json().catch(() => null);
        if (json && json.status === 200 && json.data && json.data.challenge_id) puzzles.push(json.data);
      } else if (method === 'POST' && /\/users\/sendEmail(\?|$)/.test(url)) {
        const json = await res.json().catch(() => null);
        const post = new URLSearchParams(res.request().postData() || '');
        sentEmails.push({ json, sn: post.get('sn') || '' });
      } else if (method === 'POST' && /\/users\/emailRegister(\?|$)/.test(url)) {
        const json = await res.json().catch(() => null);
        registrations.push({ json, httpStatus: res.status() });
      }
    } catch {}
  });

  try {
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 70000 });
    await page.waitForSelector('.register-link-btn', { timeout: 30000 });
    await page.click('.register-link-btn');
    await page.waitForSelector('#email_register', { state: 'visible', timeout: 15000 });
    await page.fill('#nickname', nickname);
    await page.fill('#email_register', email);
    await page.fill('#password_register', password);
    await page.fill('#confirm_password', password);
    await page.click('#dropdownButton');
    await page.click('#dropdownContent p[data-value="Malaysia"]');
    if (!(await page.isChecked('#statecheck_register'))) await page.check('#statecheck_register');
    await page.click('#verify');
    if (blockedRequests.length) {
      log(`signup: blocked ${blockedRequests.length} bot-check request(s) (${blockedRequests.slice(0, 2).map((s) => { try { return new URL(s).hostname; } catch { return '?'; } }).join(', ')})`);
    }

    let solved = false;
    const usedIds = new Set();
    for (let attempt = 0; attempt < 5 && !solved; attempt++) {
      let challenge = null;
      const readyDeadline = Math.min(Date.now() + 40000, deadline - 45000);
      for (;;) {
        const state = await page.evaluate(() => {
          const root = document.querySelector('#registrationPuzzle');
          if (!root) return null;
          return {
            cls: root.className,
            status: (root.querySelector('.registration-puzzle-status') || {}).textContent || '',
          };
        }).catch(() => null);
        if (state && /\bis-failed\b/.test(state.cls)) {
          if (/too many/i.test(state.status) || /try again later/i.test(state.status)) {
            throw new Error('Ottaplay rate limited verification: ' + state.status.trim());
          }
          throw new Error('Puzzle verification failed to load' + (state.status.trim() ? ': ' + state.status.trim() : ''));
        }
        const fresh = puzzles.find((p) => !usedIds.has(p.challenge_id));
        if (fresh && state && /\bis-ready\b/.test(state.cls)) {
          challenge = fresh;
          break;
        }
        if (Date.now() > readyDeadline) throw new Error('Puzzle did not load in time');
        await sleep(150);
      }
      usedIds.add(challenge.challenge_id);

      const solution = await page.evaluate(solvePuzzleInPage, {
        bg: challenge.background,
        piece: challenge.piece,
        pieceY: challenge.piece_y,
        pieceSize: challenge.piece_size,
      });
      const geom = await page.evaluate(() => {
        const track = document.querySelector('.registration-puzzle-track');
        const thumb = document.querySelector('.registration-puzzle-thumb');
        const tr = track.getBoundingClientRect();
        const th = thumb.getBoundingClientRect();
        return {
          max: Math.max(0, track.clientWidth - thumb.offsetWidth),
          x: th.x,
          y: th.y,
          w: th.width,
          h: th.height,
        };
      });
      const progress = solution.offset / Math.max(1, solution.W - challenge.piece_size);
      const target = Math.max(2, Math.min(geom.max, Math.round(progress * geom.max)));
      const startX = geom.x + geom.w / 2;
      const startY = geom.y + geom.h / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + target, startY, { steps: 22 });
      await page.mouse.up();
      await page.waitForFunction(() => {
        const root = document.querySelector('#registrationPuzzle');
        return root && (root.classList.contains('is-verified') || root.classList.contains('is-failed'));
      }, null, { timeout: 8000 }).catch(() => {});
      const state = await page.evaluate(() => {
        const root = document.querySelector('#registrationPuzzle');
        return {
          cls: root ? root.className : '',
          status: ((root && root.querySelector('.registration-puzzle-status')) || {}).textContent || '',
        };
      });
      if (/\bis-verified\b/.test(state.cls)) {
        solved = true;
        break;
      }
      if (/too many/i.test(state.status)) {
        throw new Error('Ottaplay rate limited verification: ' + state.status.trim());
      }
      await sleep(1000);
    }
    if (!solved) throw new Error('Puzzle captcha was not solved');

    let sent = null;
    for (let i = 0; i < 160 && !sent; i++) {
      sent = sentEmails[0] || null;
      if (!sent) {
        const popup = await pageErrorText(page);
        if (popup) throw new Error(popup);
        await sleep(150);
      }
    }
    if (!sent) {
      const popup = await pageErrorText(page);
      throw new Error(popup || 'Email request did not run');
    }
    if (!sent.json || sent.json.status !== 200) {
      throw new Error((sent.json && sent.json.msg) || 'Ottaplay refused to send the email code');
    }
    const sn = sent.sn || randomSn();
    const code = await mailCode(mail.token, Math.min(deadline, Date.now() + 45000), page);

    await page.fill('#code', code);
    await page.click('button[onclick="register()"]');
    let reg = null;
    let tokenCookie = null;
    for (let i = 0; i < 140 && !reg; i++) {
      reg = registrations[0] || null;
      const cookiesNow = await context.cookies().catch(() => []);
      tokenCookie = cookiesNow.find((c) => c.name === 'as_user_token' && /ottaplay\.com$/i.test(c.domain));
      if (!reg && tokenCookie && tokenCookie.value) {
        reg = { json: null, httpStatus: 200 };
        break;
      }
      if (!reg) {
        const popup = await pageErrorText(page);
        if (popup) throw new Error(popup);
        await sleep(150);
      }
    }
    if (!reg) throw new Error('Registration did not respond');
    if (reg.httpStatus >= 400) throw new Error('Registration failed (HTTP ' + reg.httpStatus + ')');
    if (reg.json && typeof reg.json.status === 'number' && reg.json.status !== 200) {
      throw new Error(reg.json.msg || 'Registration failed (status ' + reg.json.status + ')');
    }

    const cookies = await context.cookies();
    let tok = tokenCookie || cookies.find((c) => c.name === 'as_user_token' && /ottaplay\.com$/i.test(c.domain));
    if (!tok || !tok.value) {
      const login = await accountLogin(email, password, Boolean(exitIp), sn);
      if (login.ok) tok = { value: login.tokenRaw };
      else throw new Error(login.error || 'Ottaplay rejected the new account login (status 100)');
    }
    if (!tok || !tok.value) throw new Error('Ottaplay rejected the new account login (status 100)');

    return {
      email,
      nickname,
      password,
      sn,
      tokenRaw: tok.value,
      token: decodeToken(tok.value),
      via: exitIp,
      createdAt: Date.now(),
    };
  } finally {
    await context.close().catch(() => {});
  }
  } catch (e) {
    e.mail = mail;
    e.exitIp = exitIp;
    throw e;
  } finally {
    if (br) await br.close().catch(() => {});
  }
}

function torFetch(url, options = {}, ms = 25000) {
  // Runs one request through the Tor SOCKS proxy with Node's http/https client.
  const { SocksProxyAgent } = require('socks-proxy-agent');
  const target = new URL(url);
  const lib = target.protocol === 'https:' ? require('node:https') : require('node:http');
  const agent = new SocksProxyAgent(TOR_SOCKS);
  const headers = { ...(options.headers || {}) };
  if (options.body != null && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['content-length'] = Buffer.byteLength(String(options.body));
  }
  return new Promise((resolve, reject) => {
    const req = lib.request(target, { method: options.method || 'GET', headers, agent, timeout: ms }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        const status = res.statusCode || 0;
        let json = null;
        try { json = JSON.parse(text); } catch {}
        const flat = {};
        for (const [k, v] of Object.entries(res.headers)) flat[k] = Array.isArray(v) ? v.join(', ') : v;
        resolve({ res: { ok: status >= 200 && status < 300, status, headers: { get: (name) => flat[String(name).toLowerCase()] ?? null } }, text, json });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    if (options.body != null) req.write(String(options.body));
    req.end();
  });
}

// Log in to Ottaplay and return the session token, or the exact HTTP/status
// error so callers can show why the sign-in failed.
async function accountLogin(email, password, viaTor = true, sn = '') {
  // Ottaplay binds the token to the device sn sent at login. Use the caller's
  // sn when it is known so the browser can send the same sn with the token.
  const loginSn = String(sn || '').trim() || randomSn();
  const body = new URLSearchParams(deviceParams(loginSn, { email, password, remember: 'false' }));
  const options = {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      origin: OTTAPLAY,
      referer: LOGIN_URL,
      'user-agent': UA,
      'x-requested-with': 'XMLHttpRequest',
      accept: 'application/json, text/javascript, */*; q=0.01',
    },
    body,
  };
  let result;
  try {
    result = viaTor
      ? await torFetch(`${OTTAPLAY}/users/emailLogin`, options)
      : await fetchJsonWithTimeout(`${OTTAPLAY}/users/emailLogin`, options, 25000);
  } catch (e) {
    const raw = String((e && e.message) || e || 'network error');
    const timedOut = /timed out|timeout|abort/i.test(raw);
    return {
      ok: false,
      httpStatus: 0,
      error: `Ottaplay login ${timedOut ? 'timed out' : 'request failed'} through ${viaTor ? 'Tor' : 'the server'} (${raw})`,
    };
  }
  const { res, json, text } = result;
  const httpStatus = Number(res && res.status) || 0;
  const msg = String((json && (json.msg || (json.data && json.data.msg))) || '').trim().slice(0, 200);
  if (!res || !res.ok) {
    return { ok: false, httpStatus, error: `Ottaplay login failed (HTTP ${httpStatus}${msg ? ': ' + msg : ''})` };
  }
  if (!json) {
    const snippet = String(text || '').trim().slice(0, 120);
    return { ok: false, httpStatus, error: `Ottaplay login returned invalid JSON (HTTP ${httpStatus}${snippet ? ': ' + snippet : ''})` };
  }
  if (json.status !== 200) {
    const appStatus = json.status != null ? json.status : '?';
    return { ok: false, httpStatus, appStatus, error: `Ottaplay login failed (HTTP ${httpStatus}, status ${appStatus}${msg ? ': ' + msg : ''})` };
  }
  let tokenRaw = (json.data && (json.data.user_token || json.data.token)) || '';
  const setCookie = (res.headers && typeof res.headers.get === 'function' ? res.headers.get('set-cookie') : '') || '';
  const match = setCookie.match(/as_user_token=([^;,\s]+)/);
  if (match) tokenRaw = match[1];
  tokenRaw = String(tokenRaw || '').trim();
  if (!tokenRaw) {
    return { ok: false, httpStatus, error: `Ottaplay login returned no session token (HTTP ${httpStatus})` };
  }
  return { ok: true, httpStatus, tokenRaw, token: decodeToken(tokenRaw), sn: loginSn };
}

function accountSession(account) {
  if (!account) return null;
  const tokenRaw = account.tokenRaw ? String(account.tokenRaw) : '';
  const token = account.token ? String(account.token) : (tokenRaw ? decodeToken(tokenRaw) : '');
  if (!token && !tokenRaw) return null;
  return { token: token || decodeToken(tokenRaw), tokenRaw: tokenRaw || token, sn: account.sn ? String(account.sn) : '' };
}

function isHardSignupError(message) {
  return /paid|membership|recharge|3004/i.test(message || '');
}
function isRateLimitError(message) {
  return /too many|rate limit|try again in .*second|throttl/i.test(message || '');
}
function isMailRejection(message) {
  return /temporary email|email domain|not supported|disposable|dispos|throwaway|mailbox|mail address/i.test(message || '');
}

async function createOttaAccountNow() {
  const started = Date.now();
  const deadline = started + ACCOUNT_TIMEOUT_MS;
  let lastError = null;
  for (let attempt = 1; attempt <= ACCOUNT_ATTEMPTS; attempt++) {
    try {
      const account = await createOttaAccountOnce(deadline);
      log(`account created ${account.email} in ${Math.round((Date.now() - started) / 1000)}s via tor ${account.via}`);
      return account;
    } catch (e) {
      lastError = e;
      log(`account attempt ${attempt} failed: ${e.message}`);
      if (e.mail && isMailRejection(e.message)) noteBadMail(e.mail, e.message);
      if (e.exitIp && isRateLimitError(e.message)) {
        badTorExits.set(e.exitIp, Date.now() + 15 * 60 * 1000);
        log(`tor exit ${e.exitIp} flagged for 15m: ${e.message.slice(0, 90)}`);
      }
      if (attempt >= ACCOUNT_ATTEMPTS || isHardSignupError(e.message) || deadline - Date.now() < 35000) break;
      await sleep(250);
    }
  }
  throw lastError || new Error('Account creation failed');
}

// Make one new Ottaplay account through Tor. All callers share one queue:
// up to MAX_ACCOUNT_CREATIONS run at once and the rest wait their turn.
function createOttaAccount(purpose = 'launch') {
  const entry = accountQueue.enqueue(purpose);
  if (!entry) return Promise.reject(new Error('The Tor account queue is full. Try again in a moment.'));
  return entry.promise;
}

function friendlyError(error) {
  return cloudFriendlyError(error);
}

let catalog = null;
let catalogAt = 0;
const gameKeys = new Map();

function readCache() {
  try {
    const data = JSON.parse(fs.readFileSync(GAMES_CACHE_FILE, 'utf8'));
    if (data && Array.isArray(data.games)) {
      catalog = data.games;
      catalogAt = Number(data.updatedAt) || 0;
      for (const [id, key] of Object.entries(data.keys || {})) gameKeys.set(String(id), key);
    }
  } catch {}
}

function writeCache() {
  try {
    fs.mkdirSync(path.dirname(GAMES_CACHE_FILE), { recursive: true });
    fs.writeFileSync(GAMES_CACHE_FILE, JSON.stringify({
      updatedAt: catalogAt,
      keys: Object.fromEntries(gameKeys),
      games: catalog || [],
    }));
  } catch (e) {
    log('cache write failed: ' + e.message);
  }
}

async function fetchCatalog() {
  const json = await publicGet('/game/gameList', {
    page: '1',
    page_size: '500',
    label_name: '',
    game_name: '',
    platform: '3',
  });
  const rows = (json.data && json.data.data) || [];
  const games = [];
  const seen = new Set();
  for (const row of rows) {
    const id = Number(row.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const labels = (row.has_game_labels || []).map((l) => l && l.label_name).filter(Boolean);
    games.push({
      id,
      key: gameKeys.get(String(id)) || '',
      name: String(row.game_name || '').trim() || `Game ${id}`,
      img: row.game_main_img || row.game_recommend_img || row.game_icon || '',
      icon: row.game_icon || '',
      labels,
      vip: row.is_vip,
      desc: row.game_desc || '',
    });
  }
  catalog = games;
  catalogAt = Date.now();
  writeCache();
  return games;
}

async function getCatalog(force = false) {
  if (!catalog) readCache();
  if (!force && catalog && Date.now() - catalogAt < GAMES_CACHE_MS) return catalog;
  try {
    return await fetchCatalog();
  } catch (e) {
    log('catalog refresh failed: ' + e.message);
    // Keep games working from a cached list for up to 7 days after the last good fetch.
    if (catalog && Date.now() - catalogAt < GAMES_CACHE_MS * 28) return catalog;
    throw e;
  }
}

async function resolveGame({ game_id, game_key, title }) {
  const id = Number(game_id) || 0;
  let key = typeof game_key === 'string' && /^[a-z0-9_]{2,24}$/i.test(game_key) ? game_key : '';
  let name = typeof title === 'string' ? title.trim() : '';
  if (id) {
    const cached = gameKeys.get(String(id));
    if (cached) {
      key = cached;
    } else {
      try {
        const json = await publicGet('/pages/gameDetail', { gid: String(id) });
        const data = json.data || {};
        if (data.game_key) {
          key = String(data.game_key);
          gameKeys.set(String(id), key);
          writeCache();
        }
        if (!name && data.game_name) name = String(data.game_name).trim();
      } catch (e) {
        log(`game key lookup failed for gid ${id}: ${e.message}`);
      }
    }
    if (!name && catalog) {
      const found = catalog.find((g) => g.id === id);
      if (found) name = found.name;
    }
  }
  if (!key) throw new Error('Could not find the Ottaplay game key for this game.');
  return { id, key, name: name || `Game ${id}` };
}

function applyServerData(session, data) {
  session.sc_id = data.sc_id || data.play_id || 0;
  session.bs_sc_id = data.bs_sc_id || session.sc_id;
  session.gl_key = data.gl_key || '';
  session.play_config = data.play_config || '';
  session.turns = Array.isArray(data.turns) ? data.turns : [];
  session.message_server = data.message_server || null;
  session.start_timer = Number(data.start_timer) || 0;
  session.server_data_at = Date.now();
  log(`slot ${session.game_key}: gl_key=${session.gl_key || '?'} sc=${session.sc_id} bs=${session.bs_sc_id} server=${session.message_server && session.message_server.url} turns=${session.turns.length}${data.start_timer ? ' start_timer=' + data.start_timer : ''}${data.display_grade != null ? ' display_grade=' + data.display_grade : ''}${data.level != null ? ' level=' + data.level : ''}${data.simpleHandler ? ' simpleHandler' : ''}${data.bs_host ? ' bs_host' : ''}`);
}

async function requestDisplayGrade(session, grade) {
  if (!session.account || !session.sc_id) throw new Error('The session has no game slot yet');
  const res = await accountPost(session.account, '/jyapi/displayGrade', {
    sc_id: String(session.sc_id),
    display_grade: String(grade),
  });
  const level = res && res.data && res.data.level_config;
  if (!res || res.status !== 200 || level == null || level === '') {
    const err = new Error((res && (res.msg || res.message)) || `status ${res && res.status}`);
    err.status = res && res.status;
    throw err;
  }
  return level;
}

function qualityErrorMessage(error, grade) {
  const msg = String((error && error.message) || 'unknown error');
  if (/face|card|vip|recharge|paid|member|coin|balance|insufficient|permission|auth|privilege|high quality graphics|not.*(allow|support)|充值|人脸/i.test(msg)) {
    return `${QUALITY_GRADES[grade] || grade} quality is not available on a new Ottaplay account. Pick Standard or lower.`;
  }
  return `Ottaplay refused ${QUALITY_GRADES[grade] || grade} quality (${msg}).`;
}

async function applyInitialQuality(session) {
  const wanted = normalizeQuality(session.quality);
  const tries = [wanted];
  if (wanted !== 7) tries.push(7);
  if (wanted !== 6) tries.push(6);
  for (const grade of tries) {
    try {
      session.level_config = await requestDisplayGrade(session, grade);
      session.quality = grade;
      log(`quality ${session.uuid.slice(0, 8)}: grade ${grade} (${QUALITY_GRADES[grade]})${grade !== wanted ? ` fallback from ${wanted}` : ''}`);
      return;
    } catch (e) {
      log(`quality ${session.uuid.slice(0, 8)}: grade ${grade} (${QUALITY_GRADES[grade]}) refused: ${e.message}`);
    }
  }
  log(`quality ${session.uuid.slice(0, 8)}: no level_config; stream stays on the server default`);
}

function playBody(session, extra = {}) {
  return {
    game_key: session.game_key,
    display_grade: String(session.quality),
    model_name: 'Chrome/131.0.0.0',
    ...extra,
  };
}

function isQualityRefusal(res) {
  const msg = String((res && (res.msg || res.message)) || '');
  return /face|card|vip|display_grade|grade|recharge|paid|member|coin|balance|permission|充值|人脸/i.test(msg);
}

async function initGame(session) {
  const cost = await accountPost(session.account, '/userGame/checkCost', { game_key: session.game_key });
  if (!cost || cost.status !== 200) {
    if (cost && cost.status === 100) throw new Error('Ottaplay rejected the new account login (status 100)');
    if (cost && cost.status === 3004) throw new Error('This game needs a paid Ottaplay membership (3004)');
    throw new Error(`Ottaplay checkCost failed${cost ? ` (${cost.status}${cost.msg ? ': ' + cost.msg : ''})` : ''}`);
  }
  const remain = Number(cost.data && cost.data.remain_times);
  if (Number.isFinite(remain) && remain > 0) {
    session.max_session_seconds = Math.min(MAX_SESSION_SECONDS, remain);
  }

  let play = await accountPost(session.account, '/jyapi/playGame', playBody(session));
  if (play && play.status !== 200 && play.status !== 201 && session.quality !== 7 && isQualityRefusal(play)) {
    log(`playGame refused grade ${session.quality} (${play.status}${play.msg ? ': ' + play.msg : ''}); retrying with Standard`);
    session.quality = 7;
    play = await accountPost(session.account, '/jyapi/playGame', playBody(session));
  }
  if (play && (play.status === 201 || (play.status === 200 && play.data && play.data.play_queue_id))) {
    return {
      queued: true,
      queue_id: play.data.play_queue_id,
      initial_pos: Number(play.data.queue_pos) || 0,
    };
  }
  if (play && play.status === 200 && play.data && play.data.result) {
    return { queued: false, server_data: decryptPlayData(play.data.result) };
  }
  if (play && play.status === 100) throw new Error('Ottaplay rejected the new account login (status 100)');
  if (play && play.status === 412) throw new Error('No free game slot is available right now. Try again in a moment.');
  if (play && play.status === 416) throw new Error('This game is not available on Ottaplay right now. Pick another game.');
  if (play && play.status === 418) throw new Error('Ottaplay could not load save data for this game. Try again.');
  if (play && play.status === 419) throw new Error('This new account already has a game open. Wait a minute, then try again.');
  throw new Error(`Ottaplay playGame failed${play ? ` (${play.status}${play.msg ? ': ' + play.msg : ''})` : ''}`);
}

async function pollQueue(session) {
  const res = await accountPost(session.account, '/jyapi/playQueue', {
    play_queue_id: session.queue_id,
  });
  if (!res || (res.status !== 200 && res.status !== 201)) {
    throw new Error(`Queue poll failed${res ? ` (${res.status}${res.msg ? ': ' + res.msg : ''})` : ''}`);
  }
  return Number(res.data && res.data.queue_pos) || 0;
}

async function claimGame(session) {
  let res = await accountPost(session.account, '/jyapi/playGame', playBody(session, { play_queue_id: session.queue_id }));
  if (res && res.status !== 200 && session.quality !== 7 && isQualityRefusal(res)) {
    log(`claimGame refused grade ${session.quality} (${res.status}${res.msg ? ': ' + res.msg : ''}); retrying with Standard`);
    session.quality = 7;
    res = await accountPost(session.account, '/jyapi/playGame', playBody(session, { play_queue_id: session.queue_id }));
  }
  if (res && res.status === 200 && res.data && res.data.result) {
    return decryptPlayData(res.data.result);
  }
  throw new Error('Failed to claim the game slot');
}

async function stopGame(session) {
  if (!session || !session.account || !session.sc_id) return;
  try {
    const res = await accountPost(session.account, '/jyapi/stopGame', {
      sc_id: String(session.sc_id),
      game_type: '1',
    });
    log(`stopGame ${String(session.sc_id)}: ${res.status}${res.msg ? ' ' + res.msg : ''}`);
  } catch (e) {
    log('stopGame failed: ' + e.message);
  }
}

// Same fields as the Ottaplay page (sc_id, game_type '1') plus the device
// fields and user_token that accountPost adds.
function requestCost(account, scId) {
  return accountPost(account, '/userGame/cost', {
    sc_id: String(scId),
    game_type: '1',
  });
}

// Ottaplay's page ends a session when /userGame/cost reports status 3013 (the
// game server ended it). A 200 with no time left is also the end. Any other
// reply is logged and ignored, so a valid session stays open.
function costReportsOutOfTime(res) {
  if (!res) return false;
  const status = Number(res.status);
  if (status === 3013) return true;
  if (status === 200) {
    const remain = Number(res.data && res.data.remain_times);
    if (Number.isFinite(remain) && remain <= 0) return true;
  }
  return false;
}

async function doCost(session) {
  if (!session || !session.account || !session.sc_id) return;
  try {
    const res = await requestCost(session.account, session.sc_id);
    const raw = JSON.stringify(res);
    const tag = session.uuid.slice(0, 8);
    const outOfTime = costReportsOutOfTime(res);
    log(`cost check on ${tag}: status=${res && res.status != null ? res.status : 'none'}${outOfTime ? ' out of time' : ''} raw=${String(raw).slice(0, 600)}`);
    if (outOfTime) killSession(session.uuid, 'out_of_time');
  } catch (e) {
    log('cost check failed: ' + e.message);
  }
}

function killSession(uuid, reason = 'ended') {
  const session = sessions.get(uuid);
  if (!session || session.closing) return;
  session.closing = true;

  clearTimeout(session.startgame_timeout);
  clearTimeout(session.ready_timeout);
  clearTimeout(session.session_timeout);
  clearTimeout(session.ping_timeout);
  clearInterval(session.costInterval);
  clearInterval(session.upstream_ping);

  try { session.clientWs && session.clientWs.close(1000, reason); } catch {}
  try { session.upstreamWs && session.upstreamWs.close(); } catch {}
  try { stopGame(session).catch(() => {}); } catch {}

  sessions.delete(uuid);
  log(`session ${uuid.slice(0, 8)} ended (${reason})`);
}

function resetPingTimeout(uuid) {
  const session = sessions.get(uuid);
  if (!session) return;
  clearTimeout(session.ping_timeout);
  session.ping_timeout = setTimeout(() => killSession(uuid, 'ping_timeout'), PING_TIMEOUT_MS);
}

function sendClient(session, payload) {
  const ws = session.clientWs;
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function markReady(session) {
  if (session.ready_sent) return;
  session.ready_sent = true;
  sendClient(session, { type: 'game_ready' });
}

function sendRateLevel(session) {
  if (session.level_config == null) return false;
  const ws = session.upstreamWs;
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify({
    id: 'set_rate_level',
    from: session.sn,
    to: session.gl_key,
    level_config: session.level_config,
  }));
  session.rate_level_sent = true;
  log(`set_rate_level sent grade=${session.quality} (${QUALITY_GRADES[session.quality] || '?'}) on ${session.uuid.slice(0, 8)}`);
  return true;
}

function failSession(session, reason, message) {
  sendClient(session, { type: 'session_error', message });
  killSession(session.uuid, reason);
}

function connectUpstream(session) {
  if (!session.message_server || !session.message_server.url) {
    failSession(session, 'missing_message_server', 'Ottaplay did not return a game server for this game. Try again or pick another game.');
    return;
  }
  const ws = new WebSocket(session.message_server.url, {
    perMessageDeflate: false,
    maxPayload: 1024 * 1024,
  });
  session.upstreamWs = ws;
  const tag = session.uuid.slice(0, 8);

  const sendUp = (payload) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  };

  ws.on('open', () => {
    sendUp({
      id: 'register',
      type: 'webUA',
      uid: session.sn,
      token: decodeToken(session.message_server.token || ''),
    });
    session.upstream_ping = setInterval(() => {
      sendUp({
        id: 'ping',
        uid: session.sn,
        type: 'webUA',
        status: 'gaming',
        sc_id: session.bs_sc_id,
      });
    }, 30000);
  });

  ws.on('message', (raw) => {
    let data;
    try { data = JSON.parse(raw.toString()); } catch { return; }
    const body = data.body || {};
    if (data.id === 'register_ack') {
      log(`upstream register_ack ${data.code} on ${tag}`);
      if (data.code === 200) {
        sendUp({
          id: 'start_game',
          from: session.sn,
          to: session.gl_key,
          game_args: '',
          gp_num: 0,
          play_config: session.play_config,
          simpleHandler: null,
          body: {
            force_soft_dec: 0,
            session_id: session.bs_sc_id,
            sn_user_id: session.sn,
            game_name: null,
            joystick_num: 2,
          },
        });
      } else {
        failSession(session, 'register_failed', `Ottaplay refused the stream connection (code ${data.code != null ? data.code : '?'}). Try again.`);
      }
    } else if (data.id === 'start_game_ack') {
      log(`upstream start_game_ack ${data.code} on ${tag}`);
      if (data.code != null && data.code !== 200) {
        failSession(session, 'start_game_ack_error', `Ottaplay refused the start request (code ${data.code}). Try again.`);
      }
    } else if (data.id === 'start_game') {
      const code = body.code != null ? body.code : data.code;
      log(`upstream start_game code=${code != null ? code : '?'} from=${String(data.from || '').slice(0, 28)} on ${tag}`);
      if (code === 200) {
        if (!session.upstream_ready) {
          session.upstream_ready = true;
          clearTimeout(session.ready_timeout);
          markReady(session);
        }
      } else if (!session.upstream_ready) {
        failSession(session, 'start_game_error', `The game server refused to start the game (code ${code != null ? code : '?'}${body.msg ? ': ' + body.msg : ''}). Try again or pick another game.`);
      }
    } else if (data.id === 'rtc_sdp') {
      if (!data.body) return;
      if (data.body.type === 'answer') {
        log(`upstream rtc_answer on ${tag}`);
        sendClient(session, { type: 'rtc_answer', sdp: data.body });
      } else if (data.body.type === 'candidate' && data.body.sdp) {
        sendClient(session, { type: 'rtc_candidate', candidate: data.body.sdp });
      }
    } else if (data.id === 'server_err') {
      const code = body.code != null ? body.code : data.code;
      log(`upstream server_err code=${code != null ? code : '?'} on ${tag}`);
      if (code === 511) {
        sendClient(session, { type: 'session_end', message: 'The game session ended on the game server.' });
        killSession(session.uuid, 'server_err_511');
      } else if (code === 512) {
        failSession(session, 'server_err_512', 'The game server refused the game settings (code 512). Try another game.');
      } else {
        failSession(session, 'server_err', `The game server reported an error (code ${code != null ? code : '?'}). Try again or pick another game.`);
      }
    } else if (data.id === 'set_rate_level') {
      const code = body.code != null ? body.code : data.code;
      log(`upstream set_rate_level code=${code != null ? code : '?'} on ${tag}${body.msg ? ' msg=' + String(body.msg).slice(0, 80) : ''}`);
    } else if (data.id === 'stop_session') {
      log(`upstream stop_session on ${tag}`);
      sendClient(session, { type: 'session_end', message: 'The game session ended on the game server.' });
      killSession(session.uuid, 'stop_session');
    } else if (data.id && !['ping_ack', 'pong', 'rtc_sdp_ack', 'save_event'].includes(data.id)) {
      log(`upstream ${String(data.id).slice(0, 32)} on ${tag}`);
    }
  });

  ws.on('close', () => {
    clearInterval(session.upstream_ping);
    if (session.closing) return;
    if (!session.upstream_ready) {
      failSession(session, 'upstream_closed', 'The game server closed the connection before the game started. Try again.');
    } else {
      killSession(session.uuid, 'upstream_closed');
    }
  });
  ws.on('error', (e) => log(`upstream signal error on ${tag}: ${e.message}`));
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((req, res, next) => {
  // The launcher can be embedded in a frame under a COEP parent (for example Polestar).
  if (req.path === '/kyro/launcher.html') {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
  next();
});
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/', (req, res) => {
  res.redirect('/kyro/launcher.html');
});

app.get('/kyro', (req, res) => {
  res.redirect('/kyro/launcher.html');
});

app.get('/kyro/', (req, res) => {
  res.redirect('/kyro/launcher.html');
});

app.get('/launcher2.html', (req, res) => {
  res.redirect('/kyro/launcher.html');
});

app.get('/kyro/launcher.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'launcher.html'));
});

app.get('/kyro/launcher.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'launcher.css'));
});

app.get('/kyro/launcher.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'launcher.js'));
});

app.get('/otta/v1/health', (req, res) => {
  res.json({ ok: true, sessions: sessions.size, creating: accountQueue.status().active, queue: accountQueue.status(), quality: DEFAULT_QUALITY, quality_label: QUALITY_GRADES[DEFAULT_QUALITY], uptime: process.uptime() });
});

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'kyro', sessions: sessions.size, creating: accountQueue.status().active, queue: accountQueue.status(), quality: DEFAULT_QUALITY, quality_label: QUALITY_GRADES[DEFAULT_QUALITY], uptime: process.uptime() });
});

// ---------------------------------------------------------------------------
// Stratus-style Ottaplay cloud (cloud.html): pre-made account pool, also
// reachable through the Polestar server at /api/cloud/*.
// ---------------------------------------------------------------------------
const cloudLog = (message) => log('[cloud] ' + message);
const cloudManager = createSessionManager({
  config: {
    poolEnabled: POOL_ENABLED,
    poolTarget: POOL_TARGET,
    accountsPerHour: ACCOUNTS_PER_HOUR,
    poolSpacingMs: POOL_SPACING_MS,
    poolMaxAgeMs: POOL_MAX_AGE_MS,
    maxReservations: MAX_CONCURRENT_SESSIONS,
    maxSessionSeconds: MAX_SESSION_SECONDS,
    pingTimeoutMs: PING_TIMEOUT_MS,
  },
  log: cloudLog,
  servers: () => ({ WebSocket, decodeToken, stopGame, cost: (reservation) => requestCost(reservation.account, reservation.sc_id) }),
  createAccount: async ({ purpose }) => {
    cloudLog(`making an account for the ${purpose} through Tor`);
    return createOttaAccount(purpose || 'launch');
  },
});

async function joinUrlFor(uuid) {
  return `${PUBLIC_ORIGIN}/cloud.html?session=${encodeURIComponent(uuid)}`;
}

const cloudRouter = createCloudRouter({
  express,
  manager: cloudManager,
  config: {
    maxReservations: MAX_CONCURRENT_SESSIONS,
    queueTimeoutMs: QUEUE_TIMEOUT_MS,
    startGameTimeoutMs: STARTGAME_TIMEOUT_MS,
    readyTimeoutMs: READY_TIMEOUT_MS,
    costIntervalMs: COST_INTERVAL_MS,
    defaultQuality: DEFAULT_QUALITY,
  },
  log: cloudLog,
  onJoinUrl: joinUrlFor,
  api: {
    resolveGame,
    initGame,
    pollQueue,
    claimGame,
    applyServerData,
    applyInitialQuality,
    collectGifts: collectDailyGifts,
  },
});

app.get('/cloud', (req, res) => res.redirect('/cloud.html'));
app.get('/cloud.html', (req, res) => res.sendFile(path.join(__dirname, 'cloud.html')));
app.use('/api/cloud', cloudRouter);

app.get('/api/cloud/health', (req, res) => {
  res.json({
    ok: true,
    service: 'kyro-cloud',
    pool: cloudManager.poolStatus(),
    sessions: cloudManager.reservations.size,
    quality: DEFAULT_QUALITY,
    quality_label: QUALITY_GRADES[DEFAULT_QUALITY],
    uptime: process.uptime(),
  });
});

// Make one new Ottaplay account through Tor for a launch from the Polestar
// Cloud loader. Requests wait in the Tor account queue; the response sends a
// queue ticket in its headers at once and the login details when ready.
app.post('/api/cloud/account', async (req, res) => {
  // With the pool on, hand out a ready account at once and refill in the
  // background. If the pool is empty, fall through to the Tor queue.
  const pooled = cloudManager.takePooledAccount();
  if (pooled) {
    cloudLog(`using a ready pooled account (${cloudManager.poolStatus().ready} left)`);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, pooled: true, account: { email: pooled.email, password: pooled.password, nickname: pooled.nickname }, session: accountSession(pooled) });
  }
  const entry = accountQueue.enqueue('launch');
  if (!entry) {
    return res.status(503).json({ error: 'The Tor account queue is full right now. Try again in a few minutes.' });
  }
  cloudLog(`account ticket ${entry.ticket} for a Polestar launch (${entry.position} in line)`);
  res.status(200);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Queue-Ticket', entry.ticket);
  res.setHeader('X-Queue-Position', String(entry.position));
  res.flushHeaders();
  let finished = false;
  res.on('close', () => { if (!finished) accountQueue.cancel(entry.job); });
  try {
    const account = await entry.promise;
    finished = true;
    if (entry.job.cancelled || res.writableEnded || res.destroyed) return;
    res.end(JSON.stringify({ ok: true, account: { email: account.email, password: account.password, nickname: account.nickname }, session: accountSession(account) }));
  } catch (e) {
    finished = true;
    if (entry.job.cancelled || res.writableEnded || res.destroyed) return;
    res.end(JSON.stringify({ ok: false, error: friendlyError(e) }));
  }
});

// Sign in a saved account through Tor and return its Ottaplay session token.
// Used by Polestar when the signup token cannot be reused, so the browser does
// not send a raw login request to Ottaplay over the VPS or VPN IP.
app.post('/api/cloud/login', async (req, res) => {
  const email = String((req.body && req.body.email) || '').trim();
  const password = String((req.body && req.body.password) || '');
  if (!email || !password) return res.status(400).json({ ok: false, error: 'Email and password are required.' });
  // Ottaplay binds the token to sn = md5(navigator.platform + navigator.userAgent + JY-HASH)
  // when the JY-HASH cookie is set. Polestar sends the browser values so the
  // token matches the sn the browser sends with the cookie.
  const explicitSn = String((req.body && req.body.sn) || '').trim();
  const jyHash = String((req.body && req.body.jyHash) || '').trim();
  const platform = String((req.body && req.body.platform) || '');
  const userAgent = String((req.body && req.body.userAgent) || '');
  const loginSn = /^[a-f0-9]{32}$/i.test(explicitSn)
    ? explicitSn.toLowerCase()
    : (jyHash && userAgent
      ? crypto.createHash('md5').update(platform + userAgent + jyHash).digest('hex')
      : '');
  cloudLog(`signing in ${email} through Tor`);
  const login = await accountLogin(email, password, true, loginSn);
  if (!login.ok) {
    cloudLog(`sign-in failed for ${email}: ${login.error}`);
    return res.status(502).json({
      ok: false,
      error: login.error,
      http_status: login.httpStatus || 0,
      ottaplay_status: login.appStatus,
    });
  }
  cloudLog(`sign-in ok for ${email}`);
  await collectDailyGifts({ sn: login.sn, token: login.token, tokenRaw: login.tokenRaw, email }, 'login').catch(() => {});
  res.json({ ok: true, session: { token: login.token, tokenRaw: login.tokenRaw, sn: login.sn } });
});

// Queue status for a waiting launch (ticket in the query) or the whole queue.
app.get('/api/cloud/account/queue', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ticket = String(req.query.ticket || '');
  if (!ticket) return res.json(accountQueue.snapshot());
  const answer = accountQueue.ticket(ticket);
  if (!answer) return res.status(404).json({ ok: false, error: 'Queue ticket not found.' });
  res.json(answer);
});

app.get('/api/cloud/games', async (req, res) => {
  try {
    const games = await getCatalog(req.query.refresh === '1');
    res.json({ count: games.length, updated_at: catalogAt, games });
  } catch (e) {
    res.status(502).json({ error: friendlyError(e) });
  }
});

// Start (or keep) making the pool accounts. Called when the cloud page opens,
// so no accounts are made for servers that never use the pool.
app.post('/api/cloud/pool/start', (req, res) => {
  if (!POOL_ENABLED) return res.json({ ok: true, pool: cloudManager.poolStatus(), disabled: true });
  cloudManager.maybeFill();
  res.json({ ok: true, pool: cloudManager.poolStatus() });
});

if (POOL_ENABLED) {
  setInterval(() => {
    // Keep the pool warm only while the cloud page has asked for accounts.
    if (Date.now() >= poolWantedUntil) return;
    cloudManager.maybeFill();
  }, 60000).unref?.();
}
app.post('/api/cloud/pool/want', (req, res) => {
  poolWantedUntil = Date.now() + 2 * 60 * 1000;
  res.json({ ok: true });
});

app.get('/otta/v1/games', async (req, res) => {
  try {
    const games = await getCatalog(req.query.refresh === '1');
    res.json({ count: games.length, updated_at: catalogAt, games });
  } catch (e) {
    res.status(502).json({ error: friendlyError(e) });
  }
});

app.post('/otta/v1/createSession', async (req, res) => {
  const { game_id, game_key, title } = req.body || {};
  if (!game_id && !game_key) {
    return res.status(400).json({ error: 'Pick a game first.' });
  }
  if (sessions.size >= MAX_CONCURRENT_SESSIONS) {
    return res.status(429).json({ error: 'All cloud slots are busy right now. Wait a minute and try again.' });
  }

  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders();
  req.setTimeout(0);

  const uuid = crypto.randomUUID();
  const session = {
    uuid,
    state: 'creating',
    created_at: Date.now(),
    max_session_seconds: MAX_SESSION_SECONDS,
    game_id: Number(game_id) || 0,
    game_key: typeof game_key === 'string' ? game_key : '',
    title: typeof title === 'string' ? title : '',
    quality: DEFAULT_QUALITY,
    requested_quality: DEFAULT_QUALITY,
    level_config: null,
    rate_level_sent: false,
    account: null,
    sn: '',
    sc_id: 0,
    bs_sc_id: 0,
    gl_key: '',
    play_config: '',
    turns: [],
    message_server: null,
    clientWs: null,
    upstreamWs: null,
    client_closed: false,
    upstream_ready: false,
    ready_timeout: null,
  };
  sessions.set(uuid, session);

  let done = false;
  res.on('close', () => {
    if (!done) {
      session.client_closed = true;
      log(`client left during creation of ${uuid.slice(0, 8)}`);
      killSession(uuid, 'client_closed');
    }
  });

  let keepalive = null;
  const push = (obj) => {
    if (done || session.client_closed) return;
    try { res.write(JSON.stringify(obj) + '\n'); } catch {}
  };

  keepalive = setInterval(() => {
    if (done || session.client_closed) return;
    try { res.write('\n'); } catch {}
  }, 10000);

  try {
    push({ status: 'creating_account', uuid });

    const game = await resolveGame({ game_id, game_key, title });
    session.game_id = game.id;
    session.game_key = game.key;
    session.title = game.name || session.title;
    if (!sessions.has(uuid) || session.closing) return;

    const account = await createOttaAccount();
    if (!sessions.has(uuid)) return;
    session.account = account;
    session.sn = account.sn;
    await collectDailyGifts(account, 'launch').catch(() => {});
    if (!sessions.has(uuid)) return;

    push({ status: 'account_ready', uuid });
    push({ status: 'requesting_game', uuid });

    const init = await initGame(session);
    if (!sessions.has(uuid)) return;

    if (init.queued) {
      session.state = 'queued';
      session.queue_id = init.queue_id;
      let lastPos = init.initial_pos;
      const queuedAt = Date.now();
      push({ status: 'queue', uuid, queue_pos: lastPos, queued_at: queuedAt });

      const queueDeadline = Date.now() + QUEUE_TIMEOUT_MS;
      let pollErrors = 0;
      while (sessions.has(uuid) && !session.closing && Date.now() < queueDeadline) {
        await sleep(5000);
        if (!sessions.has(uuid) || session.closing) return;
        let pos;
        try {
          pos = await pollQueue(session);
          pollErrors = 0;
        } catch (e) {
          pollErrors++;
          log(`queue poll failed on ${uuid.slice(0, 8)}: ${e.message}`);
          if (pollErrors >= 5) throw new Error('Could not check the Ottaplay queue. Try again.');
          continue;
        }
        if (pos === 0) {
          const serverData = await claimGame(session);
          applyServerData(session, serverData);
          await applyInitialQuality(session);
          if (!sessions.has(uuid) || session.closing) return;
          session.state = 'finished_queue';
          session.finished_at = Date.now();
          clearTimeout(session.startgame_timeout);
          session.startgame_timeout = setTimeout(() => killSession(uuid, 'startgame_timeout'), STARTGAME_TIMEOUT_MS);
          push({ status: 'finished_queue', uuid });
          return;
        }
        if (pos !== lastPos) {
          lastPos = pos;
          push({ status: 'queue', uuid, queue_pos: pos, queued_at: queuedAt });
        }
      }
      throw new Error('Queue wait timed out. Try again.');
    }

    applyServerData(session, init.server_data);
    await applyInitialQuality(session);
    if (!sessions.has(uuid) || session.closing) return;
    session.state = 'finished_queue';
    session.finished_at = Date.now();
    session.startgame_timeout = setTimeout(() => killSession(uuid, 'startgame_timeout'), STARTGAME_TIMEOUT_MS);
    push({ status: 'finished_queue', uuid });
  } catch (e) {
    const message = friendlyError(e);
    log(`launch failed for ${uuid.slice(0, 8)}: ${e.message}`);
    push({ status: 'error', error: message });
    killSession(uuid, 'creation_error');
  } finally {
    done = true;
    clearInterval(keepalive);
    try { res.end(); } catch {}
  }
});

app.post('/otta/v1/startGame', (req, res) => {
  const { uuid } = req.body || {};
  if (!uuid) return res.status(400).json({ error: 'Missing session id.' });
  const session = sessions.get(uuid);
  if (!session) return res.status(404).json({ error: 'Session not found or expired.' });
  if (session.state !== 'finished_queue') {
    return res.status(400).json({ error: `Session is not ready to start (state: ${session.state}).` });
  }

  clearTimeout(session.startgame_timeout);
  session.state = 'active';
  session.game_started_at = Date.now();
  session.ready_sent = false;
  session.upstream_ready = false;
  session.ended_reason = '';

  resetPingTimeout(uuid);
  session.session_timeout = setTimeout(
    () => killSession(uuid, 'max_session_length'),
    session.max_session_seconds * 1000,
  );
  session.costInterval = setInterval(() => doCost(session), COST_INTERVAL_MS);

  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    ...session.turns.map((t) => ({
      urls: t.turn_url,
      username: t.turn_user,
      credential: t.turn_password,
    })),
  ];
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : (req.protocol === 'https' ? 'https' : 'http');
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const hostHeader = forwardedHost || req.headers.host || `127.0.0.1:${PORT}`;
  const signalingWs = `${proto === 'https' ? 'wss' : 'ws'}://${hostHeader}/otta/v1/signal/${uuid}`;

  connectUpstream(session);
  clearTimeout(session.ready_timeout);
  session.ready_timeout = setTimeout(() => {
    if (session.upstream_ready || session.closing) return;
    log(`start timeout on ${uuid.slice(0, 8)}: no start_game from the game server`);
    failSession(session, 'start_timeout', 'The game did not start in time. Try again or pick another game.');
  }, READY_TIMEOUT_MS);

  log(`startGame ${session.game_key} → ${uuid.slice(0, 8)} (${session.max_session_seconds}s, quality=${session.quality})`);
  res.json({
    ice_servers: iceServers,
    signaling_ws: signalingWs,
    max_seconds: session.max_session_seconds,
    quality: session.quality,
    requested_quality: session.requested_quality,
    quality_label: QUALITY_GRADES[session.quality] || '',
  });
});

app.post('/otta/v1/setQuality', async (req, res) => {
  const { uuid, quality } = req.body || {};
  const grade = Number(quality);
  if (!QUALITY_GRADES[grade]) {
    return res.status(400).json({ error: 'Pick a stream quality from Speed to Top.' });
  }
  const session = sessions.get(uuid);
  if (!session) return res.status(404).json({ error: 'Session not found or expired.' });
  if (session.state !== 'active') return res.status(409).json({ error: 'The stream is not ready yet.' });
  if (grade === session.quality && session.level_config != null) {
    return res.json({ ok: true, quality: grade, label: QUALITY_GRADES[grade] });
  }
  try {
    let applied = grade;
    let level;
    try {
      level = await requestDisplayGrade(session, applied);
    } catch (e) {
      if (applied === STANDARD_QUALITY) throw e;
      log(`quality ${uuid.slice(0, 8)}: change to grade ${applied} (${QUALITY_GRADES[applied]}) refused: ${e.message}; trying Standard`);
      applied = STANDARD_QUALITY;
      level = await requestDisplayGrade(session, applied);
    }
    if (!sessions.has(uuid) || session.closing) return;
    session.level_config = level;
    session.quality = applied;
    session.rate_level_sent = false;
    const sent = sendRateLevel(session);
    log(`quality ${uuid.slice(0, 8)}: changed to grade ${applied} (${QUALITY_GRADES[applied]})${applied !== grade ? ` fallback from ${grade}` : ''}${sent ? '' : ' (will send when the stream is ready)'}`);
    res.json({ ok: true, quality: applied, label: QUALITY_GRADES[applied] });
  } catch (e) {
    log(`quality ${uuid.slice(0, 8)}: change to grade ${grade} refused: ${e.message}`);
    res.status(409).json({ error: qualityErrorMessage(e, grade) });
  }
});

app.post('/otta/v1/pingSession', (req, res) => {
  const { uuid } = req.body || {};
  if (!uuid) return res.status(400).json({ error: 'Missing session id.' });
  const session = sessions.get(uuid);
  if (!session) return res.status(404).json({ error: 'Session ended.' });
  if (session.state !== 'active') return res.status(400).json({ error: 'Session is not active.' });

  resetPingTimeout(uuid);
  const used = Math.floor((Date.now() - session.game_started_at) / 1000);
  res.json({
    session_time_used_seconds: used,
    session_time_limit_seconds: session.max_session_seconds,
  });
});

app.post('/otta/v1/quitSession', (req, res) => {
  const { uuid } = req.body || {};
  if (uuid) killSession(uuid, 'quit_requested');
  res.json({ status: 'ok' });
});

const server = app.listen(PORT, HOST, () => log(`listening on ${HOST}:${PORT}`));
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch {}
  // Polestar's proxy forwards /api/cloud/signal/<uuid> unchanged, so accept
  // both the launcher path and the cloud path here.
  const match = pathname.match(/^\/(?:otta\/v1|api\/cloud)\/signal\/([0-9a-f-]{36})$/i);
  if (!match) return socket.destroy();
  const session = sessions.get(match[1]);
  const cloudReservation = cloudManager.reservations.get(match[1]);
  if (!cloudReservation || cloudReservation.state !== 'active') {
    if (!session || session.state !== 'active') return socket.destroy();
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    if (cloudReservation && cloudReservation.state === 'active') {
      return cloudRouter.attachSignalSocket(cloudReservation, ws);
    }
    if (session.clientWs && session.clientWs.readyState === WebSocket.OPEN) {
      try { session.clientWs.close(1000, 'replaced'); } catch {}
    }
    session.clientWs = ws;
    if (session.ready_sent) ws.send(JSON.stringify({ type: 'game_ready' }));

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      const up = session.upstreamWs;
      if (!up || up.readyState !== WebSocket.OPEN) return;
      if (msg.type === 'rtc_offer' && msg.sdp) {
        up.send(JSON.stringify({
          id: 'rtc_sdp',
          from: session.sn,
          to: session.gl_key,
          body: { sdp: msg.sdp, type: 'offer' },
        }));
        if (session.level_config != null && !session.rate_level_sent) sendRateLevel(session);
      } else if (msg.type === 'rtc_candidate' && msg.candidate) {
        up.send(JSON.stringify({
          id: 'rtc_sdp',
          from: session.sn,
          to: session.gl_key,
          body: { type: 'candidate', sdp: msg.candidate },
        }));
      }
    });
    ws.on('close', () => {
      if (session.clientWs === ws) session.clientWs = null;
    });
    ws.on('error', () => {});
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [uuid, s] of sessions) {
    if (s.state === 'creating' && now - s.created_at > 4 * 60 * 1000) killSession(uuid, 'reaper:creating');
    else if (s.state === 'queued' && now - s.created_at > 12 * 60 * 1000) killSession(uuid, 'reaper:queued');
    else if (s.state === 'finished_queue' && s.finished_at && now - s.finished_at > 60 * 1000) killSession(uuid, 'reaper:finished_queue');
    else if (s.state === 'active' && s.game_started_at && now - s.game_started_at > s.max_session_seconds * 1000 + 2000) {
      killSession(uuid, 'reaper:max_session');
    }
  }
}, 60000).unref?.();

process.on('unhandledRejection', (error) => log('unhandled rejection: ' + ((error && error.stack) || error)));

function shutdown() {
  cloudManager.stop();
  for (const uuid of sessions.keys()) killSession(uuid, 'shutdown');
  try { wss.close(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
