(function () {
  'use strict';

  const API = '/otta/v1';
  const $ = (id) => document.getElementById(id);

  const qInput = $('q');
  const qClear = $('qClear');
  const metaEl = $('meta');
  const gridEl = $('grid');
  const overlay = $('overlay');
  const sessionCover = $('sessionCover');
  const sessionTitleEl = $('sessionTitle');
  const timerEl = $('timer');
  const qualitySel = $('qualitySel');
  const toastEl = $('toast');
  const exitBtn = $('exitBtn');
  const launchPanel = $('launchPanel');
  const launchSpinner = $('launchSpinner');
  const launchTitle = $('launchTitle');
  const launchText = $('launchText');
  const launchSub = $('launchSub');
  const launchActions = $('launchActions');
  const retryBtn = $('retryBtn');
  const backBtn = $('backBtn');
  const streamWrap = $('streamWrap');
  const streamEl = $('stream');
  const connecting = $('connecting');
  const connectingText = $('connectingText');
  const audioBtn = $('audioBtn');
  const focusHint = $('focusHint');
  const endedPanel = $('endedPanel');
  const endedBackBtn = $('endedBackBtn');

  let games = [];
  let query = '';
  let current = null;
  let tickTimer = null;
  let pingTimer = null;
  let disconnectTimer = null;
  let connectTimer = null;
  let hintTimer = null;

  let pc = null;
  let pendingCandidates = [];
  let remoteDescriptionSet = false;
  let _dc = null;
  let sigWs = null;
  let intentionalClose = false;
  let streamFocused = false;
  let pointerLocked = false;
  let vMouseX = 0;
  let vMouseY = 0;
  let curX = 0;
  let curY = 0;
  let mouseButtons = 0;
  let escHoldTimer = null;
  const activeKeys = new Set();

  const STANDARD_QUALITY = 7;
  const preferredQuality = STANDARD_QUALITY;

  // Ottaplay sends a 0-based queue position and no wait time. Track the position changes
  // during the launch to estimate the wait and the ready time.
  function createQueueTracker() {
    const startedAt = Date.now();
    const samples = [];
    let position = 0;
    let lastChangeAt = startedAt;
    return {
      startedAt,
      update(raw) {
        const value = Math.max(1, Math.round(Number(raw)) + 1 || 1);
        if (value !== position) {
          position = value;
          lastChangeAt = Date.now();
        }
        samples.push({ at: lastChangeAt, pos: position });
        while (samples.length > 2 && Date.now() - samples[0].at > 8 * 60 * 1000) samples.shift();
      },
      get position() { return position; },
      estimate() {
        if (position <= 1) return { position, readyIn: 0, readyAt: null };
        const first = samples[0];
        const last = samples[samples.length - 1];
        if (samples.length > 1 && last.pos < first.pos) {
          const moved = first.pos - last.pos;
          const minutes = (last.at - first.at) / 60000;
          if (moved > 0 && minutes > 0.05) {
            const rate = moved / minutes;
            const readyIn = Math.max(1, Math.ceil((position - 1) / rate));
            return { position, readyIn, readyAt: Date.now() + readyIn * 60000 };
          }
        }
        return { position, readyIn: null, readyAt: null };
      },
    };
  }

  function queueText(tracker) {
    const info = tracker.estimate();
    const position = info.position;
    const line = position === 1 ? 'You are next in the queue.' : 'You are number ' + position + ' in the queue.';
    let eta = 'Working out the wait time...';
    if (info.readyIn != null) {
      const minutes = Math.max(1, Math.round(info.readyIn));
      eta = 'Ready in about ' + (minutes === 1 ? '1 minute' : minutes + ' minutes');
      if (info.readyAt) {
        const clock = new Date(info.readyAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (clock) eta += ' (around ' + clock + ')';
      }
    }
    return { line, eta };
  }

  let toastTimer = null;
  let catalogError = false;

  function notifyParent(type, extra) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ source: 'kyro-launcher', type }, extra || {}), '*');
      }
    } catch {}
  }

  function showToast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 4500);
  }

  function fmt(seconds) {
    const s = Math.max(0, Math.round(seconds));
    const m = Math.floor(s / 60);
    return String(m).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function render() {
    const q = query.trim().toLowerCase();
    const shown = games.filter((game) => {
      if (!q) return true;
      return (game.name + ' ' + (game.labels || []).join(' ')).toLowerCase().includes(q);
    });
    gridEl.textContent = '';
    const frag = document.createDocumentFragment();

    for (const game of shown) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'card';
      card.title = game.name;
      card.setAttribute('aria-label', 'Play ' + game.name);

      const img = document.createElement('img');
      img.className = 'thumb';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      if (game.img || game.icon) img.src = game.img || game.icon;
      img.addEventListener('error', () => {
        img.style.visibility = 'hidden';
      });

      const info = document.createElement('span');
      info.className = 'card-info';

      const name = document.createElement('span');
      name.className = 'card-name';
      name.textContent = game.name;

      const tag = document.createElement('span');
      tag.className = 'card-tag';
      tag.textContent = (game.labels && game.labels.slice(0, 2).join(' · ')) || 'PC cloud game';

      info.append(name, tag);
      card.append(img, info);
      card.addEventListener('click', () => startLaunch(game));
      frag.appendChild(card);
    }

    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = games.length ? 'No games match your search.' : 'No games are listed right now.';
      frag.appendChild(empty);
    }

    gridEl.appendChild(frag);
    metaEl.textContent = shown.length + ' of ' + games.length + ' games';
    qInput.placeholder = 'Search ' + games.length + ' games...';
    if (qClear) qClear.hidden = !qInput.value;
  }

  async function loadGames() {
    metaEl.textContent = 'Loading games...';
    catalogError = false;
    try {
      const res = await fetch(API + '/games', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !Array.isArray(data.games)) {
        throw new Error((data && data.error) || 'HTTP ' + res.status);
      }
      games = data.games;
      render();
    } catch (error) {
      console.error('[kyro]', error);
      catalogError = true;
      metaEl.textContent = 'Could not load games. Try again.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-ghost';
      retry.textContent = 'Retry';
      retry.addEventListener('click', loadGames);
      metaEl.appendChild(retry);
    }
  }

  qInput.addEventListener('input', () => {
    query = qInput.value || '';
    render();
  });
  if (qClear) {
    qClear.addEventListener('click', () => {
      qInput.value = '';
      query = '';
      render();
      qInput.focus();
    });
  }

  function resetPeer() {
    intentionalClose = true;
    if (sigWs) {
      try {
        sigWs.onmessage = null;
        sigWs.onclose = null;
        sigWs.onerror = null;
        sigWs.close();
      } catch {}
      sigWs = null;
    }
    if (pc) {
      try {
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {}
      pc = null;
    }
    _dc = null;
    pendingCandidates = [];
    remoteDescriptionSet = false;
    streamFocused = false;
    pointerLocked = false;
    activeKeys.clear();
    mouseButtons = 0;
    if (escHoldTimer) {
      clearTimeout(escHoldTimer);
      escHoldTimer = null;
    }
    if (disconnectTimer) {
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch {}
    try {
      if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
    } catch {}
    try {
      streamEl.pause();
    } catch {}
    streamEl.srcObject = null;
    streamEl.classList.remove('visible');
    streamEl.style.cursor = '';
    audioBtn.hidden = true;
    focusHint.hidden = true;
    connecting.hidden = false;
  }

  function quitRemote(uuid) {
    try {
      fetch(API + '/quitSession', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }

  function openOverlay(game) {
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    sessionTitleEl.textContent = game.name;
    sessionCover.style.visibility = '';
    sessionCover.onerror = () => {
      sessionCover.style.visibility = 'hidden';
    };
    sessionCover.src = game.img || game.icon || '';
    launchPanel.hidden = false;
    streamWrap.hidden = true;
    endedPanel.hidden = true;
    launchActions.hidden = true;
    launchSpinner.hidden = false;
    launchTitle.textContent = 'Preparing your game...';
    launchText.textContent = 'Getting everything ready.';
    launchSub.textContent = '';
    timerEl.textContent = '20:00';
    timerEl.classList.remove('warn');
    qualitySel.value = String(preferredQuality);
    qualitySel.disabled = true;
    if (toastEl) toastEl.hidden = true;
  }

  function showLaunchError(title, text) {
    if (!current) return;
    notifyParent('error', { title, text });
    launchPanel.hidden = false;
    streamWrap.hidden = true;
    endedPanel.hidden = true;
    launchSpinner.hidden = true;
    launchActions.hidden = false;
    launchTitle.textContent = title || 'Could not start';
    launchText.textContent = text || 'Try again.';
    launchSub.textContent = '';
  }

  function closeOverlay() {
    const sess = current;
    if (sess) {
      sess.ended = true;
      try {
        if (sess.abort) sess.abort.abort();
      } catch {}
      const uuid = sess.uuid;
      sess.uuid = null;
      if (uuid) quitRemote(uuid);
    }
    current = null;
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    resetPeer();
    qualitySel.disabled = true;
    overlay.hidden = true;
    document.body.style.overflow = '';
  }

  function showEnded(title, text) {
    const sess = current;
    if (!sess || sess.ended) return;
    notifyParent('ended', { title, text });
    closeOverlay();
    notifyParent('closed');
  }

  function timerTick(sess) {
    if (current !== sess || sess.ended) return;
    const left = Math.max(0, Math.ceil((sess.endsAt - Date.now()) / 1000));
    timerEl.textContent = fmt(left);
    timerEl.classList.toggle('warn', left > 0 && left <= 60);
    if (left <= 0) {
      showEnded('20 minute limit reached.', 'Your session is over. Pick a game to play again.');
    }
  }

  function startTimers(sess) {
    if (tickTimer) clearInterval(tickTimer);
    if (pingTimer) clearInterval(pingTimer);
    timerTick(sess);
    tickTimer = setInterval(() => timerTick(sess), 250);
    pingTimer = setInterval(async () => {
      if (current !== sess || sess.ended || !sess.active) return;
      try {
        const res = await fetch(API + '/pingSession', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uuid: sess.uuid }),
        });
        if (res.status === 404 || res.status === 410) {
          if (current === sess && !sess.ended) {
            showEnded('Session ended.', 'The game session closed on the server. Pick a game to play again.');
          }
          return;
        }
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data && Number.isFinite(data.session_time_limit_seconds) && Number.isFinite(data.session_time_used_seconds)) {
          const left = Math.max(0, data.session_time_limit_seconds - data.session_time_used_seconds);
          const localLeft = Math.max(0, (sess.endsAt - Date.now()) / 1000);
          if (Math.abs(left - localLeft) > 3) sess.endsAt = Date.now() + left * 1000;
        }
      } catch {}
    }, 15000);
  }

  async function beginStream(sess) {
    if (current !== sess || sess.ended) return;
    let res;
    let data;
    try {
      res = await fetch(API + '/startGame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid: sess.uuid }),
        signal: sess.abort.signal,
      });
      data = await res.json().catch(() => null);
    } catch (error) {
      console.error('[kyro]', error);
      if (current !== sess || sess.ended) return;
      return showLaunchError('Could not open the stream.', 'Try again in a moment.');
    }
    if (current !== sess || sess.ended) return;
    if (!res.ok || !data) {
      console.error('[kyro]', data && data.error, res.status);
      return showLaunchError('Could not open the stream.', 'Try again in a moment.');
    }

    sess.active = true;
    sess.maxSeconds = Number(data.max_seconds) || 1200;
    sess.endsAt = Date.now() + sess.maxSeconds * 1000;

    sess.quality = STANDARD_QUALITY;
    qualitySel.value = String(STANDARD_QUALITY);
    qualitySel.disabled = true;

    launchPanel.hidden = true;
    endedPanel.hidden = true;
    streamWrap.hidden = false;
    connecting.hidden = false;
    connectingText.textContent = 'Connecting to the game...';
    resetPeer();
    startTimers(sess);
    setupStream(sess, data.ice_servers || [], data.signaling_ws);
  }

  async function startLaunch(game) {
    if (current) closeOverlay();
    const sess = {
      game,
      uuid: null,
      abort: new AbortController(),
      active: false,
      ended: false,
      maxSeconds: 1200,
      endsAt: 0,
      quality: preferredQuality,
    };
    current = sess;
    openOverlay(game);

    let res;
    try {
      res = await fetch(API + '/createSession', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_id: game.id,
          game_key: game.key || undefined,
          title: game.name,
          quality: sess.quality,
        }),
        signal: sess.abort.signal,
      });
    } catch (error) {
      console.error('[kyro]', error);
      if (current !== sess || sess.ended) return;
      return showLaunchError('Could not reach the launcher service.', 'Try again in a moment.');
    }
    if (current !== sess || sess.ended) return;

    if (!res.ok || !res.body) {
      let msg = 'HTTP ' + res.status;
      try {
        const json = await res.json();
        if (json && json.error) msg = json.error;
      } catch {}
      console.error('[kyro]', msg);
      if (current !== sess) return;
      return showLaunchError('Could not start the session.', 'Try again in a moment.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finished = false;
    let errored = false;

    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (current !== sess || sess.ended) {
          try {
            reader.cancel();
          } catch {}
          return;
        }
        buf += decoder.decode(chunk.value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;

          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.uuid) sess.uuid = msg.uuid;
          if (msg.status === 'queue' && msg.queue_pos != null) {
            if (!sess.queue) sess.queue = createQueueTracker();
            sess.queue.update(msg.queue_pos);
          }
          if (msg.status) notifyParent('status', { status: msg.status, queue_pos: msg.queue_pos, error: msg.error });

          if (msg.status === 'creating_account') {
            launchTitle.textContent = 'Preparing your game...';
            launchText.textContent = 'Getting everything ready.';
            launchSub.textContent = 'This can take a moment.';
          } else if (msg.status === 'account_ready') {
            launchTitle.textContent = 'Almost ready...';
            launchText.textContent = 'Preparing ' + game.name + '...';
            launchSub.textContent = '';
          } else if (msg.status === 'requesting_game') {
            launchTitle.textContent = 'Preparing ' + game.name + '...';
            launchText.textContent = 'Getting your game ready.';
          } else if (msg.status === 'queue') {
            launchTitle.textContent = 'Waiting for ' + game.name + '...';
            if (sess.queue && sess.queue.position) {
              const text = queueText(sess.queue);
              launchText.textContent = text.line;
              launchSub.textContent = text.eta + ' The 20 minute timer starts when the stream opens.';
            } else {
              launchText.textContent = 'You are in the queue.';
              launchSub.textContent = 'Working out the wait time...';
            }
          } else if (msg.status === 'finished_queue') {
            finished = true;
            launchTitle.textContent = 'Almost ready...';
            launchText.textContent = 'Your turn. Opening your game...';
            launchSub.textContent = 'Please wait a moment.';
            await beginStream(sess);
          } else if (msg.status === 'error') {
            errored = true;
            console.error('[kyro]', msg.error);
            if (current === sess) showLaunchError('Could not start the game.', 'Try again in a moment.');
          }
        }
      }
    } catch (error) {
      if (current !== sess || sess.ended) return;
      if (error && error.name === 'AbortError') return;
      console.error('[kyro]', error);
      return showLaunchError('Launch stopped.', 'Try again in a moment.');
    }

    if (current !== sess || sess.ended) return;
    if (!finished && !errored) {
      showLaunchError('Launch stopped.', 'The launcher closed before the game was ready. Try again.');
    }
  }

  function sigSend(obj) {
    if (sigWs && sigWs.readyState === WebSocket.OPEN) sigWs.send(JSON.stringify(obj));
  }

  function onLive(sess) {
    if (current !== sess || sess.ended) return;
    if (streamEl.classList.contains('visible')) return;
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    connecting.hidden = true;
    streamEl.classList.add('visible');
    streamEl.play().catch(() => {});
    notifyParent('live');
    audioBtn.hidden = false;
    focusHint.hidden = false;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      focusHint.hidden = true;
      hintTimer = null;
    }, 4000);
  }

  function setupStream(sess, iceServers, signalingWs) {
    const ws = new WebSocket(signalingWs);
    sigWs = ws;
    intentionalClose = false;
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      if (current !== sess || sess.ended || streamEl.classList.contains('visible')) return;
      sess.ended = true;
      const uuid = sess.uuid;
      sess.uuid = null;
      if (uuid) quitRemote(uuid);
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      resetPeer();
      streamWrap.hidden = true;
      showLaunchError(
        'The stream did not connect in time.',
        'The game is not responding right now. Try again or pick another game.'
      );
    }, 165000);

    ws.onmessage = async (event) => {
      if (current !== sess || sess.ended) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'session_error') {
        console.error('[kyro]', msg.message);
        notifyParent('error', {
          title: 'Could not connect to the game.',
          text: 'The game did not start. Try again or pick another game.',
        });
        sess.ended = true;
        sess.uuid = null;
        if (tickTimer) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        resetPeer();
        streamWrap.hidden = true;
        showLaunchError(
          'Could not connect to the game.',
          'The game did not start. Try again or pick another game.'
        );
        return;
      }

      if (msg.type === 'session_end') {
        console.error('[kyro]', msg.message);
        showEnded('Session ended', 'The game session ended. Pick a game to play again.');
        return;
      }

      if (msg.type === 'game_ready') {
        if (pc) return;
        pc = new RTCPeerConnection({ iceServers });
        pendingCandidates = [];
        remoteDescriptionSet = false;
        pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.addTransceiver('video', { direction: 'recvonly' });
        const dc = pc.createDataChannel('JYSDK', { id: 1, ordered: false, maxRetransmits: 0 });
        dc.onopen = () => {
          _dc = dc;
          setupCursorHandling(dc);
        };
        pc.ondatachannel = (ev) => {
          if (ev.channel && ev.channel.label === 'JYSDK') _dc = ev.channel;
        };
        pc.ontrack = (ev) => {
          if (!streamEl.srcObject) streamEl.srcObject = new MediaStream();
          streamEl.srcObject.addTrack(ev.track);
          streamEl.play().catch(() => {});
        };
        pc.onicecandidate = (ev) => {
          if (ev.candidate) sigSend({ type: 'rtc_candidate', candidate: ev.candidate.toJSON() });
        };
        pc.oniceconnectionstatechange = () => {
          if (!pc || current !== sess || sess.ended) return;
          const state = pc.iceConnectionState;
          if (state === 'connected' || state === 'completed') {
            if (disconnectTimer) {
              clearTimeout(disconnectTimer);
              disconnectTimer = null;
            }
            onLive(sess);
          } else if (state === 'failed') {
            showEnded('Connection failed.', 'The game stream could not connect. Pick a game to try again.');
          } else if (state === 'disconnected') {
            if (disconnectTimer) clearTimeout(disconnectTimer);
            disconnectTimer = setTimeout(() => {
              if (pc && pc.iceConnectionState === 'disconnected' && current === sess && !sess.ended) {
                showEnded('Connection lost.', 'The game stream disconnected. Pick a game to play again.');
              }
            }, 4000);
          }
        };
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sigSend({ type: 'rtc_offer', sdp: offer.sdp });
        } catch {
          showEnded('Connection failed.', 'Could not create the game stream connection.');
        }
      } else if (msg.type === 'rtc_answer') {
        if (!pc) return;
        const currentPc = pc;
        currentPc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).then(() => {
          if (pc !== currentPc) return;
          remoteDescriptionSet = true;
          const queued = pendingCandidates.splice(0);
          for (const candidate of queued) {
            currentPc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
        }).catch(() => {});
      } else if (msg.type === 'rtc_candidate') {
        if (!pc || !msg.candidate) return;
        const cand = typeof msg.candidate === 'string' ? { candidate: msg.candidate } : msg.candidate;
        if (!remoteDescriptionSet) pendingCandidates.push(cand);
        else pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
    };

    ws.onclose = () => {
      if (current === sess && !sess.ended && !intentionalClose) {
        showEnded('Connection closed.', 'The game stream closed. Pick a game to play again.');
      }
    };

    ws.onerror = () => {
      if (current === sess && !sess.ended && !intentionalClose) {
        showEnded('Connection error.', 'The game stream could not connect. Pick a game to try again.');
      }
    };
  }

  function setupCursorHandling(dc) {
    const MIMEMAP = {
      0: 'image/x-icon',
      1: 'image/jpeg',
      2: 'image/png',
      3: 'image/gif',
    };
    let currentCursorUrl = null;

    dc.onmessage = (event) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      const view = new DataView(event.data);
      if (view.byteLength > 4 && view.getUint8(0) === 163 && view.getUint8(1) === 6) {
        if (view.byteLength <= 32) {
          streamEl.style.cursor = 'none';
          if (currentCursorUrl) {
            URL.revokeObjectURL(currentCursorUrl);
            currentCursorUrl = null;
          }
        } else {
          const mimeType = MIMEMAP[view.getUint8(2)] || 'image/png';
          const hotX = view.getUint8(3);
          const hotY = view.getUint8(4);
          const blob = new Blob([event.data.slice(5)], { type: mimeType });
          if (currentCursorUrl) URL.revokeObjectURL(currentCursorUrl);
          currentCursorUrl = URL.createObjectURL(blob);
          streamEl.style.cursor = 'url(' + currentCursorUrl + ') ' + hotX + ' ' + hotY + ', default';
          if (document.pointerLockElement === streamEl) document.exitPointerLock();
        }
      }
    };
  }

  function getVideoRect() {
    const rect = streamEl.getBoundingClientRect();
    const vw = streamEl.videoWidth || rect.width;
    const vh = streamEl.videoHeight || rect.height;
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const rw = vw * scale;
    const rh = vh * scale;
    return {
      left: rect.left + (rect.width - rw) / 2,
      top: rect.top + (rect.height - rh) / 2,
      width: rw,
      height: rh,
    };
  }

  function isUiTarget(event) {
    const target = event && event.target;
    return !!(target && target.closest && target.closest('.session-bar, .panel, .audio-btn'));
  }

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === streamEl;
    if (pointerLocked) {
      const rect = getVideoRect();
      vMouseX = curX - rect.left;
      vMouseY = curY - rect.top;
    } else {
      try {
        if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
      } catch {}
    }
  });

  streamEl.addEventListener('playing', () => {
    if (current && !current.ended) onLive(current);
  });

  streamEl.addEventListener('click', () => {
    if (!_dc) return;
    streamFocused = true;
    focusHint.hidden = true;
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    try {
      if (navigator.keyboard && navigator.keyboard.lock) {
        const promise = navigator.keyboard.lock();
        if (promise && promise.catch) promise.catch(() => {});
      }
    } catch {}
  });

  document.addEventListener('click', (event) => {
    if (streamFocused && !streamEl.contains(event.target)) {
      streamFocused = false;
      try {
        if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
      } catch {}
    }
  });

  document.addEventListener('mousemove', (event) => {
    if (streamFocused && _dc && !isUiTarget(event)) {
      const moveX = event.movementX || 0;
      const moveY = event.movementY || 0;
      if (pointerLocked) {
        const rect = getVideoRect();
        vMouseX = Math.max(0, Math.min(rect.width, vMouseX + moveX));
        vMouseY = Math.max(0, Math.min(rect.height, vMouseY + moveY));
        curX = rect.left + vMouseX;
        curY = rect.top + vMouseY;
      } else {
        curX = event.clientX;
        curY = event.clientY;
      }
      sendMouse(moveX, moveY, 0);
    } else {
      curX = event.clientX;
      curY = event.clientY;
    }
  });

  document.addEventListener('mousedown', (event) => {
    if (!streamFocused || !_dc || isUiTarget(event)) return;
    if (streamEl.style.cursor === 'none' && !pointerLocked) {
      try {
        streamEl.requestPointerLock();
      } catch {}
    }
    mouseButtons = event.buttons;
    sendMouse(0, 0, 0);
  });

  document.addEventListener('mouseup', (event) => {
    if (!streamFocused || !_dc || isUiTarget(event)) return;
    mouseButtons = event.buttons;
    sendMouse(0, 0, 0);
  });

  document.addEventListener('contextmenu', (event) => {
    if (streamFocused && !isUiTarget(event)) event.preventDefault();
  });

  streamEl.addEventListener(
    'wheel',
    (event) => {
      if (!streamFocused) return;
      event.preventDefault();
      sendMouse(0, 0, event.deltaY > 0 ? -1 : 1);
    },
    { passive: false }
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (!streamFocused || !_dc) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.keyCode === 27 && !escHoldTimer) {
        escHoldTimer = setTimeout(() => {
          if (document.pointerLockElement) document.exitPointerLock();
          streamFocused = false;
          escHoldTimer = null;
        }, 1200);
      }
      sendKey(event.keyCode, true);
    },
    { capture: true }
  );

  document.addEventListener(
    'keyup',
    (event) => {
      if (!streamFocused || !_dc) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.keyCode === 27) {
        clearTimeout(escHoldTimer);
        escHoldTimer = null;
      }
      sendKey(event.keyCode, false);
    },
    { capture: true }
  );

  function sendKey(keyCode, isDown) {
    if (isDown) activeKeys.add(keyCode);
    else activeKeys.delete(keyCode);
    const buf = new ArrayBuffer(24);
    const view = new DataView(buf);
    view.setUint8(0, 1);
    view.setUint8(2, 1);
    view.setUint8(3, 1);
    view.setUint16(4, keyCode);
    view.setUint8(6, isDown ? 1 : 0);
    let offset = 7;
    for (const key of activeKeys) {
      if (key !== keyCode && key > 0 && key < 255 && offset < 21) {
        view.setUint16(offset, key);
        offset += 2;
        view.setUint8(offset, 1);
        offset += 1;
      }
    }
    view.setUint8(offset, 255);
    offset += 1;
    view.setUint8(1, offset - 1);
    dcSend(buf.slice(0, offset));
  }

  function sendMouse(moveX, moveY, scroll) {
    moveX = Math.max(-127, Math.min(127, moveX || 0));
    moveY = Math.max(-127, Math.min(127, moveY || 0));
    const rect = getVideoRect();
    const absX = Math.floor(((curX - rect.left) / rect.width) * 10000);
    const absY = Math.floor(((curY - rect.top) / rect.height) * 10000);
    const buf = new ArrayBuffer(12);
    const view = new DataView(buf);
    view.setUint8(0, 1);
    view.setUint8(1, 11);
    view.setUint8(2, 2);
    view.setUint8(3, 8);
    view.setUint16(4, Math.max(0, Math.min(10000, absX)));
    view.setUint16(6, Math.max(0, Math.min(10000, absY)));
    view.setInt8(8, moveX);
    view.setInt8(9, moveY);
    view.setUint8(10, mouseButtons);
    view.setInt8(11, scroll || 0);
    dcSend(buf);
  }

  const GAMEPAD_BTN_MASK = [4096, 8192, 16384, 32768, 256, 512, 0, 0, 32, 16, 64, 128, 1, 2, 4, 8, 0];

  function sendGamepad() {
    const gamepads = (navigator.getGamepads && navigator.getGamepads()) || [];
    for (let i = 0; i < gamepads.length; i += 1) {
      const gamepad = gamepads[i];
      if (!gamepad) continue;
      let mask = 0;
      let leftTrigger = 0;
      let rightTrigger = 0;
      for (let b = 0; b < Math.min(gamepad.buttons.length, 17); b += 1) {
        const button = gamepad.buttons[b];
        const pressed = typeof button === 'object' ? button.pressed : button > 0;
        const value = typeof button === 'object' ? button.value : button;
        if (pressed) {
          if (b === 6) leftTrigger = Math.round(value * 255);
          else if (b === 7) rightTrigger = Math.round(value * 255);
          else mask |= GAMEPAD_BTN_MASK[b];
        }
      }
      const axes = gamepad.axes;
      const lx = axes[0] ? Math.round(32767 * axes[0]) : 0;
      const ly = axes[1] ? Math.round(-32767 * axes[1]) : 0;
      const rx = axes[2] ? Math.round(32767 * axes[2]) : 0;
      const ry = axes[3] ? Math.round(-32767 * axes[3]) : 0;
      const buf = new ArrayBuffer(17);
      const view = new DataView(buf);
      view.setUint8(0, 1);
      view.setUint8(1, 16);
      view.setUint8(2, 3);
      view.setUint8(3, 2);
      view.setUint8(4, i);
      view.setUint16(5, mask);
      view.setUint8(7, leftTrigger);
      view.setUint8(8, rightTrigger);
      view.setInt16(9, lx);
      view.setInt16(11, ly);
      view.setInt16(13, rx);
      view.setInt16(15, ry);
      dcSend(buf);
    }
  }

  function dcSend(buf) {
    if (_dc && _dc.readyState === 'open') {
      try {
        _dc.send(buf);
      } catch {}
    }
  }

  function inputLoop() {
    if (_dc && _dc.readyState === 'open') sendGamepad();
    requestAnimationFrame(inputLoop);
  }

  requestAnimationFrame(inputLoop);

  audioBtn.addEventListener('click', () => {
    streamEl.muted = false;
    streamEl.play().catch(() => {});
    audioBtn.hidden = true;
  });

  function userClose() {
    closeOverlay();
    notifyParent('closed');
  }

  exitBtn.addEventListener('click', userClose);
  backBtn.addEventListener('click', userClose);
  endedBackBtn.addEventListener('click', userClose);
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.source === 'polestar' && data.type === 'quit') closeOverlay();
  });
  retryBtn.addEventListener('click', () => {
    const game = current && current.game;
    closeOverlay();
    if (game) startLaunch(game);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !current || !current.active || current.ended) return;
    const left = Math.max(0, Math.ceil((current.endsAt - Date.now()) / 1000));
    timerEl.textContent = fmt(left);
  });

  window.addEventListener('pagehide', () => {
    if (!current || !current.uuid) return;
    try {
      fetch(API + '/quitSession', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid: current.uuid }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  });

  async function autoLaunchFromUrl() {
    let wanted = '';
    try {
      wanted = new URLSearchParams(window.location.search).get('game') || '';
    } catch {}
    if (!wanted) return;
    for (let i = 0; i < 150 && !games.length; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const lower = wanted.toLowerCase();
    const game = games.find((g) => String(g.id) === wanted) ||
      games.find((g) => (g.name || '').toLowerCase() === lower);
    if (game) {
      notifyParent('launching', { game: game.id, name: game.name });
      startLaunch(game);
      return;
    }
    notifyParent('error', {
      title: 'Could not start the game.',
      text: catalogError
        ? 'The Kyro game list could not be loaded. Close this window and try again.'
        : 'This game is not in the Kyro game list. Close this window and try another game.',
    });
  }

  loadGames();
  autoLaunchFromUrl();
})();
