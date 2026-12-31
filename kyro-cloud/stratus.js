// Stratus-style Ottaplay account pool.
//
// Inspired by https://github.com/x8rr/stratus-api: accounts are made ahead of
// time, kept in a pool, and handed to a player when they pick a game. The pool
// makes a fixed number of accounts per hour. Each account is signed up through
// Tor with a new exit IP.
//
// This file has no dependencies. server.js passes the Ottaplay helpers in.
'use strict';

const crypto = require('crypto');

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function friendlyError(error) {
  const msg = String((error && error.message) || error || 'Unknown error');
  if (/tor exit is not available|tor control|control_auth_cookie/i.test(msg)) {
    return 'The Tor exit is not available right now. Wait a moment, then try again.';
  }
  if (/rate limit|too many|try again later|throttl/i.test(msg)) {
    return 'Ottaplay is rate-limiting new accounts right now. Wait a minute, then try again.';
  }
  if (/temporar|dispos|throwaway|not supported|domain/i.test(msg)) {
    return 'Ottaplay refused the temporary email address. Try again to get a different mail provider.';
  }
  if (/paid|membership|recharge|3004/i.test(msg)) {
    return 'This game needs a paid Ottaplay membership. Pick another game.';
  }
  if (/rejected the new account login|status 100/i.test(msg)) {
    return 'Ottaplay rejected the new account login. Try again.';
  }
  if (/temporary mail service/i.test(msg)) {
    return 'The temporary mail service is not responding. Try again in a moment.';
  }
  if (/executable doesn't exist|browserType\.launch|browser has been closed|playwright/i.test(msg)) {
    return 'The signup browser could not start. Check the server logs.';
  }
  return msg;
}

function isFinishedReason(reason) {
  return reason === 'out_of_time' || reason === 'cost_rejected' || reason === 'max_session_length' ||
    reason === 'client_closed' || reason === 'quit_requested' || reason === 'startgame_timeout' ||
    reason === 'client_never_entered';
}

function createSessionManager({ createAccount, log = () => {}, servers = () => [], config = {} }) {
  const POOL_ENABLED = config.poolEnabled !== false;
  const POOL_TARGET = POOL_ENABLED ? Math.max(1, Math.trunc(num(config.poolTarget, 10))) : 0;
  const ACCOUNTS_PER_HOUR = Math.max(1, Math.trunc(num(config.accountsPerHour, 20)));
  const POOL_SPACING_MS = Math.max(0, num(config.poolSpacingMs, 40000));
  const POOL_MAX_AGE_MS = Math.max(60_000, num(config.poolMaxAgeMs, 45 * 60_000));
  const MAX_RESERVATIONS = Math.max(1, Math.trunc(num(config.maxReservations, 25)));
  const MAX_SESSION_SECONDS = Math.max(60, num(config.maxSessionSeconds, 20 * 60));
  const PING_TIMEOUT_MS = Math.max(10_000, num(config.pingTimeoutMs, 120_000));
  const CREATING_TIMEOUT_MS = Math.max(30_000, num(config.creatingTimeoutMs, 4 * 60_000));
  const QUEUED_MAX_AGE_MS = Math.max(60_000, num(config.queuedMaxAgeMs, 12 * 60_000));
  const FINISHED_TIMEOUT_MS = Math.max(10_000, num(config.finishedTimeoutMs, 60_000));
  const ENTRY_TIMEOUT_MS = Math.max(10_000, num(config.entryTimeoutMs, 180_000));
  const ONE_HOUR = 60 * 60 * 1000;

  const pool = []; // ready accounts: { email, sn, token, tokenRaw, via, createdAt }
  const reservations = new Map(); // uuid -> reservation
  const endedReasons = new Map(); // uuid -> reason
  const state = { filling: false, retryAt: 0, lastError: '', lastToken: '' };
  const stats = { created: 0, failures: 0 };
  const stamps = []; // creation times inside the last hour
  const lastCreationAt = { at: 0 };

  function pruneStamps(now = Date.now()) {
    while (stamps.length && now - stamps[0] >= ONE_HOUR) stamps.shift();
  }

  // Remove ready accounts that are too old. Each pooled account is used at
  // most once: it is removed from the pool when a launch takes it.
  function prunePool(now = Date.now()) {
    let removed = 0;
    for (let i = pool.length - 1; i >= 0; i--) {
      if (now - pool[i].createdAt >= POOL_MAX_AGE_MS) {
        pool.splice(i, 1);
        removed += 1;
      }
    }
    if (removed) log(`pool: dropped ${removed} stale account${removed === 1 ? '' : 's'}`);
  }

  function poolStatus() {
    const now = Date.now();
    pruneStamps(now);
    if (POOL_ENABLED) prunePool(now);
    const ready = POOL_ENABLED ? pool.length : 0;
    const nextAt = state.retryAt > now
      ? state.retryAt
      : (stamps.length >= ACCOUNTS_PER_HOUR ? stamps[0] + ONE_HOUR + 1000 : 0);
    return {
      enabled: POOL_ENABLED,
      target: POOL_TARGET,
      ready,
      filling: state.filling,
      perHour: ACCOUNTS_PER_HOUR,
      madeLastHour: stamps.length,
      createdTotal: stats.created,
      nextAttemptInMs: Math.max(0, nextAt - now),
      lastError: state.lastError,
    };
  }

  function recordCreated() {
    lastCreationAt.at = Date.now();
    stamps.push(lastCreationAt.at);
    stats.created += 1;
  }

  // Remove the next ready account from the pool. It is never put back.
  function takeFromPool() {
    prunePool();
    return pool.shift() || null;
  }

  function maybeFill() {
    if (!POOL_ENABLED) return;
    if (state.filling) return;
    prunePool();
    if (pool.length >= POOL_TARGET) return;
    if (Date.now() < state.retryAt) return;
    fillPool().catch(() => {});
  }

  async function fillPool() {
    if (!POOL_ENABLED || state.filling) return;
    state.filling = true;
    try {
      for (;;) {
        prunePool();
        if (pool.length >= POOL_TARGET) return;
        const now = Date.now();
        pruneStamps(now);
        if (now < state.retryAt) return;
        if (stamps.length >= ACCOUNTS_PER_HOUR) {
          const next = stamps[0] + ONE_HOUR + 1000;
          state.retryAt = next;
          log(`pool: hourly limit reached (${stamps.length}/${ACCOUNTS_PER_HOUR}); next account after ${Math.round((next - now) / 1000)}s`);
          return;
        }
        const gap = POOL_SPACING_MS - (now - lastCreationAt.at);
        if (gap > 0) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(gap + 50, ONE_HOUR)));
          pruneStamps(Date.now());
          if (stamps.length >= ACCOUNTS_PER_HOUR) {
            state.retryAt = stamps[0] + ONE_HOUR + 1000;
            return;
          }
        }
        try {
          const account = await createAccount({ purpose: 'pool' });
          pool.push({ ...account, createdAt: Date.now() });
          recordCreated();
          state.lastError = '';
          log(`pool: ready (${pool.length}/${POOL_TARGET}) — ${account.email}`);
        } catch (error) {
          stats.failures += 1;
          state.lastError = friendlyError(error);
          const backoff = /rate limit|too many|throttl/i.test(String(error && error.message)) ? 60_000 : 15_000;
          state.retryAt = Date.now() + backoff;
          log(`pool: fill failed — ${error && error.message}; retry in ${Math.round(backoff / 1000)}s`);
          return;
        }
      }
    } finally {
      state.filling = false;
    }
  }

  // Hand out a ready pooled account to a caller that is not a reservation
  // (the Polestar Cloud loader). Returns null when the pool is off or empty.
  function takePooledAccount() {
    if (!POOL_ENABLED) return null;
    const pooled = takeFromPool();
    if (!pooled) return null;
    log(`pool: using ${pooled.email} for one launch (${pool.length}/${POOL_TARGET} ready left)`);
    maybeFill();
    return pooled;
  }

  // Reserve an account for a launch. Uses a pre-made account first when the
  // pool is on. Otherwise the account is made now through Tor.
  async function reserveAccount() {
    const pooled = POOL_ENABLED ? takeFromPool() : null;
    if (pooled) {
      log(`pool: using ${pooled.email} for one session (${pool.length}/${POOL_TARGET} ready left)`);
      maybeFill();
      return { ...pooled, pooled: true };
    }
    const now = Date.now();
    pruneStamps(now);
    if (stamps.length < ACCOUNTS_PER_HOUR) {
      try {
        const account = await createAccount({ purpose: POOL_ENABLED ? 'on-demand' : 'launch', deadlineAt: now + 260_000 });
        recordCreated();
        state.lastError = '';
        maybeFill();
        return { ...account, pooled: false };
      } catch (error) {
        state.lastError = friendlyError(error);
        throw error;
      }
    }
    return null;
  }

  function send(reservation, payload) {
    const ws = reservation.clientWs;
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(payload)); } catch {}
    }
  }

  function stopGame(reservation) {
    if (!reservation.account || !reservation.sc_id) return;
    try { Promise.resolve(servers().stopGame(reservation)).catch(() => {}); } catch {}
  }

  function killReservation(uuid, reason = 'ended') {
    const reservation = reservations.get(uuid);
    if (!reservation || reservation.closing) return;
    reservation.closing = true;

    clearTimeout(reservation.startgame_timeout);
    clearTimeout(reservation.ready_timeout);
    clearTimeout(reservation.session_timeout);
    clearTimeout(reservation.ping_timeout);
    clearTimeout(reservation.enter_timeout);
    clearInterval(reservation.costInterval);
    clearInterval(reservation.upstream_ping);

    try {
      if (reservation.clientWs) reservation.clientWs.close(1000, reason);
    } catch {}
    try {
      if (reservation.upstreamWs) {
        // Stop any upstream reconnect retry, then close the socket.
        reservation.upstreamWs.on('close', () => {});
        reservation.upstreamWs.terminate();
      }
    } catch {}
    if (reason !== 'client_never_entered' || reservation.entered) stopGame(reservation);

    reservations.delete(uuid);
    endedReasons.set(uuid, reason);
    if (endedReasons.size > 200) endedReasons.delete(endedReasons.keys().next().value);
    log(`session ${uuid.slice(0, 8)} ended (${reason})`);
  }

  function resetPingTimeout(uuid) {
    const reservation = reservations.get(uuid);
    if (!reservation) return;
    clearTimeout(reservation.ping_timeout);
    reservation.ping_timeout = setTimeout(() => killReservation(uuid, 'ping_timeout'), PING_TIMEOUT_MS);
  }

  async function doCost(reservation) {
    if (!reservation || !reservation.account || !reservation.sc_id) return;
    try {
      const res = await servers().cost(reservation);
      const raw = JSON.stringify(res);
      const tag = reservation.uuid.slice(0, 8);
      const status = Number(res && res.status);
      const remain = status === 200 ? Number(res.data && res.data.remain_times) : NaN;
      const outOfTime = Boolean(res) && (status === 3013 || (status === 200 && Number.isFinite(remain) && remain <= 0));
      log(`cost check on ${tag}: status=${res && res.status != null ? res.status : 'none'}${outOfTime ? ' out of time' : ''} raw=${String(raw).slice(0, 600)}`);
      if (outOfTime) killReservation(reservation.uuid, 'out_of_time');
    } catch (error) {
      log('cost check failed: ' + (error && error.message));
    }
  }

  function failReservation(reservation, reason, message) {
    send(reservation, { type: 'session_error', message });
    killReservation(reservation.uuid, reason);
  }

  function markReady(reservation) {
    if (reservation.ready_sent) return;
    reservation.ready_sent = true;
    send(reservation, { type: 'game_ready' });
  }

  function sendRateLevel(reservation) {
    if (reservation.level_config == null) return false;
    const ws = reservation.upstreamWs;
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({
      id: 'set_rate_level',
      from: reservation.sn,
      to: reservation.gl_key,
      level_config: reservation.level_config,
    }));
    reservation.rate_level_sent = true;
    log(`set_rate_level sent grade=${reservation.quality} on ${reservation.uuid.slice(0, 8)}`);
    return true;
  }

  function connectUpstream(reservation) {
    const ws = new (servers().WebSocket)(reservation.message_server.url, {
      perMessageDeflate: false,
      maxPayload: 1024 * 1024,
    });
    reservation.upstreamWs = ws;
    const tag = reservation.uuid.slice(0, 8);

    const sendUp = (payload) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(payload));
    };

    ws.on('open', () => {
      sendUp({
        id: 'register',
        type: 'webUA',
        uid: reservation.sn,
        token: servers().decodeToken(reservation.message_server.token || ''),
      });
      reservation.upstream_ping = setInterval(() => {
        sendUp({
          id: 'ping',
          uid: reservation.sn,
          type: 'webUA',
          status: 'gaming',
          sc_id: reservation.bs_sc_id,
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
            from: reservation.sn,
            to: reservation.gl_key,
            game_args: '',
            gp_num: 0,
            play_config: reservation.play_config,
            simpleHandler: null,
            body: {
              force_soft_dec: 0,
              session_id: reservation.bs_sc_id,
              sn_user_id: reservation.sn,
              game_name: null,
              joystick_num: 2,
            },
          });
        } else {
          failReservation(reservation, 'register_failed', `Ottaplay refused the stream connection (code ${data.code != null ? data.code : '?'}). Try again.`);
        }
      } else if (data.id === 'start_game_ack') {
        log(`upstream start_game_ack ${data.code} on ${tag}`);
        if (data.code != null && data.code !== 200) {
          failReservation(reservation, 'start_game_ack_error', `Ottaplay refused the start request (code ${data.code}). Try again.`);
        }
      } else if (data.id === 'start_game') {
        const code = body.code != null ? body.code : data.code;
        if (code === 200) {
          if (!reservation.upstream_ready) {
            reservation.upstream_ready = true;
            clearTimeout(reservation.ready_timeout);
            markReady(reservation);
          }
        } else if (!reservation.upstream_ready) {
          failReservation(reservation, 'start_game_error', `The game server refused to start the game (code ${code != null ? code : '?'}${body.msg ? ': ' + body.msg : ''}). Try again or pick another game.`);
        }
      } else if (data.id === 'rtc_sdp') {
        if (!data.body) return;
        if (data.body.type === 'answer') send(reservation, { type: 'rtc_answer', sdp: data.body });
        else if (data.body.type === 'candidate' && data.body.sdp) send(reservation, { type: 'rtc_candidate', candidate: data.body.sdp });
      } else if (data.id === 'server_err') {
        const code = body.code != null ? body.code : data.code;
        log(`upstream server_err code=${code != null ? code : '?'} on ${tag}`);
        if (code === 511) {
          send(reservation, { type: 'session_end', message: 'The game session ended on the game server.' });
          killReservation(reservation.uuid, 'server_err_511');
        } else {
          failReservation(reservation, 'server_err', `The game server reported an error (code ${code != null ? code : '?'}). Try again or pick another game.`);
        }
      } else if (data.id === 'stop_session') {
        send(reservation, { type: 'session_end', message: 'The game session ended on the game server.' });
        killReservation(reservation.uuid, 'stop_session');
      }
    });

    ws.on('close', () => {
      clearInterval(reservation.upstream_ping);
      if (reservation.closing) return;
      if (!reservation.entered && !reservation.clientWs) {
        // The player never opened the stream: this is only a reserved account
        // that was released. Do not send them an error.
        log(`session ${reservation.uuid.slice(0, 8)}: game closed before the stream was opened`);
        killReservation(reservation.uuid, 'client_never_entered');
        return;
      }
      if (!reservation.upstream_ready) failReservation(reservation, 'upstream_closed', 'The game server closed the connection before the game started. Try again.');
      else killReservation(reservation.uuid, 'upstream_closed');
    });
    ws.on('error', (error) => log(`upstream signal error on ${tag}: ${error.message}`));
  }

  // Release a reservation whose client never opened the signaling socket.
  function maybeReleaseIfGone(uuid) {
    const reservation = reservations.get(uuid);
    if (!reservation || reservation.closing) return;
    if (reservation.clientWs) return;
    if (Date.now() - reservation.created_at > ENTRY_TIMEOUT_MS) {
      log(`session ${uuid.slice(0, 8)}: client did not enter; releasing the account`);
      killReservation(uuid, 'client_never_entered');
    }
  }

  const reaper = setInterval(() => {
    const now = Date.now();
    for (const [uuid, s] of reservations) {
      if (s.closing) continue;
      if (s.state === 'creating' && now - s.created_at > CREATING_TIMEOUT_MS) killReservation(uuid, 'reaper:creating');
      else if (s.state === 'queued' && now - s.created_at > QUEUED_MAX_AGE_MS) killReservation(uuid, 'reaper:queued');
      else if (s.state === 'finished_queue' && s.finished_at && now - s.finished_at > FINISHED_TIMEOUT_MS) killReservation(uuid, 'reaper:finished_queue');
      else if (s.state === 'active' && s.game_started_at && now - s.game_started_at > s.max_session_seconds * 1000 + 2000) killReservation(uuid, 'reaper:max_session');
      else if (s.state === 'active' && !s.session_timeout) killReservation(uuid, 'reaper:active_no_timeout');
      else maybeReleaseIfGone(uuid);
    }
    const cutoff = now - POOL_MAX_AGE_MS;
    for (let i = pool.length - 1; i >= 0; i -= 1) {
      if (pool[i].createdAt < cutoff) pool.splice(i, 1);
    }
  }, 60_000);
  reaper.unref?.();

  const warmer = setInterval(() => maybeFill(), 60_000);
  warmer.unref?.();

  return {
    pool,
    reservations,
    endedReasons,
    poolStatus,
    fillPool,
    maybeFill,
    reserveAccount,
    takePooledAccount,
    killReservation,
    resetPingTimeout,
    connectUpstream,
    doCost,
    stop() {
      clearInterval(reaper);
      clearInterval(warmer);
      for (const uuid of [...reservations.keys()]) killReservation(uuid, 'shutdown');
    },
  };
}

// ---------------------------------------------------------------------------
// HTTP routes. Pattern from stratus-api/api/api.js:
//   POST /api/cloud/session  → reserve an account, create the game session
//   POST /api/cloud/game     → open the stream (ICE + signaling URL)
//   POST /api/cloud/ping     → heartbeat + remaining time
//   POST /api/cloud/quit     → end the session
//   POST /api/cloud/release  → give back a reserved account that never entered
//   GET  /api/cloud/pool     → pool status + the sessions held for this client
// ---------------------------------------------------------------------------
function createCloudRouter({
  express,
  manager,
  api,
  config = {},
  log = () => {},
  onJoinUrl,
}) {
  const router = express.Router();
  const QUALITY = { 6: 'Speed', 7: 'Standard', 8: 'High', 9: 'Very-High', 10: 'Top' };
  const STANDARD_QUALITY = 7;
  const configuredQuality = Number(config.defaultQuality);
  const DEFAULT_QUALITY = QUALITY[configuredQuality] ? configuredQuality : STANDARD_QUALITY;
  const READY_TIMEOUT_MS = Math.max(10_000, num(config.readyTimeoutMs, 150_000));
  const MAX_RESERVATIONS = Math.max(1, Math.trunc(num(config.maxReservations, 25)));

  function clientIdOf(req) {
    const raw = String((req.body && req.body.clientId) || req.query.clientId || '').slice(0, 80);
    return /^[A-Za-z0-9_-]{8,80}$/.test(raw) ? raw : '';
  }

  function sessionsFor(clientId) {
    if (!clientId) return [];
    const out = [];
    for (const s of manager.reservations.values()) {
      if (s.clientId === clientId) out.push(s);
    }
    return out;
  }

  function signalSend(reservation, payload) {
    const ws = reservation.clientWs;
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(payload)); } catch {}
    }
  }

  function signalFail(reservation, reason, message) {
    signalSend(reservation, { type: 'session_error', message });
    manager.killReservation(reservation.uuid, reason);
  }

  function signalRateLevel(reservation) {
    if (reservation.level_config == null) return false;
    const ws = reservation.upstreamWs;
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({
      id: 'set_rate_level',
      from: reservation.sn,
      to: reservation.gl_key,
      level_config: reservation.level_config,
    }));
    reservation.rate_level_sent = true;
    return true;
  }

  router.get('/pool', (req, res) => {
    const clientId = clientIdOf(req);
    res.json({
      ok: true,
      pool: manager.poolStatus(),
      sessions: sessionsFor(clientId).map((s) => ({
        id: s.uuid,
        state: s.state,
        title: s.title,
        game_id: s.game_id,
        game_key: s.game_key,
        quality: s.quality,
        max_seconds: s.max_session_seconds,
        game_started_at: s.game_started_at || 0,
        started_at: s.created_at,
        cover: s.cover,
        join_url: s.join_url || '',
      })),
      now: Date.now(),
    });
  });

  // Reserve a pre-made account and start the game session. Answers with NDJSON
  // progress lines, the same steps as the Kyro launcher.
  router.post('/session', async (req, res) => {
    const { game_id, game_key, title, cover } = req.body || {};
    if (!game_id && !game_key) return res.status(400).json({ error: 'Pick a game first.' });
    if (manager.reservations.size >= MAX_RESERVATIONS) {
      return res.status(429).json({ error: 'All cloud slots are busy right now. Wait a minute and try again.' });
    }

    const uuid = crypto.randomUUID();
    const reservation = {
      uuid,
      state: 'creating',
      created_at: Date.now(),
      max_session_seconds: Number(config.maxSessionSeconds || 20 * 60),
      game_id: Number(game_id) || 0,
      game_key: typeof game_key === 'string' ? game_key : '',
      title: typeof title === 'string' ? title : '',
      cover: typeof cover === 'string' ? cover : '',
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
      clientId: clientIdOf(req),
      heartbeat: Date.now(),
      entered: false,
    };
    manager.reservations.set(uuid, reservation);

    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders();
    req.setTimeout(0);

    let done = false;
    res.on('close', () => {
      if (!done) {
        reservation.client_closed = true;
        log(`client left during creation of ${uuid.slice(0, 8)}`);
        manager.killReservation(uuid, 'client_closed');
      }
    });

    const push = (obj) => {
      if (done || reservation.client_closed) return;
      try { res.write(JSON.stringify(obj) + '\n'); } catch {}
    };

    const keepalive = setInterval(() => {
      if (done || reservation.client_closed) return;
      // A blank line would end an EventSource, so send a comment line.
      try { res.write(': keepalive\n'); } catch {}
    }, 10000);

    try {
      push({ status: 'reserving', uuid, pool: manager.poolStatus() });
      const game = await api.resolveGame({ game_id, game_key, title });
      reservation.game_id = game.id;
      reservation.game_key = game.key;
      reservation.title = game.name || reservation.title;
      if (!manager.reservations.has(uuid) || reservation.closing) return;

      // The account is reserved right here, when the game is picked.
      const account = await manager.reserveAccount();
      if (!manager.reservations.has(uuid) || reservation.closing) return;
      if (!account) {
        const p = manager.poolStatus();
        const wait = Math.max(1, Math.ceil(p.nextAttemptInMs / 60000));
        throw new Error(p.enabled
          ? `No Ottaplay account is ready in the pool and the hourly limit is reached (${p.madeLastHour}/${p.perHour} made this hour). Try again after ${wait} minute(s).`
          : `The hourly account limit is reached (${p.madeLastHour}/${p.perHour} made this hour). Try again after ${wait} minute(s).`);
      }
      reservation.account = account;
      reservation.sn = account.sn;
      if (api.collectGifts) {
        try { await api.collectGifts(account, 'session'); } catch {}
        if (!manager.reservations.has(uuid) || reservation.closing) return;
      }
      push({ status: 'account_ready', uuid, pooled: Boolean(account.pooled), pool: manager.poolStatus() });

      push({ status: 'requesting_game', uuid });
      const init = await api.initGame(reservation);
      if (!manager.reservations.has(uuid) || reservation.closing) return;

      if (init.queued) {
        reservation.state = 'queued';
        reservation.queue_id = init.queue_id;
        let lastPos = init.initial_pos;
        const queuedAt = Date.now();
        push({ status: 'queue', uuid, queue_pos: lastPos, queued_at: queuedAt });
        const queueDeadline = Date.now() + Math.max(30_000, num(config.queueTimeoutMs, 8 * 60_000));
        let pollErrors = 0;
        while (manager.reservations.has(uuid) && !reservation.closing && Date.now() < queueDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 5000));
          if (!manager.reservations.has(uuid) || reservation.closing) return;
          let pos;
          try {
            pos = await api.pollQueue(reservation);
            pollErrors = 0;
          } catch (error) {
            pollErrors += 1;
            log(`queue poll failed on ${uuid.slice(0, 8)}: ${error.message}`);
            if (pollErrors >= 5) throw new Error('Could not check the Ottaplay queue. Try again.');
            continue;
          }
          if (pos === 0) {
            const serverData = await api.claimGame(reservation);
            api.applyServerData(reservation, serverData);
            await api.applyInitialQuality(reservation);
            if (!manager.reservations.has(uuid) || reservation.closing) return;
            reservation.state = 'finished_queue';
            reservation.finished_at = Date.now();
            clearTimeout(reservation.startgame_timeout);
            reservation.startgame_timeout = setTimeout(() => manager.killReservation(uuid, 'startgame_timeout'), Math.max(5_000, num(config.startGameTimeoutMs, 30_000)));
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

      api.applyServerData(reservation, init.server_data);
      await api.applyInitialQuality(reservation);
      if (!manager.reservations.has(uuid) || reservation.closing) return;
      reservation.state = 'finished_queue';
      reservation.finished_at = Date.now();
      reservation.startgame_timeout = setTimeout(() => manager.killReservation(uuid, 'startgame_timeout'), Math.max(5_000, num(config.startGameTimeoutMs, 30_000)));
      if (typeof onJoinUrl === 'function') {
        try { reservation.join_url = await onJoinUrl(uuid); } catch {}
      }
      push({ status: 'finished_queue', uuid, join_url: reservation.join_url || '' });
    } catch (error) {
      const message = friendlyError(error);
      log(`launch failed for ${uuid.slice(0, 8)}: ${error && error.message}`);
      push({ status: 'error', error: message });
      manager.killReservation(uuid, 'creation_error');
    } finally {
      done = true;
      clearInterval(keepalive);
      try { res.end(); } catch {}
    }
  });

  router.post('/game', (req, res) => {
    const { uuid } = req.body || {};
    if (!uuid) return res.status(400).json({ error: 'Missing session id.' });
    const reservation = manager.reservations.get(uuid);
    if (!reservation) {
      const reason = manager.endedReasons.get(uuid);
      const map = {
        out_of_time: 'Your 20 minute session is over.',
        cost_rejected: 'Your 20 minute session is over.',
        max_session_length: 'Your 20 minute session is over.',
        quit_requested: 'You closed this session.',
        client_closed: 'You closed this session.',
        client_never_entered: 'This session is over.',
        startgame_timeout: 'The game did not start in time. Try again.',
      };
      const text = map[reason] || 'Session not found or expired.';
      return res.status(isFinishedReason(reason) ? 410 : 404).json({ error: text, code: reason || 'expired' });
    }
    if (reservation.state !== 'finished_queue') {
      return res.status(400).json({ error: `Session is not ready to start (state: ${reservation.state}).` });
    }

    clearTimeout(reservation.startgame_timeout);
    reservation.state = 'active';
    reservation.game_started_at = Date.now();
    reservation.ready_sent = false;
    reservation.upstream_ready = false;
    reservation.heartbeat = Date.now();
    if (!reservation.entered) {
      reservation.entered = true;
      clearTimeout(reservation.enter_timeout);
      reservation.enter_timeout = setTimeout(() => {
        const s = manager.reservations.get(uuid);
        if (s && !s.clientWs) manager.killReservation(uuid, 'client_never_entered');
      }, 60_000);
      reservation.enter_timeout.unref?.();
    }

    manager.resetPingTimeout(uuid);
    reservation.session_timeout = setTimeout(
      () => manager.killReservation(uuid, 'max_session_length'),
      reservation.max_session_seconds * 1000,
    );
    reservation.session_timeout.unref?.();
    reservation.costInterval = setInterval(() => manager.doCost(reservation), Math.max(5_000, num(config.costIntervalMs, 25_000)));
    reservation.costInterval.unref?.();

    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      ...reservation.turns.map((t) => ({
        urls: t.turn_url,
        username: t.turn_user,
        credential: t.turn_password,
      })),
    ];
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : (req.secure ? 'https' : 'http');
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const hostHeader = forwardedHost || req.headers.host || '127.0.0.1';
    const signalingWs = `${proto === 'https' ? 'wss' : 'ws'}://${hostHeader}/api/cloud/signal/${uuid}`;

    manager.connectUpstream(reservation);
    clearTimeout(reservation.ready_timeout);
    reservation.ready_timeout = setTimeout(() => {
      if (reservation.upstream_ready || reservation.closing) return;
      log(`start timeout on ${uuid.slice(0, 8)}: no start_game from the game server`);
      signalFail(reservation, 'start_timeout', 'The game did not start in time. Try again or pick another game.');
    }, READY_TIMEOUT_MS);
    reservation.ready_timeout.unref?.();

    log(`startGame ${reservation.game_key} → ${uuid.slice(0, 8)} (${reservation.max_session_seconds}s, quality=${reservation.quality})`);
    res.json({
      uuid,
      ice_servers: iceServers,
      signaling_ws: signalingWs,
      max_seconds: reservation.max_session_seconds,
      quality: reservation.quality,
      quality_label: QUALITY[reservation.quality] || '',
      can_join: Boolean(onJoinUrl),
    });
  });

  router.post('/ping', (req, res) => {
    const { uuid } = req.body || {};
    if (!uuid) return res.status(400).json({ error: 'Missing session id.' });
    const reservation = manager.reservations.get(uuid);
    if (!reservation) {
      const reason = manager.endedReasons.get(uuid);
      const ended = reason && storeIsOutOfTime(reason);
      return res.status(404).json({ error: ended ? 'Your 20 minute session is over.' : 'Session ended.', code: ended ? 'out_of_time' : (reason || 'expired') });
    }
    reservation.heartbeat = Date.now();
    if (reservation.state !== 'active') {
      return res.json({
        ok: true,
        state: reservation.state,
        session_time_used_seconds: 0,
        session_time_limit_seconds: reservation.max_session_seconds,
      });
    }
    manager.resetPingTimeout(uuid);
    const used = Math.floor((Date.now() - reservation.game_started_at) / 1000);
    res.json({
      ok: true,
      state: 'active',
      session_time_used_seconds: used,
      session_time_limit_seconds: reservation.max_session_seconds,
    });
  });

  router.post('/quit', (req, res) => {
    const { uuid } = req.body || {};
    if (uuid) manager.killReservation(uuid, 'quit_requested');
    res.json({ ok: true });
  });

  // Give back the account held for a launch that the player cancelled or
  // refreshed. A reserved account is already spent, so it does not go back to
  // the pool. A session that never opened its game does not keep a game slot.
  router.post('/release', (req, res) => {
    const { uuid } = req.body || {};
    if (uuid) {
      const reservation = manager.reservations.get(uuid);
      if (reservation && !reservation.clientWs) manager.killReservation(uuid, 'client_never_entered');
    }
    res.json({ ok: true });
  });

  router.attachSignalSocket = function attachSignalSocket(reservation, ws) {
    if (reservation.clientWs && reservation.clientWs.readyState === 1) {
      try { reservation.clientWs.close(1000, 'replaced'); } catch {}
    }
    reservation.clientWs = ws;
    clearTimeout(reservation.enter_timeout);
    reservation.heartbeat = Date.now();
    if (reservation.ready_sent) ws.send(JSON.stringify({ type: 'game_ready' }));

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      const up = reservation.upstreamWs;
      if (!up || up.readyState !== 1) return;
      if (msg.type === 'rtc_offer' && msg.sdp) {
        up.send(JSON.stringify({
          id: 'rtc_sdp',
          from: reservation.sn,
          to: reservation.gl_key,
          body: { sdp: msg.sdp, type: 'offer' },
        }));
        if (reservation.level_config != null && !reservation.rate_level_sent) signalRateLevel(reservation);
      } else if (msg.type === 'rtc_candidate' && msg.candidate) {
        up.send(JSON.stringify({
          id: 'rtc_sdp',
          from: reservation.sn,
          to: reservation.gl_key,
          body: { type: 'candidate', sdp: msg.candidate },
        }));
      }
    });
    ws.on('close', () => {
      if (reservation.clientWs === ws) reservation.clientWs = null;
    });
    ws.on('error', () => {});
  };

  router.onJoinUrl = onJoinUrl;
  return router;
}

function storeIsOutOfTime(reason) {
  return reason === 'out_of_time' || reason === 'cost_rejected' || reason === 'max_session_length' ||
    reason === 'reaper:max_session';
}

module.exports = { createSessionManager, createCloudRouter, friendlyError };
