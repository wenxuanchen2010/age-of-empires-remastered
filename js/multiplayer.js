/**
 * Resilient Dual-Transport Multiplayer Engine (v2.6.0) for Age of Empires 2.5D Remastered.
 * - Native WebSocket (/ws) on server.py (LAN, Tunnel, Render) + automatic WebRTC P2P (PeerJS) on static hosts (GitHub Pages).
 * - Application-Layer Auto-Chunking (<= 12 KB per frame) so large snapshots NEVER exceed WebRTC sctp.maxMessageSize (16–64 KB).
 * - Inline Blob Web Worker heartbeat (immune to browser background-tab setInterval throttling).
 * - Monotonic connEpoch anti-race guard + visibility grace + seamless automatic & manual mid-match rejoin.
 * - Persistent 400-event Flight Recorder (localStorage) capturing RTCPeerConnection.getStats(), ICE/DC states, RTT, snapBytes & candidateType.
 * - Active Host Discovery (GET /api/lobbies + BroadcastChannel + Serverless P2P Directory Hub) + Client "I'm Ready" Start Gate.
 */
window.AOE_NET = (function () {
  const MAX_PLAYERS = 10;
  const PEER_PREFIX = 'aoe25d-room-';
  const RELAY_PREFIX = 'aoe25d/remastered/v2';
  const RELAY_ROOM_TTL_MS = 95000;
  const MAX_RELAY_CHUNK_CHARS = 28000;
  const DIR_HUB_IDS = [
    'aoe25d-beta-hub-0',
    'aoe25d-beta-hub-1',
    'aoe25d-beta-hub-2',
    'aoe25d-beta-hub-3',
  ];
  const DIR_ROOM_TTL_MS = 65000;
  const DIR_ANNOUNCE_MS = 15000;
  const LOCAL_ROOMS_KEY = 'aoe25d_local_rooms_v1';
  const SESSION_KEY = 'aoe_mp_session_v1';
  const FLIGHT_LOG_KEY = 'aoe_net_flight_log_v1';
  const MAX_FLIGHT_EVENTS = 400;
  const MAX_DC_BUFFERED_BYTES = 65536; // 64 KB backpressure gate per guest
  const MAX_CHUNK_CHARS = 12000; // <= 12 KB per WebRTC frame (safely below 16 KB SCTP floor)
  const HEARTBEAT_MS = 2500;
  const FREEZE_TIMEOUT_MS = 10000;

  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const SOCIETY_IDS = [
    'rome', 'china', 'egypt', 'france', 'england',
    'mongolia', 'greece', 'persia', 'india', 'mali',
  ];
  const SOCIETY_NAMES = {
    rome: 'Rome',
    china: 'China',
    egypt: 'Egypt',
    france: 'France',
    england: 'England',
    mongolia: 'Mongolia',
    greece: 'Greece',
    persia: 'Persia',
    india: 'India',
    mali: 'Mali',
    random: 'Random',
  };
  const COLOR_IDS = [
    'blue', 'red', 'green', 'gold', 'teal',
    'purple', 'orange', 'silver', 'rose', 'azure',
  ];
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ];
  const PEER_RTC_CONFIG = {
    iceServers: ICE_SERVERS,
    iceCandidatePoolSize: 2,
  };

  let transport = null; // 'ws' | 'relay' | 'p2p'
  let ws = null;
  let connectPromise = null;
  let workerTicker = null;
  let statsTimer = null;
  let signalingGuardTimer = null;
  let lastHostRxAt = 0;
  let lastVisibleAt = Date.now();
  let connEpoch = 0; // Monotonic generation counter to prevent stale close/error races
  let chunkSeq = 1;
  let matchTimeProvider = () => '00:00';

  // Cloud WSS Relay (MQTT 3.1.1 over WSS) state — 100% cross-device, NAT/firewall-proof!
  let relayClient = null;
  let relayBrokerUrl = null;
  let relayClientId = '';
  let relayGuestConns = new Map(); // cid -> virtual conn adapter
  let relayKeepAliveWorker = null;
  let relayReconnectTimer = null;
  const discoveredBrokerByCode = new Map(); // code -> wss broker url

  // P2P (PeerJS) state
  let peer = null;
  let p2pHostRoom = null;
  let p2pHostConn = null;
  let guestChunkAsm = new Map(); // chunkId -> { parts, received, total, ts }

  // Serverless P2P Multi-Slot Directory Hub Mesh state
  let dirHubPeer = null;
  let dirHubId = null;
  let dirHubClaiming = false;
  let dirStatus = 'idle'; // 'idle' | 'registering' | 'ready'
  let dirRegistry = new Map(); // code -> { summary, updatedAt }
  let dirAnnounceWorker = null;
  let dirRefreshTimer = null;
  let peerUnavailableWaiters = new Map(); // peerId -> Set<fn>
  let broadcastChan = null;

  let roomCode = null;
  let mySlot = 1;
  let myPlayerName = '';
  let isHost = false;
  let lobby = null;
  let inGame = false;
  let intentionalLeave = false;

  // Auto-reconnect state (Guest only)
  let reconnecting = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  const RECONNECT_DELAYS_MS = [1200, 2200, 3200, 4500, 6000, 8000];

  let pendingJoinResolve = null;
  let pendingJoinReject = null;

  // Live Telemetry & Persistent Flight Recorder
  const metrics = {
    rttMs: null,
    iceState: 'idle',
    connState: 'idle',
    sigState: 'idle',
    candidateType: 'unknown', // host (LAN) | srflx (Direct Internet) | relay (TURN) | ws
    maxMessageSize: null,
    bufferedAmount: 0,
    lastSnapBytes: 0,
    maxSnapBytes: 0,
    maxChunkBytes: 0,
    chunksSent: 0,
    chunksRecv: 0,
    droppedStateFrames: 0,
    reconnectCount: 0,
    bytesSentPerSec: 0,
    bytesRecvPerSec: 0,
    _prevBytesSent: 0,
    _prevBytesRecv: 0,
    _prevStatsTs: 0,
  };

  let flightLog = [];
  let logSaveTimer = null;
  try {
    const savedLog = JSON.parse(localStorage.getItem(FLIGHT_LOG_KEY) || '[]');
    if (Array.isArray(savedLog)) flightLog = savedLog.slice(-MAX_FLIGHT_EVENTS);
  } catch (_) {}

  const handlers = {
    lobbyState: new Set(),
    gameStart: new Set(),
    command: new Set(),
    state: new Set(),
    hostDisconnected: new Set(),
    playerLeft: new Set(),
    playerRejoined: new Set(),
    reconnecting: new Set(),
    reconnected: new Set(),
    diagnostics: new Set(),
    directoryStatus: new Set(),
    error: new Set(),
    lobbyLeft: new Set(),
  };

  function setDirectoryStatus(next) {
    const val = next || 'idle';
    if (dirStatus === val) return;
    dirStatus = val;
    handlers.directoryStatus.forEach((fn) => {
      try {
        fn(dirStatus, { hubId: dirHubId, transport });
      } catch (_) {}
    });
  }

  function extractUnavailablePeerId(err) {
    if (!err || err.type !== 'peer-unavailable') return null;
    const msg = String(err.message || '');
    const m = msg.match(/peer\s+([a-zA-Z0-9_-]+)/i);
    return m ? m[1] : null;
  }

  function addPeerUnavailableWaiter(targetId, fn) {
    let set = peerUnavailableWaiters.get(targetId);
    if (!set) {
      set = new Set();
      peerUnavailableWaiters.set(targetId, set);
    }
    set.add(fn);
    return () => {
      const s = peerUnavailableWaiters.get(targetId);
      if (!s) return;
      s.delete(fn);
      if (s.size === 0) peerUnavailableWaiters.delete(targetId);
    };
  }

  function notifyPeerUnavailable(targetId) {
    if (!targetId) return;
    const set = peerUnavailableWaiters.get(targetId);
    if (!set) return;
    const list = Array.from(set);
    peerUnavailableWaiters.delete(targetId);
    list.forEach((fn) => {
      try {
        fn();
      } catch (_) {}
    });
  }

  function getMatchTimeStr() {
    try {
      return String(matchTimeProvider() || '00:00');
    } catch (_) {
      return '00:00';
    }
  }

  function schedulePersistLog() {
    if (logSaveTimer) return;
    logSaveTimer = setTimeout(() => {
      logSaveTimer = null;
      try {
        localStorage.setItem(FLIGHT_LOG_KEY, JSON.stringify(flightLog.slice(-MAX_FLIGHT_EVENTS)));
      } catch (_) {}
    }, 600);
  }

  function recordEvent(cat, msg, data) {
    const entry = {
      ts: new Date().toISOString(),
      mt: getMatchTimeStr(),
      role: isHost ? 'host' : roomCode ? 'guest' : 'idle',
      code: roomCode || null,
      tr: transport || 'none',
      cat,
      msg,
    };
    if (data && typeof data === 'object') entry.d = data;
    flightLog.push(entry);
    if (flightLog.length > MAX_FLIGHT_EVENTS) {
      flightLog.splice(0, flightLog.length - MAX_FLIGHT_EVENTS);
    }
    schedulePersistLog();
    emitDiagnostics();
  }

  function emitDiagnostics() {
    const snap = getDiagnostics();
    handlers.diagnostics.forEach((fn) => {
      try {
        fn(snap);
      } catch (_) {}
    });
  }

  // Inline Blob Web Worker timer (not throttled when browser tab is backgrounded!)
  function createWorkerInterval(ms, fn) {
    let worker = null;
    let fallbackId = null;
    try {
      const blob = new Blob([`setInterval(() => postMessage(1), ${ms});`], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = () => {
        try {
          fn();
        } catch (_) {}
      };
      worker.onerror = () => {
        try {
          worker.terminate();
        } catch (_) {}
        worker = null;
        if (!fallbackId) fallbackId = setInterval(fn, ms);
      };
    } catch (_) {
      fallbackId = setInterval(fn, ms);
    }
    return {
      stop() {
        if (worker) {
          try {
            worker.terminate();
          } catch (_) {}
          worker = null;
        }
        if (fallbackId) {
          clearInterval(fallbackId);
          fallbackId = null;
        }
      },
    };
  }

  function getQueryParam(key) {
    try {
      return new URLSearchParams(window.location.search).get(key);
    } catch (_) {
      return null;
    }
  }

  function isStaticHost() {
    const forced = (getQueryParam('transport') || '').toLowerCase();
    if (forced === 'p2p' || forced === 'relay') return true;
    if (forced === 'ws') return false;
    if (getQueryParam('server')) return false;
    const host = (window.location.hostname || '').toLowerCase();
    return (
      host.endsWith('.github.io') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.netlify.app') ||
      host.endsWith('.vercel.app') ||
      window.location.protocol === 'file:'
    );
  }

  function getWsUrl() {
    const custom = getQueryParam('server');
    if (custom) {
      if (custom.startsWith('ws://') || custom.startsWith('wss://')) return custom;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${custom.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/ws`;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  function saveSession() {
    if (!roomCode) return;
    try {
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ code: roomCode, slot: mySlot, name: myPlayerName, isHost, ts: Date.now() })
      );
    } catch (_) {}
  }

  function getSavedSession() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (raw && raw.code && Date.now() - (raw.ts || 0) < 3600000) return raw;
    } catch (_) {}
    return null;
  }

  function clearSavedSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  function cancelReconnectLoop() {
    reconnecting = false;
    reconnectAttempt = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearRoomState() {
    roomCode = null;
    mySlot = 1;
    isHost = false;
    lobby = null;
    inGame = false;
    guestChunkAsm.clear();
    cancelReconnectLoop();
  }

  function generateRoomCode() {
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return out;
  }

  // =========================================================================
  // Application-Layer Auto-Chunking (<= 12 KB per WebRTC frame)
  // =========================================================================

  function ingestMaybeChunk(rawMsg, asmMap, onComplete) {
    if (!rawMsg || typeof rawMsg !== 'object') return;
    if (rawMsg.type !== '__chunk') {
      onComplete(rawMsg);
      return;
    }
    metrics.chunksRecv += 1;
    const cid = rawMsg.id;
    const idx = rawMsg.idx;
    const total = rawMsg.total;
    if (!cid || !total || idx < 0 || idx >= total) return;

    const now = Date.now();
    // Prune stale incomplete assemblies older than 4s
    if (asmMap.size > 12) {
      for (const [k, v] of asmMap.entries()) {
        if (now - v.ts > 4000) asmMap.delete(k);
      }
    }

    let entry = asmMap.get(cid);
    if (!entry) {
      entry = { parts: new Array(total), received: 0, total, ts: now };
      asmMap.set(cid, entry);
    }
    if (entry.parts[idx] === undefined) {
      entry.parts[idx] = rawMsg.data;
      entry.received += 1;
    }
    if (entry.received === entry.total) {
      asmMap.delete(cid);
      try {
        const joined = entry.parts.join('');
        metrics.lastSnapBytes = Math.max(metrics.lastSnapBytes, joined.length);
        const parsed = JSON.parse(joined);
        onComplete(parsed);
      } catch (err) {
        recordEvent('err', 'chunk_parse_failed', { cid, err: String(err && err.message || err) });
      }
    }
  }

  function relayPublishJson(topic, obj, droppable, wrapCid) {
    if (!relayClient || !relayClient.isOpen()) return false;
    try {
      const bufAmt = relayClient.getBufferedAmount();
      metrics.bufferedAmount = bufAmt;
      if (droppable && bufAmt > MAX_DC_BUFFERED_BYTES) {
        metrics.droppedStateFrames += 1;
        return false;
      }
      const raw = JSON.stringify(obj);
      const byteLen = raw.length;
      if (obj.type === 'state') {
        metrics.lastSnapBytes = byteLen;
        if (byteLen > metrics.maxSnapBytes) metrics.maxSnapBytes = byteLen;
      }
      const emitObj = (payloadObj) => {
        const text = wrapCid ? JSON.stringify({ cid: wrapCid, msg: payloadObj }) : JSON.stringify(payloadObj);
        return relayClient.publish(topic, text, false);
      };
      if (byteLen <= MAX_RELAY_CHUNK_CHARS) {
        if (byteLen > metrics.maxChunkBytes) metrics.maxChunkBytes = byteLen;
        return emitObj(obj);
      }
      const total = Math.ceil(byteLen / MAX_RELAY_CHUNK_CHARS);
      const cid = chunkSeq++;
      for (let i = 0; i < total; i++) {
        const slice = raw.slice(i * MAX_RELAY_CHUNK_CHARS, (i + 1) * MAX_RELAY_CHUNK_CHARS);
        const chunkObj = { type: '__chunk', id: cid, idx: i, total, data: slice };
        metrics.chunksSent += 1;
        if (!emitObj(chunkObj)) return false;
      }
      return true;
    } catch (err) {
      recordEvent('err', 'relay_send_error', { type: obj && obj.type, err: String((err && err.message) || err) });
      return false;
    }
  }

  /**
   * Sends JSON over PeerJS DataChannel OR Cloud WSS Relay virtual connection with:
   * 1. 64 KB bufferedAmount backpressure gate for replaceable `state` snapshots.
   * 2. Automatic chunking so NO frame ever exceeds transport limits!
   */
  function p2pSendToConn(conn, obj, droppable) {
    if (!conn || !conn.open) return false;
    if (conn.isRelay) {
      const targetTopic = conn.toHostTopic || `${RELAY_PREFIX}/r/${roomCode}/g/${conn.cid}`;
      return relayPublishJson(targetTopic, obj, droppable, conn.wrapCid || null);
    }
    try {
      const dc = conn.dataChannel || conn._dc;
      if (dc && typeof dc.bufferedAmount === 'number') {
        metrics.bufferedAmount = dc.bufferedAmount;
        if (droppable && dc.bufferedAmount > MAX_DC_BUFFERED_BYTES) {
          metrics.droppedStateFrames += 1;
          return false;
        }
      }
      const raw = JSON.stringify(obj);
      const byteLen = raw.length;
      if (obj.type === 'state') {
        metrics.lastSnapBytes = byteLen;
        if (byteLen > metrics.maxSnapBytes) metrics.maxSnapBytes = byteLen;
      }

      if (byteLen <= MAX_CHUNK_CHARS) {
        if (byteLen > metrics.maxChunkBytes) metrics.maxChunkBytes = byteLen;
        conn.send(obj);
        return true;
      }

      // Split into <= 12 KB chunks
      const total = Math.ceil(byteLen / MAX_CHUNK_CHARS);
      const cid = chunkSeq++;
      for (let i = 0; i < total; i++) {
        const slice = raw.slice(i * MAX_CHUNK_CHARS, (i + 1) * MAX_CHUNK_CHARS);
        const chunkObj = { type: '__chunk', id: cid, idx: i, total, data: slice };
        const chunkEst = slice.length + 64;
        if (chunkEst > metrics.maxChunkBytes) metrics.maxChunkBytes = chunkEst;
        metrics.chunksSent += 1;
        conn.send(chunkObj);
      }
      return true;
    } catch (err) {
      recordEvent('err', 'p2p_send_error', { type: obj && obj.type, err: String(err && err.message || err) });
      return false;
    }
  }

  // =========================================================================
  // RTCPeerConnection Low-Level Instrumentation (ICE / getStats / SCTP)
  // =========================================================================

  function attachPeerConnectionTelemetry(conn, label) {
    const pc = conn && conn.peerConnection;
    const dc = conn && (conn.dataChannel || conn._dc);
    if (pc && pc.sctp && typeof pc.sctp.maxMessageSize === 'number') {
      metrics.maxMessageSize = pc.sctp.maxMessageSize;
    }
    if (pc && !pc._aoeInstrumented) {
      pc._aoeInstrumented = true;
      metrics.iceState = pc.iceConnectionState || 'new';
      metrics.connState = pc.connectionState || 'new';
      metrics.sigState = pc.signalingState || 'stable';
      recordEvent('webrtc', 'pc_attached', {
        label,
        ice: metrics.iceState,
        conn: metrics.connState,
        maxMsg: metrics.maxMessageSize,
      });

      pc.addEventListener('iceconnectionstatechange', () => {
        metrics.iceState = pc.iceConnectionState;
        recordEvent('ice', `ice_${pc.iceConnectionState}`, { label, conn: pc.connectionState });
        if (pc.iceConnectionState === 'failed' && typeof pc.restartIce === 'function') {
          try {
            pc.restartIce();
            recordEvent('ice', 'ice_restart_requested', { label });
          } catch (_) {}
        }
      });

      pc.addEventListener('connectionstatechange', () => {
        metrics.connState = pc.connectionState;
        recordEvent('ice', `conn_${pc.connectionState}`, { label, ice: pc.iceConnectionState });
      });

      pc.addEventListener('signalingstatechange', () => {
        metrics.sigState = pc.signalingState;
      });
    }
    if (dc && !dc._aoeInstrumented) {
      dc._aoeInstrumented = true;
      dc.addEventListener('error', (ev) => {
        recordEvent('dc', 'dc_error', { label, err: String((ev && ev.error && ev.error.message) || 'dc_err') });
      });
      dc.addEventListener('close', () => {
        recordEvent('dc', 'dc_close', { label, buf: dc.bufferedAmount });
      });
    }
  }

  async function sampleWebRtcStats() {
    if (transport === 'relay') {
      const ok = Boolean(relayClient && relayClient.isOpen());
      metrics.candidateType = ok ? 'wss-relay' : 'offline';
      metrics.iceState = ok ? 'connected' : 'closed';
      metrics.connState = ok ? 'connected' : 'closed';
      metrics.bufferedAmount = relayClient ? relayClient.getBufferedAmount() : 0;
      emitDiagnostics();
      return;
    }
    if (transport !== 'p2p') {
      metrics.candidateType = ws && ws.readyState === WebSocket.OPEN ? 'ws' : 'offline';
      metrics.iceState = ws && ws.readyState === WebSocket.OPEN ? 'connected' : 'closed';
      emitDiagnostics();
      return;
    }

    let sampleConn = null;
    if (!isHost && p2pHostConn && p2pHostConn.open) {
      sampleConn = p2pHostConn;
    } else if (isHost && p2pHostRoom) {
      const s = p2pHostRoom.slots.find((x) => x.conn && x.conn.open);
      if (s) sampleConn = s.conn;
    }
    if (!sampleConn) {
      emitDiagnostics();
      return;
    }

    const pc = sampleConn.peerConnection;
    const dc = sampleConn.dataChannel || sampleConn._dc;
    if (dc && typeof dc.bufferedAmount === 'number') {
      metrics.bufferedAmount = dc.bufferedAmount;
    }
    if (!pc || typeof pc.getStats !== 'function') {
      emitDiagnostics();
      return;
    }
    if (pc.sctp && typeof pc.sctp.maxMessageSize === 'number') {
      metrics.maxMessageSize = pc.sctp.maxMessageSize;
    }

    try {
      const report = await pc.getStats();
      const candidates = new Map();
      let selectedPair = null;
      report.forEach((stat) => {
        if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
          candidates.set(stat.id, stat);
        } else if (stat.type === 'transport' && stat.selectedCandidatePairId) {
          selectedPair = stat.selectedCandidatePairId;
        }
      });

      let activePair = null;
      report.forEach((stat) => {
        if (stat.type === 'candidate-pair') {
          if (stat.id === selectedPair || (stat.nominated && stat.state === 'succeeded')) {
            activePair = stat;
          }
        }
      });

      if (activePair) {
        if (typeof activePair.currentRoundTripTime === 'number') {
          metrics.rttMs = Math.round(activePair.currentRoundTripTime * 1000);
        }
        const loc = candidates.get(activePair.localCandidateId);
        const rem = candidates.get(activePair.remoteCandidateId);
        const cType = (loc && loc.candidateType) || (rem && rem.candidateType) || 'unknown';
        if (cType !== metrics.candidateType) {
          metrics.candidateType = cType;
          recordEvent('stats', 'candidate_pair_selected', {
            local: loc ? loc.candidateType : null,
            remote: rem ? rem.candidateType : null,
            rttMs: metrics.rttMs,
          });
        }

        const now = Date.now();
        const bSent = activePair.bytesSent || 0;
        const bRecv = activePair.bytesReceived || 0;
        if (metrics._prevStatsTs > 0 && now > metrics._prevStatsTs) {
          const dtSec = (now - metrics._prevStatsTs) / 1000;
          metrics.bytesSentPerSec = Math.max(0, Math.round((bSent - metrics._prevBytesSent) / dtSec));
          metrics.bytesRecvPerSec = Math.max(0, Math.round((bRecv - metrics._prevBytesRecv) / dtSec));
        }
        metrics._prevBytesSent = bSent;
        metrics._prevBytesRecv = bRecv;
        metrics._prevStatsTs = now;
      }
    } catch (_) {}
    emitDiagnostics();
  }

  // =========================================================================
  // Worker-Backed Heartbeat & Signaling Watchdog
  // =========================================================================

  function stopHeartbeat() {
    if (workerTicker) {
      workerTicker.stop();
      workerTicker = null;
    }
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
    if (signalingGuardTimer) {
      clearInterval(signalingGuardTimer);
      signalingGuardTimer = null;
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    lastHostRxAt = Date.now();

    workerTicker = createWorkerInterval(HEARTBEAT_MS, () => {
      const now = Date.now();
      if (transport === 'ws') {
        if (ws && ws.readyState === WebSocket.OPEN) {
          sendRaw({ type: 'ping', t: now });
        }
        if (inGame && !isHost && !reconnecting && !intentionalLeave && lastHostRxAt > 0) {
          const sinceVisible = now - lastVisibleAt;
          if (!document.hidden && sinceVisible > 3000 && now - lastHostRxAt > FREEZE_TIMEOUT_MS + 2500) {
            recordEvent('warn', 'ws_freeze_timeout', { silentMs: now - lastHostRxAt });
            triggerGuestAutoReconnect('Connection stalled');
          }
        }
        return;
      }

      if (transport === 'p2p' || transport === 'relay') {
        if (isHost && p2pHostRoom) {
          for (const s of p2pHostRoom.slots) {
            if (s.conn && s.conn.open) {
              if (s.lastRxAt && now - s.lastRxAt > 24000) {
                recordEvent('warn', 'host_reap_stale_guest', { slot: s.slot, silentMs: now - s.lastRxAt });
                try {
                  s.conn.close();
                } catch (_) {}
                p2pRemoveGuestConn(p2pHostRoom, s.conn);
                continue;
              }
              p2pSendToConn(s.conn, { type: 'ping', t: now }, false);
            }
          }
        } else if (!isHost && roomCode && !reconnecting && !intentionalLeave) {
          const guestAlive =
            transport === 'relay'
              ? Boolean(relayClient && relayClient.isOpen())
              : Boolean(p2pHostConn && p2pHostConn.open);
          if (guestAlive) {
            if (transport === 'relay') {
              relayPublishJson(`${RELAY_PREFIX}/r/${roomCode}/h`, { type: 'ping', t: now }, false, relayClientId);
            } else {
              p2pSendToConn(p2pHostConn, { type: 'ping', t: now }, false);
            }
            const sinceVisible = now - lastVisibleAt;
            if (inGame && !document.hidden && sinceVisible > 3000 && lastHostRxAt > 0 && now - lastHostRxAt > FREEZE_TIMEOUT_MS + 2500) {
              recordEvent('warn', `${transport}_freeze_timeout`, {
                silentMs: now - lastHostRxAt,
                ice: metrics.iceState,
                buf: metrics.bufferedAmount,
              });
              triggerGuestAutoReconnect('Connection timed out');
            }
          } else if (inGame) {
            recordEvent('warn', `${transport}_channel_not_open`, { ice: metrics.iceState });
            triggerGuestAutoReconnect('Connection lost');
          }
        }
      }
    });

    statsTimer = setInterval(sampleWebRtcStats, 2000);

    if (transport === 'p2p' && isHost) {
      signalingGuardTimer = setInterval(() => {
        if (peer && !peer.destroyed && peer.disconnected) {
          recordEvent('sig', 'host_signaling_reconnect');
          try {
            peer.reconnect();
          } catch (_) {}
        }
      }, 12000);
    }
  }

  function publishRelayRoomListing() {
    if (transport !== 'relay' || !isHost || !p2pHostRoom || !relayClient || !relayClient.isOpen()) return false;
    const sum = getMyRoomSummary();
    if (!sum) return false;
    sum.transport = 'relay';
    sum.broker = relayBrokerUrl || relayClient.url;
    sum.updatedAt = Date.now();
    writeLocalRoomCache(sum);
    return relayClient.publish(`${RELAY_PREFIX}/rooms/${p2pHostRoom.code}`, JSON.stringify(sum), true);
  }

  function destroyRelay(clearListing) {
    if (relayReconnectTimer) {
      clearTimeout(relayReconnectTimer);
      relayReconnectTimer = null;
    }
    if (relayKeepAliveWorker) {
      relayKeepAliveWorker.stop();
      relayKeepAliveWorker = null;
    }
    const oldCode = roomCode || (p2pHostRoom && p2pHostRoom.code) || null;
    if (oldCode) removeLocalRoomCache(oldCode);
    if (clearListing && oldCode && relayClient && relayClient.isOpen()) {
      try {
        relayClient.publish(`${RELAY_PREFIX}/rooms/${oldCode}`, '', true);
      } catch (_) {}
    }
    relayGuestConns.forEach((c) => {
      c.open = false;
    });
    relayGuestConns.clear();
    if (relayClient) {
      try {
        relayClient.close(true);
      } catch (_) {}
      relayClient = null;
    }
    relayBrokerUrl = null;
    relayClientId = '';
    if (transport === 'relay') {
      p2pHostRoom = null;
      setDirectoryStatus('idle');
    }
  }

  function destroyP2P(sendUnregister) {
    stopDirectoryAnnounce(Boolean(sendUnregister));
    if (p2pHostRoom) {
      p2pHostRoom.slots.forEach((s) => {
        if (s.conn) {
          try {
            s.conn.close();
          } catch (_) {}
          s.conn = null;
        }
      });
      p2pHostRoom = null;
    }
    if (p2pHostConn) {
      try {
        p2pHostConn.close();
      } catch (_) {}
      p2pHostConn = null;
    }
    if (peer) {
      try {
        peer.destroy();
      } catch (_) {}
      peer = null;
    }
  }

  function ensurePeerLib() {
    if (typeof window.Peer === 'function') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/peerjs.min.js?v=37';
      s.onload = () => {
        if (typeof window.Peer === 'function') resolve();
        else reject(new Error('Multiplayer P2P library failed to initialize.'));
      };
      s.onerror = () => reject(new Error('Could not load multiplayer P2P library.'));
      document.head.appendChild(s);
    });
  }

  // =========================================================================
  // Active Host Discovery (LAN /api/lobbies + BroadcastChannel/localStorage + Multi-Slot P2P Directory Mesh)
  // =========================================================================

  function getMyRoomSummary() {
    if (isHost && p2pHostRoom) {
      const hostSlotObj = p2pHostRoom.slots[p2pHostRoom.hostSlot - 1];
      return {
        code: p2pHostRoom.code,
        hostName: hostSlotObj ? hostSlotObj.name : myPlayerName || 'Host',
        gameMode: p2pHostRoom.gameMode || 'classic',
        worldSize: p2pHostRoom.worldSize,
        mapType: p2pHostRoom.mapType,
        humanCount: p2pHumanCount(p2pHostRoom),
        playerCount: p2pHostRoom.playerCount,
        maxPlayers: MAX_PLAYERS,
        inGame: p2pHostRoom.inGame,
        teamMode: p2pHostRoom.teamMode,
        transport: transport === 'relay' ? 'relay' : 'p2p',
        broker: transport === 'relay' ? relayBrokerUrl : undefined,
        updatedAt: Date.now(),
      };
    }
    if (isHost && lobby && roomCode) {
      const hostP = (lobby.players || []).find((p) => p.isHost);
      return {
        code: roomCode,
        hostName: hostP ? hostP.name : myPlayerName || 'Host',
        gameMode: lobby.gameMode || 'classic',
        worldSize: lobby.worldSize,
        mapType: lobby.mapType,
        humanCount: lobby.humanCount || 1,
        playerCount: lobby.playerCount || 4,
        maxPlayers: lobby.maxPlayers || MAX_PLAYERS,
        inGame: Boolean(lobby.inGame),
        teamMode: Boolean(lobby.teamMode),
        transport: transport || 'ws',
        updatedAt: Date.now(),
      };
    }
    return null;
  }

  function writeLocalRoomCache(sum) {
    if (!sum || !sum.code) return;
    try {
      const now = Date.now();
      const map = JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY) || '{}') || {};
      Object.keys(map).forEach((k) => {
        if (!map[k] || now - (map[k].updatedAt || 0) > 35000) delete map[k];
      });
      map[sum.code] = Object.assign({}, sum, { updatedAt: now });
      localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function removeLocalRoomCache(code) {
    if (!code) return;
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY) || '{}') || {};
      if (code in map) {
        delete map[code];
        localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map));
      }
    } catch (_) {}
  }

  function readLocalRoomCache() {
    const out = [];
    try {
      const now = Date.now();
      const map = JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY) || '{}') || {};
      Object.keys(map).forEach((k) => {
        const entry = map[k];
        if (entry && entry.code && now - (entry.updatedAt || 0) <= 35000) {
          out.push(entry);
        }
      });
    } catch (_) {}
    return out;
  }

  function initBroadcastChannel() {
    if (broadcastChan || typeof window.BroadcastChannel !== 'function') return;
    try {
      broadcastChan = new BroadcastChannel('aoe25d_lobby_discovery');
      broadcastChan.onmessage = (ev) => {
        const msg = ev && ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'discover_req') {
          const sum = getMyRoomSummary();
          if (sum) {
            try {
              broadcastChan.postMessage({ type: 'discover_res', room: sum });
            } catch (_) {}
          }
        }
      };
    } catch (_) {}
  }
  initBroadcastChannel();

  function pruneDirRegistry() {
    const cutoff = Date.now() - DIR_ROOM_TTL_MS;
    for (const [k, v] of dirRegistry.entries()) {
      if (!v || v.updatedAt < cutoff) dirRegistry.delete(k);
    }
  }

  function stopDirectoryAnnounce(sendUnregister) {
    if (dirRefreshTimer) {
      clearTimeout(dirRefreshTimer);
      dirRefreshTimer = null;
    }
    if (dirAnnounceWorker) {
      dirAnnounceWorker.stop();
      dirAnnounceWorker = null;
    }
    const oldCode = roomCode || (p2pHostRoom && p2pHostRoom.code) || null;
    if (oldCode) removeLocalRoomCache(oldCode);

    if (sendUnregister && oldCode && peer && !peer.destroyed && peer.open) {
      DIR_HUB_IDS.forEach((hid) => {
        if (hid === dirHubId) return;
        try {
          const c = peer.connect(hid, {
            reliable: true,
            serialization: 'json',
            metadata: { purpose: 'dir_unregister' },
          });
          c.on('open', () => {
            try {
              c.send({ type: 'dir_unregister', code: oldCode });
            } catch (_) {}
            setTimeout(() => {
              try {
                c.close();
              } catch (_) {}
            }, 250);
          });
        } catch (_) {}
      });
    }

    if (dirHubPeer) {
      try {
        dirHubPeer.destroy();
      } catch (_) {}
      dirHubPeer = null;
    }
    dirHubId = null;
    dirHubClaiming = false;
    peerUnavailableWaiters.clear();
    dirRegistry.clear();
    setDirectoryStatus('idle');
  }

  function claimFreeHubSlot(startIdx) {
    if (dirHubPeer || dirHubClaiming || !isHost || !p2pHostRoom || typeof window.Peer !== 'function') return;
    const idx = startIdx || 0;
    if (idx >= DIR_HUB_IDS.length) return;
    dirHubClaiming = true;
    const candidateId = DIR_HUB_IDS[idx];
    let settled = false;

    try {
      const hp = new window.Peer(candidateId, {
        debug: 0,
        config: PEER_RTC_CONFIG,
      });

      const claimTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        dirHubClaiming = false;
        try {
          hp.destroy();
        } catch (_) {}
        claimFreeHubSlot(idx + 1);
      }, 6000);

      hp.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(claimTimer);
        dirHubClaiming = false;
        if (!isHost || !p2pHostRoom) {
          try {
            hp.destroy();
          } catch (_) {}
          return;
        }
        dirHubPeer = hp;
        dirHubId = candidateId;
        const mySum = getMyRoomSummary();
        if (mySum) {
          dirRegistry.set(mySum.code, { summary: mySum, updatedAt: Date.now() });
        }
        setDirectoryStatus('ready');
        recordEvent('dir', 'became_p2p_directory_hub', { hubId: candidateId });
      });

      hp.on('disconnected', () => {
        if (dirHubPeer === hp && !hp.destroyed && isHost && p2pHostRoom) {
          setTimeout(() => {
            if (dirHubPeer === hp && !hp.destroyed && hp.disconnected) {
              try {
                hp.reconnect();
              } catch (_) {}
            }
          }, 1500);
        }
      });

      hp.on('connection', (c) => {
        let sentInitialList = false;
        const pushRoomsList = () => {
          const mySum = getMyRoomSummary();
          if (mySum) dirRegistry.set(mySum.code, { summary: mySum, updatedAt: Date.now() });
          pruneDirRegistry();
          const list = Array.from(dirRegistry.values()).map((x) => x.summary);
          try {
            c.send({ type: 'dir_rooms', lobbies: list, hubId: candidateId });
          } catch (_) {}
        };

        c.on('open', () => {
          if (c.metadata && c.metadata.purpose === 'dir_list' && !sentInitialList) {
            sentInitialList = true;
            pushRoomsList();
          }
        });

        c.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          pruneDirRegistry();
          if (msg.type === 'dir_register' && msg.room && msg.room.code) {
            dirRegistry.set(msg.room.code, {
              summary: Object.assign({}, msg.room, { updatedAt: Date.now() }),
              updatedAt: Date.now(),
            });
            try {
              c.send({ type: 'dir_ack', code: msg.room.code });
            } catch (_) {}
          } else if (msg.type === 'dir_unregister' && msg.code) {
            dirRegistry.delete(msg.code);
            try {
              c.send({ type: 'dir_ack', code: msg.code });
            } catch (_) {}
          } else if (msg.type === 'dir_list') {
            sentInitialList = true;
            pushRoomsList();
          }
        });
      });

      hp.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(claimTimer);
          dirHubClaiming = false;
          try {
            hp.destroy();
          } catch (_) {}
          if (err && err.type === 'unavailable-id') {
            // Slot already held by another active host — immediately try next hub slot
            claimFreeHubSlot(idx + 1);
          }
          return;
        }
        // Runtime error on an already-claimed hub peer (ignore transient peer-unavailable)
        if (err && err.type === 'peer-unavailable') return;
        recordEvent('dir', 'hub_runtime_error', { hubId: candidateId, type: err && err.type });
      });
    } catch (_) {
      dirHubClaiming = false;
    }
  }

  function registerWithRemoteHub(hid, sum) {
    if (!peer || peer.destroyed || !peer.open || !sum || hid === dirHubId) return;
    try {
      const conn = peer.connect(hid, {
        reliable: true,
        serialization: 'json',
        metadata: { purpose: 'dir_register' },
      });
      let finished = false;
      const done = (unavail) => {
        if (finished) return;
        finished = true;
        clearTimeout(tmo);
        offWaiter();
        try {
          conn.close();
        } catch (_) {}
        if (unavail && !dirHubPeer && !dirHubClaiming && isHost && p2pHostRoom) {
          const slotIdx = DIR_HUB_IDS.indexOf(hid);
          claimFreeHubSlot(slotIdx >= 0 ? slotIdx : 0);
        }
      };

      const offWaiter = addPeerUnavailableWaiter(hid, () => done(true));
      const tmo = setTimeout(() => done(false), 4500);

      conn.on('open', () => {
        try {
          conn.send({ type: 'dir_register', room: sum });
        } catch (_) {
          done(false);
        }
      });

      conn.on('data', (msg) => {
        if (msg && msg.type === 'dir_ack') {
          setDirectoryStatus('ready');
          done(false);
        }
      });

      conn.on('error', () => done(false));
      conn.on('close', () => done(false));
    } catch (_) {}
  }

  function announceDirectoryOnce() {
    const sum = getMyRoomSummary();
    if (!sum) return;
    writeLocalRoomCache(sum);

    if (transport !== 'p2p' || !isHost || !p2pHostRoom) return;
    if (!peer || peer.destroyed) return;

    if (dirHubPeer && !dirHubPeer.destroyed && dirHubPeer.open) {
      dirRegistry.set(sum.code, { summary: sum, updatedAt: Date.now() });
      pruneDirRegistry();
      setDirectoryStatus('ready');
    } else if (!dirHubPeer && !dirHubClaiming) {
      claimFreeHubSlot(0);
    }

    // Cross-register with all other active hub slots so scanners find us via any reachable hub
    if (peer.open) {
      DIR_HUB_IDS.forEach((hid) => {
        if (hid !== dirHubId) registerWithRemoteHub(hid, sum);
      });
    }
  }

  function scheduleDirectoryRefresh() {
    if (!isHost) return;
    const sum = getMyRoomSummary();
    if (sum) {
      writeLocalRoomCache(sum);
      if (dirHubPeer && !dirHubPeer.destroyed && dirHubPeer.open) {
        dirRegistry.set(sum.code, { summary: sum, updatedAt: Date.now() });
      }
    }
    if (transport === 'relay' && p2pHostRoom) {
      if (dirRefreshTimer) clearTimeout(dirRefreshTimer);
      dirRefreshTimer = setTimeout(() => {
        dirRefreshTimer = null;
        publishRelayRoomListing();
      }, 120);
      return;
    }
    if (transport !== 'p2p' || !p2pHostRoom) return;
    if (dirRefreshTimer) clearTimeout(dirRefreshTimer);
    dirRefreshTimer = setTimeout(() => {
      dirRefreshTimer = null;
      announceDirectoryOnce();
    }, 180);
  }

  function startDirectoryAnnounce() {
    stopDirectoryAnnounce(false);
    if (!isHost) return;
    const sum = getMyRoomSummary();
    if (sum) writeLocalRoomCache(sum);

    if (transport !== 'p2p' || !p2pHostRoom) {
      setDirectoryStatus('ready');
      return;
    }

    setDirectoryStatus('registering');
    // Immediately claim the first open hub slot AND cross-register with occupied slots
    claimFreeHubSlot(0);
    announceDirectoryOnce();
    // Use Web Worker interval so Chrome background-tab throttling never expires our room!
    dirAnnounceWorker = createWorkerInterval(DIR_ANNOUNCE_MS, () => {
      if (!isHost || !p2pHostRoom || transport !== 'p2p') return;
      announceDirectoryOnce();
    });
  }

  async function discoverLobbies(options) {
    const onUpdate = options && typeof options.onUpdate === 'function' ? options.onUpdate : null;
    const scanMode = (getQueryParam('scan') || '').toLowerCase();
    const skipLocal = Boolean(options && options.p2pOnly) || scanMode === 'p2ponly' || scanMode === 'relayonly';
    const forceP2PScan = Boolean(options && options.p2pOnly) || scanMode === 'p2ponly' || (getQueryParam('transport') || '').toLowerCase() === 'p2p';
    const found = new Map();

    const getSorted = () =>
      Array.from(found.values()).sort((a, b) => {
        if (Boolean(a.inGame) !== Boolean(b.inGame)) return a.inGame ? 1 : -1;
        return (b.humanCount || 0) - (a.humanCount || 0);
      });

    const addRoom = (r) => {
      if (!r || !r.code) return;
      if (r.transport === 'relay' && r.broker) {
        discoveredBrokerByCode.set(String(r.code).toUpperCase(), r.broker);
      }
      const prev = found.get(r.code);
      const shouldReplace =
        !prev ||
        (r.transport === 'ws' && prev.transport !== 'ws') ||
        (r.transport === 'relay' && prev.transport === 'p2p') ||
        ((r.updatedAt || 0) >= (prev.updatedAt || 0) && r.transport === prev.transport);
      if (shouldReplace) {
        found.set(r.code, r);
        if (onUpdate) {
          try {
            onUpdate(getSorted());
          } catch (_) {}
        }
      }
    };

    const tasks = [];

    // 1. Query LAN / WebSocket server /api/lobbies (when not on static host)
    if (!skipLocal && !isStaticHost()) {
      tasks.push(
        fetch('/api/lobbies', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data && Array.isArray(data.lobbies)) {
              data.lobbies.forEach(addRoom);
            }
          })
          .catch(() => {})
      );
    }

    // 2. Query same-device / same-origin tabs via localStorage cache + BroadcastChannel
    if (!skipLocal) {
      readLocalRoomCache().forEach(addRoom);
      if (typeof window.BroadcastChannel === 'function') {
        tasks.push(
          new Promise((resolve) => {
            try {
              const ch = new BroadcastChannel('aoe25d_lobby_discovery');
              ch.onmessage = (ev) => {
                if (ev.data && ev.data.type === 'discover_res' && ev.data.room) {
                  addRoom(ev.data.room);
                }
              };
              ch.postMessage({ type: 'discover_req' });
              setTimeout(() => {
                try {
                  ch.close();
                } catch (_) {}
                resolve();
              }, 260);
            } catch (_) {
              resolve();
            }
          })
        );
      }
    }

    // 3. Query Cloud WSS Relay (Live scan_req -> scan_res ping-pong + Retained rooms backup)
    // Works 100% across separate devices/networks, immune to clock skew & broker retained limits!
    if (!forceP2PScan && window.AOE_MQTT_WSS) {
      tasks.push(
        (async () => {
          const MQTT = window.AOE_MQTT_WSS;
          const scanBroker = async (brokerUrl, timeoutMs) => {
            let client = null;
            try {
              const sid = Math.random().toString(36).slice(2, 10);
              const scanReqTopic = `${RELAY_PREFIX}/scan_req`;
              const scanResTopic = `${RELAY_PREFIX}/scan_res/${sid}`;
              client = await MQTT.connectOne(brokerUrl, {
                clientId: `aoe_scan_${sid}`,
                timeoutMs: timeoutMs || 4500,
              });
              const now = Date.now();
              client.onMessage((topic, text) => {
                if (!topic || !text) return;
                const isLiveReply = topic === scanResTopic;
                const isRetainedRoom = topic.startsWith(`${RELAY_PREFIX}/rooms/`);
                if (!isLiveReply && !isRetainedRoom) return;
                try {
                  const room = JSON.parse(text);
                  if (!room || !room.code) return;
                  // Live scan_res replies are proven online right now (zero clock-skew risk!).
                  // For retained backups, allow generous 10m window for cross-device clock skew.
                  if (!isLiveReply && room.updatedAt && now - room.updatedAt > 600000) {
                    return;
                  }
                  room.transport = 'relay';
                  room.broker = room.broker || brokerUrl;
                  room.updatedAt = Date.now();
                  addRoom(room);
                } catch (_) {}
              });
              await client.subscribe([scanResTopic, `${RELAY_PREFIX}/rooms/+`], 2500);
              // Broadcast live discovery ping (with 1 fast retry at 550ms)
              client.publish(scanReqTopic, JSON.stringify({ sid }), false);
              await new Promise((r) => setTimeout(r, 550));
              if (client.isOpen()) {
                client.publish(scanReqTopic, JSON.stringify({ sid }), false);
              }
              await new Promise((r) => setTimeout(r, 850));
            } catch (_) {
            } finally {
              if (client) {
                try {
                  client.close(true);
                } catch (_) {}
              }
            }
          };

          const brokers = MQTT.BROKERS || [];
          if (brokers.length > 0) {
            await scanBroker(brokers[0], 4500);
            if (found.size === 0 && brokers.length > 1) {
              await scanBroker(brokers[1], 5500);
            }
          }
        })()
      );
    }

    // 4. Query Legacy Serverless P2P Directory Hub Slots only when P2P mode is explicitly requested
    if (forceP2PScan) {
      tasks.push(
        ensurePeerLib()
          .then(
            () =>
              new Promise((resolve) => {
                let done = false;
                let tempPeer = null;
                const slotResolvers = new Map();
                let pendingSlots = DIR_HUB_IDS.length;

                const finish = () => {
                  if (done) return;
                  done = true;
                  clearTimeout(timer);
                  slotResolvers.clear();
                  if (tempPeer) {
                    try {
                      tempPeer.destroy();
                    } catch (_) {}
                    tempPeer = null;
                  }
                  resolve();
                };

                const timer = setTimeout(finish, 7500);

                const markSlotDone = (hid) => {
                  if (!slotResolvers.has(hid)) return;
                  const entry = slotResolvers.get(hid);
                  slotResolvers.delete(hid);
                  if (entry && entry.cleanup) entry.cleanup();
                  pendingSlots -= 1;
                  if (pendingSlots <= 0) finish();
                };

                const queryAllHubs = (pObj, isTemp) => {
                  if (done) return;
                  DIR_HUB_IDS.forEach((hid) => {
                    if (!skipLocal && dirHubPeer && dirHubId === hid) {
                      const mySum = getMyRoomSummary();
                      if (mySum) dirRegistry.set(mySum.code, { summary: mySum, updatedAt: Date.now() });
                      pruneDirRegistry();
                      Array.from(dirRegistry.values()).forEach((x) => addRoom(x.summary));
                      pendingSlots -= 1;
                      if (pendingSlots <= 0) finish();
                      return;
                    }

                    let c = null;
                    let offSharedWaiter = null;
                    const cleanup = () => {
                      if (offSharedWaiter) {
                        offSharedWaiter();
                        offSharedWaiter = null;
                      }
                      if (c) {
                        try {
                          c.close();
                        } catch (_) {}
                        c = null;
                      }
                    };
                    slotResolvers.set(hid, { cleanup });

                    if (!isTemp) {
                      offSharedWaiter = addPeerUnavailableWaiter(hid, () => markSlotDone(hid));
                    }

                    try {
                      c = pObj.connect(hid, {
                        reliable: true,
                        serialization: 'json',
                        metadata: { purpose: 'dir_list' },
                      });
                      c.on('open', () => {
                        if (done || !slotResolvers.has(hid)) return;
                        try {
                          c.send({ type: 'dir_list' });
                        } catch (_) {}
                      });
                      c.on('data', (msg) => {
                        if (msg && msg.type === 'dir_rooms' && Array.isArray(msg.lobbies)) {
                          msg.lobbies.forEach(addRoom);
                        }
                        markSlotDone(hid);
                      });
                      c.on('error', () => markSlotDone(hid));
                      c.on('close', () => markSlotDone(hid));
                    } catch (_) {
                      markSlotDone(hid);
                    }
                  });
                };

                const useExistingPeer = !skipLocal && peer && !peer.destroyed && peer.open ? peer : null;
                if (useExistingPeer) {
                  queryAllHubs(useExistingPeer, false);
                } else {
                  tempPeer = new window.Peer(undefined, {
                    debug: 0,
                    config: PEER_RTC_CONFIG,
                  });
                  tempPeer.on('open', () => queryAllHubs(tempPeer, true));
                  tempPeer.on('error', (err) => {
                    if (err && err.type === 'peer-unavailable') {
                      const missingId = extractUnavailablePeerId(err);
                      if (missingId && slotResolvers.has(missingId)) {
                        markSlotDone(missingId);
                      }
                      return;
                    }
                    finish();
                  });
                }
              })
          )
          .catch(() => {})
      );
    }

    await Promise.all(tasks);
    return getSorted();
  }

  // =========================================================================
  // Guest Automatic In-Game Reconnect Loop (with connEpoch protection)
  // =========================================================================

  function triggerGuestAutoReconnect(reason) {
    if (intentionalLeave || isHost || !inGame || !roomCode) return;
    if (reconnecting) return;

    const targetCode = roomCode;
    const targetSlot = mySlot;
    const targetName = myPlayerName || `Player ${targetSlot}`;
    reconnecting = true;
    reconnectAttempt = 0;
    metrics.reconnectCount += 1;
    connEpoch += 1;
    recordEvent('recon', 'auto_reconnect_start', { reason, targetCode, targetSlot });

    stopHeartbeat();
    if (transport === 'relay') {
      if (relayClient) {
        try {
          relayClient.close(false);
        } catch (_) {}
        relayClient = null;
      }
    } else if (transport === 'p2p') {
      if (p2pHostConn) {
        try {
          p2pHostConn.close();
        } catch (_) {}
        p2pHostConn = null;
      }
      if (peer) {
        try {
          peer.destroy();
        } catch (_) {}
        peer = null;
      }
    } else if (ws) {
      try {
        ws.close();
      } catch (_) {}
      ws = null;
    }

    const attemptNext = () => {
      if (!reconnecting || intentionalLeave || !inGame) return;
      if (reconnectAttempt >= RECONNECT_DELAYS_MS.length) {
        recordEvent('err', 'auto_reconnect_exhausted', { targetCode, attempts: reconnectAttempt });
        cancelReconnectLoop();
        clearRoomState();
        handlers.hostDisconnected.forEach((fn) =>
          fn(reason || 'Lost connection to the host. You can try rejoining with the room code.')
        );
        return;
      }
      const delay = RECONNECT_DELAYS_MS[reconnectAttempt];
      reconnectAttempt += 1;
      handlers.reconnecting.forEach((fn) =>
        fn({ attempt: reconnectAttempt, maxAttempts: RECONNECT_DELAYS_MS.length, code: targetCode })
      );

      reconnectTimer = setTimeout(async () => {
        if (!reconnecting || intentionalLeave || !inGame) return;
        try {
          await rejoinMatch(targetCode, targetSlot, targetName);
          cancelReconnectLoop();
          lastHostRxAt = Date.now();
          startHeartbeat();
          recordEvent('recon', 'auto_reconnect_success', { targetCode, targetSlot, attempt: reconnectAttempt });
          handlers.reconnected.forEach((fn) => fn({ code: targetCode, mySlot: targetSlot }));
        } catch (err) {
          recordEvent('recon', 'auto_reconnect_retry_fail', {
            attempt: reconnectAttempt,
            err: String((err && err.message) || err),
          });
          attemptNext();
        }
      }, delay);
    };

    attemptNext();
  }

  // =========================================================================
  // WebSocket Transport (server.py)
  // =========================================================================

  function connectWs(timeoutMs) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      transport = 'ws';
      return Promise.resolve();
    }
    if (connectPromise) return connectPromise;

    const myEpoch = ++connEpoch;
    connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const fail = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        connectPromise = null;
        if (ws && ws.readyState !== WebSocket.CLOSED) {
          try {
            ws.close();
          } catch (_) {}
        }
        ws = null;
        reject(new Error(msg));
      };

      try {
        ws = new WebSocket(getWsUrl());
      } catch (_) {
        connectPromise = null;
        reject(new Error('Could not open multiplayer connection.'));
        return;
      }

      timer = setTimeout(() => {
        fail('Multiplayer server timeout.');
      }, timeoutMs || 2600);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        connectPromise = null;
        transport = 'ws';
        metrics.candidateType = 'ws';
        metrics.iceState = 'connected';
        metrics.connState = 'connected';
        recordEvent('ws', 'ws_connected', { url: getWsUrl() });
        startHeartbeat();
        resolve();
      });

      ws.addEventListener('error', () => {
        if (myEpoch !== connEpoch) return;
        fail('Multiplayer server unreachable.');
      });

      ws.addEventListener('close', (ev) => {
        const wasConnected = settled;
        if (myEpoch !== connEpoch) return;
        ws = null;
        connectPromise = null;
        if (!wasConnected) {
          fail('Multiplayer server closed.');
          return;
        }
        recordEvent('ws', 'ws_closed', { code: ev && ev.code, reason: ev && ev.reason });
        if (pendingJoinReject) {
          const rej = pendingJoinReject;
          pendingJoinResolve = null;
          pendingJoinReject = null;
          rej(new Error('Connection to multiplayer server closed.'));
        }
        if (transport === 'ws' && !intentionalLeave) {
          if (inGame && !isHost) {
            triggerGuestAutoReconnect('Lost connection to the multiplayer server.');
          } else if (roomCode && !reconnecting) {
            stopHeartbeat();
            clearRoomState();
            handlers.lobbyLeft.forEach((fn) => fn('Disconnected from lobby.'));
          }
        }
      });

      ws.addEventListener('message', (ev) => {
        if (myEpoch !== connEpoch) return;
        lastHostRxAt = Date.now();
        let msg = null;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'pong' && typeof msg.t === 'number') {
          metrics.rttMs = Math.max(1, Date.now() - msg.t);
          emitDiagnostics();
          return;
        }
        handleMessage(msg);
      });
    });

    return connectPromise;
  }

  // =========================================================================
  // Serverless P2P WebRTC Room Engine (1-to-1 parity with server.py)
  // =========================================================================

  function createP2PRoomObject(code, hostName, settings) {
    const s = settings || {};
    const reqCount = parseInt(s.playerCount, 10) || 4;
    const room = {
      code,
      hostSlot: 1,
      inGame: false,
      matchSeed: null,
      matchConfig: null,
      worldSize: ['small', 'medium', 'big'].includes(s.worldSize) ? s.worldSize : 'medium',
      gameMode: ['classic', 'deathmatch', 'revolution', 'siege'].includes(s.gameMode) ? s.gameMode : 'classic',
      revolutionBossSlot: Math.max(1, Math.min(Math.max(2, Math.min(MAX_PLAYERS, reqCount)), parseInt(s.revolutionBossSlot, 10) || 1)),
      mapType: ['hills', 'mountain', 'forest', 'rivers', 'swamps', 'plains'].includes(s.mapType)
        ? s.mapType
        : 'hills',
      aiDifficulty: ['easy', 'medium', 'hard'].includes(s.aiDifficulty) ? s.aiDifficulty : 'medium',
      fillAi: s.fillAi !== undefined ? Boolean(s.fillAi) : true,
      teamMode: Boolean(s.teamMode),
      playerCount: Math.max(2, Math.min(MAX_PLAYERS, reqCount)),
      slots: [],
    };

    for (let idx = 0; idx < MAX_PLAYERS; idx++) {
      const soc = SOCIETY_IDS[idx % SOCIETY_IDS.length];
      room.slots.push({
        slot: idx + 1,
        name: SOCIETY_NAMES[soc],
        reservedName: null,
        customName: false,
        isHuman: false,
        ready: false,
        disconnectedInGame: false,
        societyId: soc,
        colorId: COLOR_IDS[idx % COLOR_IDS.length],
        team: (idx % 2) + 1,
        conn: null,
        lastRxAt: 0,
      });
    }

    const hostSoc = SOCIETY_NAMES[s.hostSocietyId] ? s.hostSocietyId : 'rome';
    const hostColor = COLOR_IDS.includes(s.hostColorId) ? s.hostColorId : 'blue';
    p2pSwapColor(room, 1, hostColor);

    const s1 = room.slots[0];
    s1.isHuman = true;
    s1.ready = true;
    s1.name = String(hostName || 'Player 1').trim().slice(0, 24) || 'Player 1';
    s1.reservedName = s1.name;
    s1.customName = true;
    s1.societyId = hostSoc;
    return room;
  }

  function p2pSwapColor(room, slotNum, colorId) {
    if (!COLOR_IDS.includes(colorId)) return;
    const target = room.slots[slotNum - 1];
    if (!target || target.colorId === colorId) return;
    for (const other of room.slots) {
      if (other.slot !== slotNum && other.colorId === colorId) {
        other.colorId = target.colorId;
        break;
      }
    }
    target.colorId = colorId;
  }

  function p2pMaxHumanSlot(room) {
    let highest = 1;
    for (const s of room.slots) {
      if (s.isHuman) highest = Math.max(highest, s.slot);
    }
    return highest;
  }

  function p2pHumanCount(room) {
    let n = 0;
    for (const s of room.slots) {
      if (s.isHuman) n++;
    }
    return n;
  }

  function p2pAllHumansReady(room) {
    for (const s of room.slots) {
      if (s.isHuman && s.slot !== room.hostSlot && !s.ready) return false;
    }
    return true;
  }

  function p2pSerializeRoom(room) {
    let activeLimit = room.fillAi ? room.playerCount : Math.max(p2pMaxHumanSlot(room), 2);
    activeLimit = Math.max(p2pMaxHumanSlot(room), Math.min(MAX_PLAYERS, activeLimit));
    const playersOut = [];
    let readyCount = 0;
    let humanTotal = 0;
    for (let i = 0; i < activeLimit; i++) {
      const s = room.slots[i];
      if (!room.fillAi && !s.isHuman && !s.disconnectedInGame) continue;
      const isH = Boolean(s.isHuman);
      const isHostSlot = s.slot === room.hostSlot;
      const isRdy = !isH || isHostSlot ? true : Boolean(s.ready);
      if (isH) {
        humanTotal += 1;
        if (isRdy) readyCount += 1;
      }
      playersOut.push({
        slot: s.slot,
        name: s.name,
        isHuman: isH,
        isHost: isHostSlot,
        ready: isRdy,
        societyId: s.societyId,
        colorId: s.colorId,
        team: s.team,
      });
    }
    return {
      code: room.code,
      hostSlot: room.hostSlot,
      inGame: room.inGame,
      playerCount: room.playerCount,
      humanCount: p2pHumanCount(room),
      readyCount,
      humanTotal,
      allReady: p2pAllHumansReady(room),
      maxPlayers: MAX_PLAYERS,
      worldSize: room.worldSize,
      gameMode: room.gameMode || 'classic',
      revolutionBossSlot: Math.max(1, Math.min(room.playerCount, room.revolutionBossSlot || 1)),
      mapType: room.mapType,
      aiDifficulty: room.aiDifficulty,
      fillAi: room.fillAi,
      teamMode: room.teamMode,
      players: playersOut,
    };
  }

  function p2pBroadcastGuests(room, obj, excludeConn, droppable) {
    if (transport === 'relay' && !excludeConn) {
      const hasAny = room.slots.some((s) => s.conn && s.conn.open);
      if (hasAny) {
        relayPublishJson(`${RELAY_PREFIX}/r/${room.code}/b`, obj, droppable, null);
      }
      return;
    }
    for (const s of room.slots) {
      if (s.conn && s.conn !== excludeConn && s.conn.open) {
        p2pSendToConn(s.conn, obj, droppable);
      }
    }
  }

  function p2pBroadcastLobbyState(room, excludeConn) {
    const serialized = p2pSerializeRoom(room);
    lobby = serialized;
    p2pBroadcastGuests(room, { type: 'lobby_state', lobby: serialized }, excludeConn, false);
    handlers.lobbyState.forEach((fn) => fn(serialized, { code: roomCode, mySlot, isHost }));
    scheduleDirectoryRefresh();
  }

  function p2pApplyUpdatePlayer(room, senderSlot, msg) {
    const reqSlot = parseInt(msg.slot || senderSlot || 0, 10);
    if (reqSlot < 1 || reqSlot > MAX_PLAYERS) return;
    const target = room.slots[reqSlot - 1];
    const senderIsHost = senderSlot === room.hostSlot;
    const canEditFull = reqSlot === senderSlot || (senderIsHost && !target.isHuman);
    // Host can assign Team / Siege Defender-Attacker for ANY slot (including human guests!)
    if (!canEditFull && !(senderIsHost && 'team' in msg)) return;

    if (canEditFull && 'name' in msg) {
      const rawName = String(msg.name || '').trim().slice(0, 24);
      if (target.isHuman) {
        target.name = rawName || `Player ${reqSlot}`;
        target.reservedName = target.name;
        target.customName = true;
      } else {
        const socDef = SOCIETY_NAMES[target.societyId] || 'Empire';
        target.name = rawName || socDef;
        target.customName = Boolean(rawName) && rawName !== socDef;
      }
    }

    if (canEditFull && 'societyId' in msg && SOCIETY_NAMES[msg.societyId]) {
      target.societyId = msg.societyId;
      if (!target.isHuman && !target.customName) {
        target.name = SOCIETY_NAMES[target.societyId];
      }
    }

    if (canEditFull && 'colorId' in msg && COLOR_IDS.includes(msg.colorId)) {
      p2pSwapColor(room, reqSlot, msg.colorId);
    }

    if ('team' in msg) {
      const tNum = parseInt(msg.team, 10);
      if (tNum >= 1 && tNum <= 5) {
        target.team = tNum;
      }
    }

    p2pBroadcastLobbyState(room);
  }

  function p2pApplyUpdateSettings(room, msg) {
    if (room.inGame) return;
    if ('playerCount' in msg) {
      const reqN = parseInt(msg.playerCount, 10);
      if (!Number.isNaN(reqN)) {
        room.playerCount = Math.max(Math.max(2, p2pMaxHumanSlot(room)), Math.min(MAX_PLAYERS, reqN));
      }
    }
    if (['small', 'medium', 'big'].includes(msg.worldSize)) room.worldSize = msg.worldSize;
    if (['classic', 'deathmatch', 'revolution', 'siege'].includes(msg.gameMode)) {
      room.gameMode = msg.gameMode;
      if (room.gameMode === 'siege') {
        const active = room.slots.slice(0, room.playerCount);
        const hasDef = active.some((s) => s.team !== 2);
        const hasAtk = active.some((s) => s.team === 2);
        if (!hasDef || !hasAtk) {
          const half = Math.max(1, Math.floor(active.length / 2));
          active.forEach((s, i) => {
            s.team = i < half ? 1 : 2;
          });
        }
      }
    }
    if ('revolutionBossSlot' in msg) {
      const reqBoss = parseInt(msg.revolutionBossSlot, 10);
      if (!Number.isNaN(reqBoss)) {
        room.revolutionBossSlot = Math.max(1, Math.min(room.playerCount, reqBoss));
      }
    }
    if ((room.revolutionBossSlot || 1) > room.playerCount) {
      room.revolutionBossSlot = 1;
    }
    if (['hills', 'mountain', 'forest', 'rivers', 'swamps', 'plains'].includes(msg.mapType)) {
      room.mapType = msg.mapType;
    }
    if (['easy', 'medium', 'hard'].includes(msg.aiDifficulty)) room.aiDifficulty = msg.aiDifficulty;
    if ('fillAi' in msg) room.fillAi = Boolean(msg.fillAi);
    if ('teamMode' in msg) room.teamMode = Boolean(msg.teamMode);
    if (msg.randomizeAi) {
      for (let i = 0; i < room.playerCount; i++) {
        const s = room.slots[i];
        if (!s.isHuman) {
          const pick = SOCIETY_IDS[Math.floor(Math.random() * SOCIETY_IDS.length)];
          s.societyId = pick;
          if (!s.customName) s.name = SOCIETY_NAMES[pick];
        }
      }
    }
    p2pBroadcastLobbyState(room);
  }

  function p2pRemoveGuestConn(room, conn) {
    if (!room) return;
    const slotObj = room.slots.find((s) => s.conn === conn);
    if (!slotObj) return;
    const leftSlot = slotObj.slot;
    slotObj.conn = null;
    slotObj.lastRxAt = 0;

    if (room.inGame) {
      slotObj.isHuman = false;
      slotObj.disconnectedInGame = true;
      slotObj.reservedName = slotObj.reservedName || slotObj.name;
      recordEvent('p2p', 'guest_disconnected_ingame', { slot: leftSlot, name: slotObj.name });
      p2pBroadcastGuests(room, { type: 'player_left', slot: leftSlot }, null, false);
      handlers.playerLeft.forEach((fn) => fn(leftSlot));
    } else {
      slotObj.isHuman = false;
      slotObj.ready = false;
      slotObj.customName = false;
      slotObj.reservedName = null;
      slotObj.name = SOCIETY_NAMES[slotObj.societyId] || 'Empire';
      recordEvent('p2p', 'guest_left_lobby', { slot: leftSlot });
      p2pBroadcastLobbyState(room);
    }
  }

  function p2pFindRejoinSlot(room, requestedSlot, cleanName) {
    const activeSlots =
      room.matchConfig && Array.isArray(room.matchConfig.players)
        ? room.matchConfig.players.map((p) => p.slot)
        : room.slots.slice(0, room.playerCount).map((s) => s.slot);
    const activeSet = new Set(activeSlots);
    const lowerName = (cleanName || '').trim().toLowerCase();

    if (requestedSlot && requestedSlot !== room.hostSlot && activeSet.has(requestedSlot)) {
      const s = room.slots[requestedSlot - 1];
      if (s) return s;
    }
    if (lowerName) {
      const byName = room.slots.find(
        (s) =>
          s.slot !== room.hostSlot &&
          activeSet.has(s.slot) &&
          s.disconnectedInGame &&
          (s.reservedName || s.name || '').toLowerCase() === lowerName
      );
      if (byName) return byName;
    }
    const anyDisc = room.slots.find(
      (s) => s.slot !== room.hostSlot && activeSet.has(s.slot) && s.disconnectedInGame
    );
    if (anyDisc) return anyDisc;

    const aiSlot = room.slots.find(
      (s) => s.slot !== room.hostSlot && activeSet.has(s.slot) && !s.isHuman && !s.conn
    );
    return aiSlot || null;
  }

  function p2pBindGuestConnection(room, conn) {
    let assignedSlot = null;
    const localAsm = new Map();

    attachPeerConnectionTelemetry(conn, `guest_${conn.peer ? conn.peer.slice(-6) : 'in'}`);

    const processGuestMsg = (msg) => {
      if (!msg || typeof msg !== 'object' || !p2pHostRoom || p2pHostRoom !== room) return;

      if (assignedSlot !== null) {
        const sObj = room.slots[assignedSlot - 1];
        if (sObj && sObj.conn === conn) sObj.lastRxAt = Date.now();
      }

      if (msg.type === 'ping') {
        p2pSendToConn(conn, { type: 'pong', t: msg.t || Date.now() }, false);
        return;
      }
      if (msg.type === 'pong') {
        if (typeof msg.t === 'number') {
          metrics.rttMs = Math.max(1, Date.now() - msg.t);
        }
        return;
      }

      if (msg.type === 'join_lobby') {
        if (assignedSlot !== null) return;

        // In-Game Rejoin Path
        if (room.inGame) {
          const reqSlot = parseInt(msg.rejoinSlot || 0, 10) || null;
          const cleanName = String(msg.name || '').trim().slice(0, 24);
          const target = p2pFindRejoinSlot(room, reqSlot, cleanName);
          if (!target) {
            p2pSendToConn(conn, { type: 'error', message: 'No open player slot left to rejoin this match.' }, false);
            setTimeout(() => {
              try {
                conn.close();
              } catch (_) {}
            }, 150);
            return;
          }

          if (target.conn && target.conn !== conn) {
            try {
              target.conn.close();
            } catch (_) {}
          }
          assignedSlot = target.slot;
          target.isHuman = true;
          target.ready = true;
          target.disconnectedInGame = false;
          target.conn = conn;
          target.lastRxAt = Date.now();
          if (cleanName && !target.reservedName) {
            target.name = cleanName;
            target.reservedName = cleanName;
          }
          recordEvent('p2p', 'guest_rejoined_ingame', { slot: assignedSlot, name: target.name });

          const serialized = p2pSerializeRoom(room);
          p2pSendToConn(
            conn,
            {
              type: 'lobby_joined',
              code: room.code,
              mySlot: assignedSlot,
              isHost: false,
              rejoin: true,
              lobby: serialized,
            },
            false
          );
          if (room.matchConfig) {
            p2pSendToConn(
              conn,
              {
                type: 'game_start',
                seed: room.matchSeed,
                config: room.matchConfig,
                hostSlot: room.hostSlot,
                rejoin: true,
              },
              false
            );
          }
          handlers.playerRejoined.forEach((fn) => fn(assignedSlot, target.name));
          return;
        }

        // Normal Pre-Game Lobby Join
        const free = room.slots.find((s) => !s.isHuman);
        if (!free) {
          p2pSendToConn(
            conn,
            {
              type: 'error',
              message: `Lobby is full (${MAX_PLAYERS}/${MAX_PLAYERS} players)`,
            },
            false
          );
          setTimeout(() => {
            try {
              conn.close();
            } catch (_) {}
          }, 150);
          return;
        }
        assignedSlot = free.slot;
        free.isHuman = true;
        free.ready = false;
        free.disconnectedInGame = false;
        free.name = String(msg.name || `Player ${assignedSlot}`).trim().slice(0, 24) || `Player ${assignedSlot}`;
        free.reservedName = free.name;
        free.customName = true;
        free.conn = conn;
        free.lastRxAt = Date.now();
        if (room.playerCount < assignedSlot) {
          room.playerCount = assignedSlot;
        }
        recordEvent('p2p', 'guest_joined_lobby', { slot: assignedSlot, name: free.name });
        const serialized = p2pSerializeRoom(room);
        p2pSendToConn(
          conn,
          {
            type: 'lobby_joined',
            code: room.code,
            mySlot: assignedSlot,
            isHost: false,
            lobby: serialized,
          },
          false
        );
        p2pBroadcastLobbyState(room, conn);
        return;
      }

      if (assignedSlot === null) return;

      if (msg.type === 'set_ready') {
        if (room.inGame) return;
        const sObj = room.slots[assignedSlot - 1];
        if (sObj && sObj.slot !== room.hostSlot) {
          sObj.ready = Boolean(msg.ready);
          p2pBroadcastLobbyState(room);
        }
        return;
      }

      if (msg.type === 'leave_lobby') {
        p2pSendToConn(conn, { type: 'lobby_left' }, false);
        p2pRemoveGuestConn(room, conn);
        try {
          conn.close();
        } catch (_) {}
        return;
      }

      if (msg.type === 'update_player') {
        p2pApplyUpdatePlayer(room, assignedSlot, msg);
        return;
      }

      if (msg.type === 'cmd') {
        if (!room.inGame) return;
        handlers.command.forEach((fn) => fn(assignedSlot, msg.action, msg.payload || {}));
        return;
      }
    };

    conn.on('data', (raw) => ingestMaybeChunk(raw, localAsm, processGuestMsg));
    conn.on('close', () => {
      if (p2pHostRoom === room) p2pRemoveGuestConn(room, conn);
    });
    conn.on('error', (err) => {
      recordEvent('err', 'guest_conn_error', { slot: assignedSlot, err: String((err && err.message) || err) });
      if (p2pHostRoom === room) p2pRemoveGuestConn(room, conn);
    });
  }

  async function p2pCreateLobby(hostName, settings) {
    await ensurePeerLib();
    intentionalLeave = false;
    connEpoch += 1;
    stopHeartbeat();
    destroyP2P();
    clearRoomState();
    transport = 'p2p';
    myPlayerName = String(hostName || 'Player 1').trim().slice(0, 24) || 'Player 1';

    const tryCreate = (attempt) =>
      new Promise((resolve, reject) => {
        const code = generateRoomCode();
        const peerId = PEER_PREFIX + code;
        let settled = false;
        const p = new window.Peer(peerId, {
          debug: 0,
          config: PEER_RTC_CONFIG,
        });

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            p.destroy();
          } catch (_) {}
          reject(new Error('Could not reach P2P signaling server. Check your internet connection.'));
        }, 12000);

        p.on('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          peer = p;
          p2pHostRoom = createP2PRoomObject(code, myPlayerName, settings);
          roomCode = code;
          mySlot = 1;
          isHost = true;
          inGame = false;
          lobby = p2pSerializeRoom(p2pHostRoom);
          saveSession();
          recordEvent('p2p', 'host_lobby_created', { code });
          startHeartbeat();
          startDirectoryAnnounce();

          p.on('disconnected', () => {
            recordEvent('sig', 'host_peer_disconnected');
            if (peer === p && !p.destroyed && !intentionalLeave) {
              setTimeout(() => {
                if (peer === p && !p.destroyed && p.disconnected) {
                  try {
                    p.reconnect();
                  } catch (_) {}
                }
              }, 1200);
            }
          });

          p.on('connection', (conn) => {
            if (!p2pHostRoom) return;
            p2pBindGuestConnection(p2pHostRoom, conn);
          });

          handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
          resolve({ code: roomCode, mySlot, isHost, lobby });
        });

        p.on('error', (err) => {
          if (settled) {
            if (err && err.type === 'peer-unavailable') {
              const missingId = extractUnavailablePeerId(err);
              if (missingId) notifyPeerUnavailable(missingId);
              return;
            }
            recordEvent('err', 'host_peer_error', { type: err && err.type, msg: err && err.message });
            return;
          }
          recordEvent('err', 'host_peer_error', { type: err && err.type, msg: err && err.message });
          settled = true;
          clearTimeout(timer);
          try {
            p.destroy();
          } catch (_) {}
          if (err && err.type === 'unavailable-id' && attempt < 4) {
            tryCreate(attempt + 1).then(resolve, reject);
            return;
          }
          reject(new Error((err && err.message) || 'Could not create P2P multiplayer lobby.'));
        });
      });

    return tryCreate(0);
  }

  async function p2pJoinLobby(cleanCode, playerName, rejoinSlot) {
    await ensurePeerLib();
    intentionalLeave = false;
    const isAutoRejoin = Boolean(rejoinSlot && inGame);
    const myEpoch = ++connEpoch;
    guestChunkAsm.clear();

    if (!isAutoRejoin) {
      stopHeartbeat();
      destroyP2P();
      clearRoomState();
    } else {
      if (p2pHostConn) {
        try {
          p2pHostConn.close();
        } catch (_) {}
        p2pHostConn = null;
      }
      if (peer) {
        try {
          peer.destroy();
        } catch (_) {}
        peer = null;
      }
    }
    transport = 'p2p';
    myPlayerName = String(playerName || myPlayerName || '').trim().slice(0, 24);
    recordEvent('p2p', isAutoRejoin ? 'guest_rejoin_dial' : 'guest_join_dial', { code: cleanCode, rejoinSlot });

    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingJoinResolve = null;
        pendingJoinReject = null;
        if (!isAutoRejoin && myEpoch === connEpoch) {
          destroyP2P();
          clearRoomState();
        }
        reject(new Error(msg));
      };

      const p = new window.Peer(undefined, {
        debug: 0,
        config: PEER_RTC_CONFIG,
      });
      peer = p;

      const timer = setTimeout(() => {
        recordEvent('err', 'guest_join_timeout', { code: cleanCode, ice: metrics.iceState });
        fail(`Lobby '${cleanCode}' not found or host is unreachable. Check the code and try again.`);
      }, 10500);

      p.on('open', () => {
        if (settled || myEpoch !== connEpoch) return;
        const conn = p.connect(PEER_PREFIX + cleanCode, {
          reliable: true,
          serialization: 'json',
        });
        p2pHostConn = conn;
        attachPeerConnectionTelemetry(conn, `host_${cleanCode}`);

        conn.on('open', () => {
          if (settled || myEpoch !== connEpoch) return;
          attachPeerConnectionTelemetry(conn, `host_${cleanCode}`);
          lastHostRxAt = Date.now();
          pendingJoinResolve = (data) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            saveSession();
            startHeartbeat();
            resolve(data);
          };
          pendingJoinReject = (err) => {
            fail((err && err.message) || 'Could not join lobby.');
          };
          p2pSendToConn(
            conn,
            {
              type: 'join_lobby',
              code: cleanCode,
              name: myPlayerName,
              rejoinSlot: rejoinSlot || null,
            },
            false
          );
        });

        conn.on('data', (raw) => {
          if (myEpoch !== connEpoch) return;
          lastHostRxAt = Date.now();
          ingestMaybeChunk(raw, guestChunkAsm, (msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'ping') {
              p2pSendToConn(conn, { type: 'pong', t: msg.t || Date.now() }, false);
              return;
            }
            if (msg.type === 'pong') {
              if (typeof msg.t === 'number') {
                metrics.rttMs = Math.max(1, Date.now() - msg.t);
                emitDiagnostics();
              }
              return;
            }
            handleMessage(msg);
          });
        });

        conn.on('close', () => {
          if (myEpoch !== connEpoch) return;
          recordEvent('p2p', 'guest_host_conn_closed', { settled, inGame, ice: metrics.iceState });
          if (!settled) {
            fail(`Lobby '${cleanCode}' closed or rejected connection.`);
            return;
          }
          if (intentionalLeave || conn !== p2pHostConn) return;
          if (inGame && !isHost) {
            triggerGuestAutoReconnect('Connection to host interrupted.');
          } else if (roomCode && !reconnecting) {
            stopHeartbeat();
            destroyP2P();
            clearRoomState();
            handlers.lobbyLeft.forEach((fn) => fn('Host closed the lobby.'));
          }
        });

        conn.on('error', (err) => {
          if (myEpoch !== connEpoch) return;
          recordEvent('err', 'guest_host_conn_error', { err: String((err && err.message) || err) });
          if (!settled) {
            fail(`Could not connect to lobby '${cleanCode}'.`);
          } else if (!intentionalLeave && inGame && !isHost && conn === p2pHostConn) {
            triggerGuestAutoReconnect('Connection error.');
          }
        });
      });

      p.on('error', (err) => {
        if (myEpoch !== connEpoch) return;
        recordEvent('err', 'guest_peer_error', { type: err && err.type, msg: err && err.message });
        if (!settled) {
          if (err && err.type === 'peer-unavailable') {
            fail(`Lobby '${cleanCode}' not found. Check the code and try again.`);
          } else {
            fail((err && err.message) || 'Could not connect to multiplayer signaling server.');
          }
        }
      });
    });
  }

  // =========================================================================
  // Cloud WSS Relay Room Engine (MQTT 3.1.1 over WSS — 100% Cross-Device!)
  // =========================================================================

  function createRelayGuestConn(cid) {
    const dataFns = new Set();
    const closeFns = new Set();
    const c = {
      open: true,
      isRelay: true,
      cid,
      peer: cid,
      on(ev, fn) {
        if (ev === 'data') dataFns.add(fn);
        else if (ev === 'close') closeFns.add(fn);
      },
      _emitData(raw) {
        dataFns.forEach((fn) => {
          try {
            fn(raw);
          } catch (_) {}
        });
      },
      close() {
        if (!c.open) return;
        c.open = false;
        relayGuestConns.delete(cid);
        closeFns.forEach((fn) => {
          try {
            fn();
          } catch (_) {}
        });
      },
    };
    return c;
  }

  async function relayCreateLobby(hostName, settings) {
    if (!window.AOE_MQTT_WSS) throw new Error('Cloud multiplayer relay module not loaded.');
    intentionalLeave = false;
    const myEpoch = ++connEpoch;
    stopHeartbeat();
    destroyP2P(false);
    destroyRelay(false);
    clearRoomState();
    transport = 'relay';
    myPlayerName = String(hostName || 'Player 1').trim().slice(0, 24) || 'Player 1';

    const code = generateRoomCode();
    const hostCid = `aoeh_${code}_${Math.random().toString(36).slice(2, 8)}`;
    const roomTopic = `${RELAY_PREFIX}/rooms/${code}`;
    const toHostTopic = `${RELAY_PREFIX}/r/${code}/h`;
    const scanReqTopic = `${RELAY_PREFIX}/scan_req`;

    setDirectoryStatus('registering');
    const client = await window.AOE_MQTT_WSS.connect({
      clientId: hostCid,
      willTopic: roomTopic,
      willPayload: '',
      willRetain: true,
      timeoutMs: 5500,
    });

    if (myEpoch !== connEpoch) {
      client.close(true);
      throw new Error('Lobby creation cancelled.');
    }

    relayClient = client;
    relayBrokerUrl = client.url;
    relayClientId = hostCid;
    p2pHostRoom = createP2PRoomObject(code, myPlayerName, settings);
    roomCode = code;
    mySlot = 1;
    isHost = true;
    inGame = false;
    lobby = p2pSerializeRoom(p2pHostRoom);
    metrics.candidateType = 'wss-relay';
    metrics.iceState = 'connected';
    metrics.connState = 'connected';

    const attachHostClient = (cObj) => {
      cObj.onMessage((topic, text) => {
        if (myEpoch !== connEpoch || !p2pHostRoom || !text) return;
        // Answer live cross-device Active Host scans immediately (<60ms)!
        if (topic === scanReqTopic) {
          try {
            const req = JSON.parse(text);
            if (req && req.sid && cObj.isOpen()) {
              const sum = getMyRoomSummary();
              if (sum) {
                sum.transport = 'relay';
                sum.broker = relayBrokerUrl || cObj.url;
                cObj.publish(`${RELAY_PREFIX}/scan_res/${req.sid}`, JSON.stringify(sum), false);
              }
            }
          } catch (_) {}
          return;
        }
        if (topic !== toHostTopic) return;
        let env = null;
        try {
          env = JSON.parse(text);
        } catch (_) {
          return;
        }
        if (!env || !env.cid || !env.msg) return;
        let gConn = relayGuestConns.get(env.cid);
        if (!gConn) {
          gConn = createRelayGuestConn(env.cid);
          relayGuestConns.set(env.cid, gConn);
          p2pBindGuestConnection(p2pHostRoom, gConn);
        }
        gConn._emitData(env.msg);
      });

      cObj.onClose(() => {
        if (myEpoch !== connEpoch || intentionalLeave || !isHost || !p2pHostRoom) return;
        recordEvent('relay', 'host_relay_closed_reconnecting');
        setDirectoryStatus('registering');
        relayReconnectTimer = setTimeout(async () => {
          if (myEpoch !== connEpoch || intentionalLeave || !isHost || !p2pHostRoom) return;
          try {
            const nextClient = await window.AOE_MQTT_WSS.connect({
              preferredUrl: relayBrokerUrl,
              clientId: `aoeh_${code}_${Math.random().toString(36).slice(2, 8)}`,
              willTopic: roomTopic,
              willPayload: '',
              willRetain: true,
              timeoutMs: 6000,
            });
            if (myEpoch !== connEpoch || intentionalLeave || !p2pHostRoom) {
              nextClient.close(true);
              return;
            }
            relayClient = nextClient;
            relayBrokerUrl = nextClient.url;
            attachHostClient(nextClient);
            await nextClient.subscribe([toHostTopic, scanReqTopic], 3000);
            publishRelayRoomListing();
            setDirectoryStatus('ready');
            recordEvent('relay', 'host_relay_reconnected', { url: nextClient.url });
          } catch (_) {}
        }, 1500);
      });
    };

    attachHostClient(client);
    await client.subscribe([toHostTopic, scanReqTopic], 3000);
    saveSession();
    publishRelayRoomListing();
    setDirectoryStatus('ready');
    recordEvent('relay', 'host_lobby_created', { code, url: client.url });
    startHeartbeat();

    relayKeepAliveWorker = createWorkerInterval(20000, () => {
      if (myEpoch !== connEpoch || !isHost || !p2pHostRoom || transport !== 'relay') return;
      publishRelayRoomListing();
    });

    handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
    return { code: roomCode, mySlot, isHost, lobby };
  }

  async function relayJoinLobby(cleanCode, playerName, rejoinSlot) {
    if (!window.AOE_MQTT_WSS) throw new Error('Cloud multiplayer relay module not loaded.');
    intentionalLeave = false;
    const isAutoRejoin = Boolean(rejoinSlot && inGame);
    const myEpoch = ++connEpoch;
    guestChunkAsm.clear();

    if (!isAutoRejoin) {
      stopHeartbeat();
      destroyP2P(false);
      destroyRelay(false);
      clearRoomState();
    } else if (relayClient) {
      try {
        relayClient.close(false);
      } catch (_) {}
      relayClient = null;
    }

    transport = 'relay';
    myPlayerName = String(playerName || myPlayerName || '').trim().slice(0, 24);
    const preferred = discoveredBrokerByCode.get(cleanCode) || null;
    const brokersToTry = [];
    if (preferred) brokersToTry.push(preferred);
    (window.AOE_MQTT_WSS.BROKERS || []).forEach((u) => {
      if (!brokersToTry.includes(u)) brokersToTry.push(u);
    });

    const attemptOnBroker = async (brokerUrl, waitMs) => {
      const myCid = `aoeg_${Math.random().toString(36).slice(2, 10)}`;
      const toHostTopic = `${RELAY_PREFIX}/r/${cleanCode}/h`;
      const bcastTopic = `${RELAY_PREFIX}/r/${cleanCode}/b`;
      const directTopic = `${RELAY_PREFIX}/r/${cleanCode}/g/${myCid}`;

      const client = await window.AOE_MQTT_WSS.connectOne(brokerUrl, {
        clientId: myCid,
        timeoutMs: 5500,
      });

      if (myEpoch !== connEpoch) {
        client.close(true);
        throw new Error('Join cancelled.');
      }

      relayClient = client;
      relayBrokerUrl = client.url;
      relayClientId = myCid;
      metrics.candidateType = 'wss-relay';
      metrics.iceState = 'connected';
      metrics.connState = 'connected';

      return new Promise((resolve, reject) => {
        let settled = false;
        let retryTimer = null;
        const fail = (msg) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearTimeout(retryTimer);
          pendingJoinResolve = null;
          pendingJoinReject = null;
          if (relayClient === client) {
            try {
              client.close(true);
            } catch (_) {}
            relayClient = null;
          }
          reject(new Error(msg));
        };

        const timer = setTimeout(() => {
          fail(`Lobby '${cleanCode}' not found or host is offline. Check the code and try again.`);
        }, waitMs);

        pendingJoinResolve = (data) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearTimeout(retryTimer);
          discoveredBrokerByCode.set(cleanCode, brokerUrl);
          saveSession();
          startHeartbeat();
          recordEvent('relay', isAutoRejoin ? 'guest_rejoined' : 'guest_joined', { code: cleanCode, url: brokerUrl });
          resolve(data);
        };

        pendingJoinReject = (err) => {
          fail((err && err.message) || 'Could not join lobby.');
        };

        client.onMessage((topic, text) => {
          if (myEpoch !== connEpoch || !text) return;
          if (topic !== bcastTopic && topic !== directTopic) return;
          lastHostRxAt = Date.now();
          let raw = null;
          try {
            raw = JSON.parse(text);
          } catch (_) {
            return;
          }
          ingestMaybeChunk(raw, guestChunkAsm, (msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'ping') {
              relayPublishJson(toHostTopic, { type: 'pong', t: msg.t || Date.now() }, false, myCid);
              return;
            }
            if (msg.type === 'pong') {
              if (typeof msg.t === 'number') {
                metrics.rttMs = Math.max(1, Date.now() - msg.t);
                emitDiagnostics();
              }
              return;
            }
            handleMessage(msg);
          });
        });

        client.onClose(() => {
          if (myEpoch !== connEpoch) return;
          if (!settled) {
            fail(`Connection to lobby '${cleanCode}' closed.`);
            return;
          }
          if (intentionalLeave || client !== relayClient) return;
          if (inGame && !isHost) {
            triggerGuestAutoReconnect('Connection to cloud relay interrupted.');
          } else if (roomCode && !reconnecting) {
            stopHeartbeat();
            destroyRelay(false);
            clearRoomState();
            handlers.lobbyLeft.forEach((fn) => fn('Connection to lobby closed.'));
          }
        });

        client
          .subscribe([bcastTopic, directTopic], 3000)
          .then((ok) => {
            if (settled || myEpoch !== connEpoch) return;
            if (!ok) {
              fail('Could not subscribe to lobby channel.');
              return;
            }
            const sendJoin = () => {
              if (settled || myEpoch !== connEpoch || !client.isOpen()) return;
              relayPublishJson(
                toHostTopic,
                {
                  type: 'join_lobby',
                  code: cleanCode,
                  name: myPlayerName,
                  rejoinSlot: rejoinSlot || null,
                },
                false,
                myCid
              );
            };
            sendJoin();
            retryTimer = setTimeout(sendJoin, 2200);
          })
          .catch(() => fail('Could not subscribe to lobby channel.'));
      });
    };

    let lastErr = null;
    for (let i = 0; i < brokersToTry.length; i++) {
      try {
        return await attemptOnBroker(brokersToTry[i], i === 0 ? 5500 : 5000);
      } catch (err) {
        lastErr = err;
        // If Host explicitly rejected (e.g., Lobby is full), do not retry other brokers
        if (err && /full|rejoin|rejected/i.test(String(err.message || ''))) break;
      }
    }
    if (!isAutoRejoin && myEpoch === connEpoch) {
      destroyRelay(false);
      clearRoomState();
    }
    throw lastErr || new Error(`Lobby '${cleanCode}' not found. Check the code and try again.`);
  }

  // =========================================================================
  // Shared Message Handler & Public API
  // =========================================================================

  function sendRaw(obj) {
    if (transport === 'relay') {
      if (isHost && p2pHostRoom) return true;
      if (!roomCode || !relayClientId) return false;
      return relayPublishJson(`${RELAY_PREFIX}/r/${roomCode}/h`, obj, false, relayClientId);
    }
    if (transport === 'p2p') {
      if (isHost && p2pHostRoom) return true;
      return p2pSendToConn(p2pHostConn, obj, false);
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch (_) {
      return false;
    }
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'pong':
      case 'ping':
        return;

      case 'lobby_joined': {
        roomCode = msg.code;
        mySlot = msg.mySlot || 1;
        isHost = Boolean(msg.isHost);
        lobby = msg.lobby || null;
        inGame = Boolean(lobby && lobby.inGame);
        saveSession();
        if (isHost && transport === 'ws') {
          startDirectoryAnnounce();
        }
        recordEvent('room', msg.rejoin ? 'rejoined_match' : 'joined_lobby', { slot: mySlot, isHost });
        if (pendingJoinResolve) {
          const res = pendingJoinResolve;
          pendingJoinResolve = null;
          pendingJoinReject = null;
          res({ code: roomCode, mySlot, isHost, lobby, rejoin: Boolean(msg.rejoin) });
        }
        if (!msg.rejoin) {
          handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
        }
        return;
      }

      case 'lobby_state': {
        lobby = msg.lobby || null;
        if (lobby) {
          roomCode = lobby.code;
          isHost = lobby.hostSlot === mySlot;
          inGame = Boolean(lobby.inGame);
          if (isHost && transport === 'ws') scheduleDirectoryRefresh();
        }
        handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
        return;
      }

      case 'lobby_left': {
        stopHeartbeat();
        stopDirectoryAnnounce(false);
        clearRoomState();
        clearSavedSession();
        handlers.lobbyLeft.forEach((fn) => fn());
        return;
      }

      case 'game_start': {
        inGame = true;
        if (lobby) lobby.inGame = true;
        saveSession();
        recordEvent('room', msg.rejoin ? 'game_resumed' : 'game_started', { mySlot, isHost });
        handlers.gameStart.forEach((fn) =>
          fn({
            seed: msg.seed,
            config: msg.config,
            mySlot,
            isHost: msg.hostSlot === mySlot,
            code: roomCode,
            rejoin: Boolean(msg.rejoin),
          })
        );
        return;
      }

      case 'cmd': {
        handlers.command.forEach((fn) => fn(msg.senderSlot, msg.action, msg.payload || {}));
        return;
      }

      case 'state': {
        handlers.state.forEach((fn) => fn(msg.snapshot));
        return;
      }

      case 'player_left': {
        handlers.playerLeft.forEach((fn) => fn(msg.slot));
        return;
      }

      case 'player_rejoined': {
        handlers.playerRejoined.forEach((fn) => fn(msg.slot, msg.name));
        return;
      }

      case 'host_disconnected': {
        recordEvent('room', 'host_disconnected', { msg: msg.message });
        stopHeartbeat();
        if (transport === 'relay') destroyRelay(false);
        if (transport === 'p2p') destroyP2P(false);
        clearRoomState();
        clearSavedSession();
        handlers.hostDisconnected.forEach((fn) => fn(msg.message || 'The host left the match.'));
        return;
      }

      case 'error': {
        const message = msg.message || 'Multiplayer error.';
        recordEvent('err', 'server_error', { message });
        if (pendingJoinReject) {
          const rej = pendingJoinReject;
          pendingJoinResolve = null;
          pendingJoinReject = null;
          rej(new Error(message));
        }
        handlers.error.forEach((fn) => fn(message));
        return;
      }
    }
  }

  async function ensureTransport() {
    const forced = (getQueryParam('transport') || '').toLowerCase();
    if (forced === 'p2p') {
      transport = 'p2p';
      return 'p2p';
    }
    if (forced === 'relay') {
      transport = window.AOE_MQTT_WSS ? 'relay' : 'p2p';
      return transport;
    }
    if (isStaticHost()) {
      transport = window.AOE_MQTT_WSS ? 'relay' : 'p2p';
      return transport;
    }
    try {
      await connectWs(2400);
      return 'ws';
    } catch (_) {
      transport = window.AOE_MQTT_WSS ? 'relay' : 'p2p';
      return transport;
    }
  }

  async function connect() {
    const mode = await ensureTransport();
    if (mode === 'p2p') {
      await ensurePeerLib();
    }
  }

  async function createLobby(hostName, settings) {
    const mode = await ensureTransport();
    if (mode === 'relay') {
      try {
        return await relayCreateLobby(hostName, settings);
      } catch (err) {
        recordEvent('warn', 'relay_create_fallback_p2p', { err: String((err && err.message) || err) });
        return p2pCreateLobby(hostName, settings);
      }
    }
    if (mode === 'p2p') {
      return p2pCreateLobby(hostName, settings);
    }
    intentionalLeave = false;
    myPlayerName = String(hostName || 'Player 1').trim().slice(0, 24) || 'Player 1';
    return new Promise((resolve, reject) => {
      pendingJoinResolve = resolve;
      pendingJoinReject = reject;
      sendRaw({
        type: 'create_lobby',
        name: myPlayerName,
        settings: settings || {},
      });
    });
  }

  async function joinLobby(code, playerName, rejoinSlot) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Please enter a lobby code.');
    }
    let resolvedSlot = rejoinSlot || null;
    if (!resolvedSlot) {
      const saved = getSavedSession();
      if (saved && saved.code === cleanCode && !saved.isHost && saved.slot) {
        resolvedSlot = saved.slot;
      }
    }
    const mode = await ensureTransport();
    if (mode === 'relay') {
      return relayJoinLobby(cleanCode, playerName, resolvedSlot);
    }
    if (mode === 'p2p') {
      return p2pJoinLobby(cleanCode, playerName, resolvedSlot);
    }
    intentionalLeave = false;
    myPlayerName = String(playerName || myPlayerName || '').trim().slice(0, 24);
    return new Promise((resolve, reject) => {
      pendingJoinResolve = resolve;
      pendingJoinReject = reject;
      sendRaw({
        type: 'join_lobby',
        code: cleanCode,
        name: myPlayerName,
        rejoinSlot: resolvedSlot,
      });
    });
  }

  async function rejoinMatch(code, slot, playerName) {
    return joinLobby(code, playerName, slot);
  }

  function leaveLobby() {
    intentionalLeave = true;
    connEpoch += 1;
    recordEvent('room', 'intentional_leave');
    stopHeartbeat();
    cancelReconnectLoop();
    clearSavedSession();
    if (transport === 'relay') {
      if (isHost && p2pHostRoom) {
        p2pBroadcastGuests(
          p2pHostRoom,
          {
            type: 'host_disconnected',
            message: 'The host left the lobby.',
          },
          null,
          false
        );
      } else if (roomCode && relayClient && relayClient.isOpen() && relayClientId) {
        relayPublishJson(`${RELAY_PREFIX}/r/${roomCode}/h`, { type: 'leave_lobby' }, false, relayClientId);
      }
      destroyRelay(isHost && Boolean(p2pHostRoom));
      clearRoomState();
      return;
    }
    if (transport === 'p2p') {
      if (isHost && p2pHostRoom) {
        p2pBroadcastGuests(
          p2pHostRoom,
          {
            type: 'host_disconnected',
            message: 'The host left the lobby.',
          },
          null,
          false
        );
      } else if (p2pHostConn && p2pHostConn.open) {
        p2pSendToConn(p2pHostConn, { type: 'leave_lobby' }, false);
      }
      destroyP2P(isHost && Boolean(p2pHostRoom));
      clearRoomState();
      return;
    }
    stopDirectoryAnnounce(false);
    if (ws && ws.readyState === WebSocket.OPEN && roomCode) {
      sendRaw({ type: 'leave_lobby' });
    }
    clearRoomState();
  }

  function isLocalAuthoritativeHost() {
    return (transport === 'p2p' || transport === 'relay') && isHost && Boolean(p2pHostRoom);
  }

  function setReady(isReady) {
    const val = Boolean(isReady);
    if (isLocalAuthoritativeHost()) return;
    sendRaw({ type: 'set_ready', ready: val });
  }

  function updatePlayer(slot, patch) {
    const payload = Object.assign({ type: 'update_player', slot }, patch || {});
    if (slot === mySlot && patch && patch.name) {
      myPlayerName = String(patch.name).trim().slice(0, 24);
      saveSession();
    }
    if (isLocalAuthoritativeHost()) {
      p2pApplyUpdatePlayer(p2pHostRoom, mySlot, payload);
      return;
    }
    sendRaw(payload);
  }

  function updateSettings(patch) {
    const payload = Object.assign({ type: 'update_settings' }, patch || {});
    if (isLocalAuthoritativeHost()) {
      p2pApplyUpdateSettings(p2pHostRoom, payload);
      return;
    }
    sendRaw(payload);
  }

  function startMatch(seed, config) {
    if (isLocalAuthoritativeHost()) {
      if (p2pHostRoom.inGame) return false;
      if (!p2pAllHumansReady(p2pHostRoom)) {
        handlers.error.forEach((fn) => fn("Waiting for all players to click I'm Ready."));
        return false;
      }
      p2pHostRoom.inGame = true;
      p2pHostRoom.matchSeed = seed;
      p2pHostRoom.matchConfig = config;
      inGame = true;
      if (lobby) lobby.inGame = true;
      const startMsg = {
        type: 'game_start',
        seed,
        config,
        hostSlot: p2pHostRoom.hostSlot,
      };
      p2pBroadcastGuests(p2pHostRoom, startMsg, null, false);
      scheduleDirectoryRefresh();
      handleMessage(startMsg);
      return true;
    }
    sendRaw({ type: 'start_match', seed, config });
    return true;
  }

  function sendCommand(action, payload) {
    if (isLocalAuthoritativeHost()) {
      if (!p2pHostRoom.inGame) return false;
      handlers.command.forEach((fn) => fn(mySlot, action, payload || {}));
      return true;
    }
    return sendRaw({ type: 'cmd', action, payload: payload || {} });
  }

  function sendState(snapshot) {
    if (isLocalAuthoritativeHost()) {
      if (!p2pHostRoom.inGame) return false;
      p2pBroadcastGuests(p2pHostRoom, { type: 'state', snapshot }, null, true);
      return true;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      const raw = JSON.stringify({ type: 'state', snapshot });
      metrics.lastSnapBytes = raw.length;
      if (raw.length > metrics.maxSnapBytes) metrics.maxSnapBytes = raw.length;
      try {
        ws.send(raw);
        return true;
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function sendStateToSlot(targetSlot, snapshot) {
    if (isLocalAuthoritativeHost()) {
      const s = p2pHostRoom.slots[targetSlot - 1];
      if (s && s.conn && s.conn.open) {
        return p2pSendToConn(s.conn, { type: 'state', snapshot }, false);
      }
      return false;
    }
    return sendRaw({ type: 'state_target', targetSlot, snapshot });
  }

  function getDiagnostics() {
    return {
      matchTime: getMatchTimeStr(),
      transport: transport || (isStaticHost() ? (window.AOE_MQTT_WSS ? 'relay' : 'p2p') : 'ws'),
      role: isHost ? 'host' : roomCode ? 'guest' : 'idle',
      roomCode,
      mySlot,
      connected:
        transport === 'relay'
          ? Boolean(relayClient && relayClient.isOpen())
          : transport === 'p2p'
          ? Boolean(peer && !peer.destroyed && (isHost || (p2pHostConn && p2pHostConn.open)))
          : Boolean(ws && ws.readyState === WebSocket.OPEN),
      reconnecting,
      rttMs: metrics.rttMs,
      iceState: metrics.iceState,
      connState: metrics.connState,
      sigState: metrics.sigState,
      candidateType: metrics.candidateType,
      maxMessageSize: metrics.maxMessageSize,
      bufferedAmount: metrics.bufferedAmount,
      lastSnapBytes: metrics.lastSnapBytes,
      maxSnapBytes: metrics.maxSnapBytes,
      maxChunkBytes: metrics.maxChunkBytes,
      chunksSent: metrics.chunksSent,
      chunksRecv: metrics.chunksRecv,
      droppedStateFrames: metrics.droppedStateFrames,
      reconnectCount: metrics.reconnectCount,
      bytesSentPerSec: metrics.bytesSentPerSec,
      bytesRecvPerSec: metrics.bytesRecvPerSec,
      logCount: flightLog.length,
    };
  }

  function exportLogJson() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        pageUrl: window.location.href,
        diagnostics: getDiagnostics(),
        events: flightLog.slice(-MAX_FLIGHT_EVENTS),
      },
      null,
      2
    );
  }

  function clearFlightLog() {
    flightLog = [];
    try {
      localStorage.removeItem(FLIGHT_LOG_KEY);
    } catch (_) {}
    emitDiagnostics();
  }

  function getRecentLogs(limit) {
    return flightLog.slice(-(limit || 80));
  }

  function setMatchTimeProvider(fn) {
    if (typeof fn === 'function') matchTimeProvider = fn;
  }

  function _debugDropGuestConn() {
    if (transport === 'p2p' && !isHost && p2pHostConn) {
      try {
        p2pHostConn.close();
      } catch (_) {}
    } else if (transport === 'ws' && !isHost && ws) {
      try {
        ws.close();
      } catch (_) {}
    }
  }

  // Record visibility & browser online/offline transitions in the flight recorder
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastVisibleAt = Date.now();
    if (roomCode || inGame) {
      recordEvent('env', document.hidden ? 'tab_hidden' : 'tab_visible');
    }
  });
  window.addEventListener('online', () => {
    if (roomCode || inGame) recordEvent('env', 'network_online');
  });
  window.addEventListener('offline', () => {
    if (roomCode || inGame) recordEvent('env', 'network_offline');
  });

  // Cleanly release Relay retained room, PeerJS hub ID & local room cache on tab close/reload!
  function cleanupOnPageExit() {
    const oldCode = roomCode || (p2pHostRoom && p2pHostRoom.code) || null;
    if (oldCode) removeLocalRoomCache(oldCode);
    if (relayClient && isHost && oldCode && relayClient.isOpen()) {
      try {
        relayClient.publish(`${RELAY_PREFIX}/rooms/${oldCode}`, '', true);
        relayClient.close(true);
      } catch (_) {}
    }
    if (dirHubPeer) {
      try {
        dirHubPeer.destroy();
      } catch (_) {}
      dirHubPeer = null;
    }
    if (peer && isHost) {
      try {
        peer.destroy();
      } catch (_) {}
      peer = null;
    }
  }
  window.addEventListener('pagehide', cleanupOnPageExit);
  window.addEventListener('beforeunload', cleanupOnPageExit);

  function on(eventName, fn) {
    if (handlers[eventName]) {
      handlers[eventName].add(fn);
      return () => handlers[eventName].delete(fn);
    }
    return () => {};
  }

  return {
    connect,
    createLobby,
    joinLobby,
    rejoinMatch,
    leaveLobby,
    discoverLobbies,
    setReady,
    updatePlayer,
    updateSettings,
    startMatch,
    sendCommand,
    sendState,
    sendStateToSlot,
    getSavedSession,
    getDiagnostics,
    getRecentLogs,
    exportLogJson,
    clearFlightLog,
    setMatchTimeProvider,
    on,
    _debugDropGuestConn,
    getTransport: () => transport || (isStaticHost() ? (window.AOE_MQTT_WSS ? 'relay' : 'p2p') : 'ws'),
    getDirectoryStatus: () => dirStatus,
    getDirectoryHubId: () => dirHubId || relayBrokerUrl,
    isReconnecting: () => reconnecting,
    isConnected: () =>
      transport === 'relay'
        ? Boolean(relayClient && relayClient.isOpen())
        : transport === 'p2p'
        ? Boolean(peer && !peer.destroyed && (isHost || (p2pHostConn && p2pHostConn.open)))
        : Boolean(ws && ws.readyState === WebSocket.OPEN),
    isInLobby: () => Boolean(roomCode),
    isHost: () => isHost,
    getMySlot: () => mySlot,
    getRoomCode: () => roomCode,
    getLobby: () => lobby,
  };
})();
