/**
 * Resilient Dual-Transport Multiplayer Client for Age of Empires 2.5D Remastered.
 * - Uses native WebSocket (/ws) when served by server.py (localhost, LAN, Tunnel, Render).
 * - Automatically switches to Serverless WebRTC P2P (PeerJS DataChannel) on static hosts
 *   such as GitHub Pages (*.github.io) or whenever /ws is unavailable.
 * - Anti-lag & anti-freeze protections:
 *   1. Per-guest WebRTC DataChannel backpressure gate (skips replaceable state frames when bufferedAmount > 64KB).
 *   2. Host PeerJS signaling auto-reconnect so the room code never expires mid-match.
 *   3. 3s P2P ping/pong keepalive + 7.5s silent-freeze detector.
 *   4. Seamless in-game rejoin (automatic background reconnect AND manual re-enter room code).
 */
window.AOE_NET = (function () {
  const MAX_PLAYERS = 10;
  const PEER_PREFIX = 'aoe25d-room-';
  const SESSION_KEY = 'aoe_mp_session_v1';
  const MAX_DC_BUFFERED_BYTES = 65536; // 64 KB backpressure threshold per guest
  const P2P_HEARTBEAT_MS = 3000;
  const FREEZE_TIMEOUT_MS = 7500;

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
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ];

  let transport = null; // 'ws' | 'p2p'
  let ws = null;
  let connectPromise = null;
  let pingTimer = null;
  let signalingGuardTimer = null;
  let lastHostRxAt = 0;

  // P2P (PeerJS) state
  let peer = null;
  let p2pHostRoom = null; // Host-side authoritative room state
  let p2pHostConn = null; // Guest-side DataConnection to host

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
    error: new Set(),
    lobbyLeft: new Set(),
  };

  function getQueryParam(key) {
    try {
      return new URLSearchParams(window.location.search).get(key);
    } catch (_) {
      return null;
    }
  }

  function isStaticHost() {
    const forced = (getQueryParam('transport') || '').toLowerCase();
    if (forced === 'p2p') return true;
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
    cancelReconnectLoop();
  }

  function generateRoomCode() {
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return out;
  }

  function stopHeartbeat() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (signalingGuardTimer) {
      clearInterval(signalingGuardTimer);
      signalingGuardTimer = null;
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    lastHostRxAt = Date.now();

    pingTimer = setInterval(() => {
      if (transport === 'ws') {
        if (ws && ws.readyState === WebSocket.OPEN) {
          sendRaw({ type: 'ping', t: Date.now() });
        }
        if (inGame && !isHost && !reconnecting && !intentionalLeave && lastHostRxAt > 0) {
          if (Date.now() - lastHostRxAt > FREEZE_TIMEOUT_MS + 3000) {
            triggerGuestAutoReconnect('Connection stalled');
          }
        }
        return;
      }

      if (transport === 'p2p') {
        if (isHost && p2pHostRoom) {
          // Ping guests so NAT bindings & DataChannels stay warm
          const now = Date.now();
          for (const s of p2pHostRoom.slots) {
            if (s.conn && s.conn.open) {
              if (s.lastRxAt && now - s.lastRxAt > 18000) {
                // Reap zombie dead guest channel so they can cleanly reconnect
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
          if (p2pHostConn && p2pHostConn.open) {
            p2pSendToConn(p2pHostConn, { type: 'ping', t: Date.now() }, false);
            // Detect silent WebRTC freeze when Host stops arriving for > 7.5s
            if (inGame && lastHostRxAt > 0 && Date.now() - lastHostRxAt > FREEZE_TIMEOUT_MS) {
              triggerGuestAutoReconnect('Connection timed out');
            }
          } else if (inGame) {
            triggerGuestAutoReconnect('Connection lost');
          }
        }
      }
    }, P2P_HEARTBEAT_MS);

    // Host signaling watchdog: ensures the Host room code stays reachable on PeerJS server for rejoins!
    if (transport === 'p2p' && isHost) {
      signalingGuardTimer = setInterval(() => {
        if (peer && !peer.destroyed && peer.disconnected) {
          try {
            peer.reconnect();
          } catch (_) {}
        }
      }, 15000);
    }
  }

  function destroyP2P() {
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
      s.src = 'js/vendor/peerjs.min.js?v=36';
      s.onload = () => {
        if (typeof window.Peer === 'function') resolve();
        else reject(new Error('Multiplayer P2P library failed to initialize.'));
      };
      s.onerror = () => reject(new Error('Could not load multiplayer P2P library.'));
      document.head.appendChild(s);
    });
  }

  // =========================================================================
  // Guest Automatic In-Game Reconnect Loop
  // =========================================================================

  function triggerGuestAutoReconnect(reason) {
    if (intentionalLeave || isHost || !inGame || !roomCode) return;
    if (reconnecting) return;

    const targetCode = roomCode;
    const targetSlot = mySlot;
    const targetName = myPlayerName || `Player ${targetSlot}`;
    reconnecting = true;
    reconnectAttempt = 0;

    // Tear down stalled transport without clearing roomCode / inGame
    stopHeartbeat();
    if (transport === 'p2p') {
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
          handlers.reconnected.forEach((fn) => fn({ code: targetCode, mySlot: targetSlot }));
        } catch (_) {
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
        startHeartbeat();
        resolve();
      });

      ws.addEventListener('error', () => {
        fail('Multiplayer server unreachable.');
      });

      ws.addEventListener('close', () => {
        const wasConnected = settled;
        ws = null;
        connectPromise = null;
        if (!wasConnected) {
          fail('Multiplayer server closed.');
          return;
        }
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
        lastHostRxAt = Date.now();
        let msg = null;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        handleMessage(msg);
      });
    });

    return connectPromise;
  }

  // =========================================================================
  // Serverless P2P WebRTC Transport (PeerJS) — Backpressure + Auto-Rejoin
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

  function p2pSerializeRoom(room) {
    let activeLimit = room.fillAi ? room.playerCount : Math.max(p2pMaxHumanSlot(room), 2);
    activeLimit = Math.max(p2pMaxHumanSlot(room), Math.min(MAX_PLAYERS, activeLimit));
    const playersOut = [];
    for (let i = 0; i < activeLimit; i++) {
      const s = room.slots[i];
      if (!room.fillAi && !s.isHuman && !s.disconnectedInGame) continue;
      playersOut.push({
        slot: s.slot,
        name: s.name,
        isHuman: s.isHuman,
        isHost: s.slot === room.hostSlot,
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
      maxPlayers: MAX_PLAYERS,
      worldSize: room.worldSize,
      mapType: room.mapType,
      aiDifficulty: room.aiDifficulty,
      fillAi: room.fillAi,
      teamMode: room.teamMode,
      players: playersOut,
    };
  }

  /**
   * Sends JSON over PeerJS DataChannel.
   * When droppable=true (e.g. replaceable `state` snapshots), skips sending if
   * the underlying WebRTC SCTP buffer exceeds 64KB to prevent lag spirals & freezes!
   */
  function p2pSendToConn(conn, obj, droppable) {
    if (!conn || !conn.open) return false;
    try {
      if (droppable) {
        const dc = conn.dataChannel || conn._dc;
        if (dc && typeof dc.bufferedAmount === 'number' && dc.bufferedAmount > MAX_DC_BUFFERED_BYTES) {
          return false;
        }
      }
      conn.send(obj);
      return true;
    } catch (_) {
      return false;
    }
  }

  function p2pBroadcastGuests(room, obj, excludeConn, droppable) {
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
  }

  function p2pApplyUpdatePlayer(room, senderSlot, msg) {
    const reqSlot = parseInt(msg.slot || senderSlot || 0, 10);
    if (reqSlot < 1 || reqSlot > MAX_PLAYERS) return;
    const target = room.slots[reqSlot - 1];
    const senderIsHost = senderSlot === room.hostSlot;
    if (reqSlot !== senderSlot && !(senderIsHost && !target.isHuman)) return;

    if ('name' in msg) {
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

    if ('societyId' in msg && SOCIETY_NAMES[msg.societyId]) {
      target.societyId = msg.societyId;
      if (!target.isHuman && !target.customName) {
        target.name = SOCIETY_NAMES[target.societyId];
      }
    }

    if ('colorId' in msg && COLOR_IDS.includes(msg.colorId)) {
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
      // Keep slot & name reserved so the player can seamlessly rejoin mid-match!
      slotObj.isHuman = false;
      slotObj.disconnectedInGame = true;
      slotObj.reservedName = slotObj.reservedName || slotObj.name;
      p2pBroadcastGuests(room, { type: 'player_left', slot: leftSlot }, null, false);
      handlers.playerLeft.forEach((fn) => fn(leftSlot));
    } else {
      slotObj.isHuman = false;
      slotObj.customName = false;
      slotObj.reservedName = null;
      slotObj.name = SOCIETY_NAMES[slotObj.societyId] || 'Empire';
      p2pBroadcastLobbyState(room);
    }
  }

  function p2pFindRejoinSlot(room, requestedSlot, cleanName) {
    const activeSlots = room.matchConfig && Array.isArray(room.matchConfig.players)
      ? room.matchConfig.players.map((p) => p.slot)
      : room.slots.slice(0, room.playerCount).map((s) => s.slot);
    const activeSet = new Set(activeSlots);
    const lowerName = (cleanName || '').trim().toLowerCase();

    // 1. Exact requested slot (from automatic reconnect or sessionStorage)
    if (requestedSlot && requestedSlot !== room.hostSlot && activeSet.has(requestedSlot)) {
      const s = room.slots[requestedSlot - 1];
      if (s) return s;
    }
    // 2. Match a disconnected human slot by name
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
    // 3. Any disconnected human slot in this match
    const anyDisc = room.slots.find(
      (s) => s.slot !== room.hostSlot && activeSet.has(s.slot) && s.disconnectedInGame
    );
    if (anyDisc) return anyDisc;

    // 4. Take over an open AI slot in the active match so friends aren't locked out
    const aiSlot = room.slots.find(
      (s) => s.slot !== room.hostSlot && activeSet.has(s.slot) && !s.isHuman && !s.conn
    );
    return aiSlot || null;
  }

  function p2pBindGuestConnection(room, conn) {
    let assignedSlot = null;

    conn.on('data', (msg) => {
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
        return;
      }

      if (msg.type === 'join_lobby') {
        if (assignedSlot !== null) return;

        // In-Game Rejoin Path!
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

          // Replace any stale zombie connection on this slot cleanly
          if (target.conn && target.conn !== conn) {
            try {
              target.conn.close();
            } catch (_) {}
          }
          assignedSlot = target.slot;
          target.isHuman = true;
          target.disconnectedInGame = false;
          target.conn = conn;
          target.lastRxAt = Date.now();
          if (cleanName && !target.reservedName) {
            target.name = cleanName;
            target.reservedName = cleanName;
          }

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
        free.disconnectedInGame = false;
        free.name = String(msg.name || `Player ${assignedSlot}`).trim().slice(0, 24) || `Player ${assignedSlot}`;
        free.reservedName = free.name;
        free.customName = true;
        free.conn = conn;
        free.lastRxAt = Date.now();
        if (room.playerCount < assignedSlot) {
          room.playerCount = assignedSlot;
        }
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
    });

    conn.on('close', () => {
      if (p2pHostRoom === room) p2pRemoveGuestConn(room, conn);
    });
    conn.on('error', () => {
      if (p2pHostRoom === room) p2pRemoveGuestConn(room, conn);
    });
  }

  async function p2pCreateLobby(hostName, settings) {
    await ensurePeerLib();
    intentionalLeave = false;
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
          config: { iceServers: ICE_SERVERS },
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
          startHeartbeat();

          // Auto-reconnect Host to signaling server if signaling drops during long matches
          p.on('disconnected', () => {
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
          if (settled) return;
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

    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingJoinResolve = null;
        pendingJoinReject = null;
        if (!isAutoRejoin) {
          destroyP2P();
          clearRoomState();
        }
        reject(new Error(msg));
      };

      const p = new window.Peer(undefined, {
        debug: 0,
        config: { iceServers: ICE_SERVERS },
      });
      peer = p;

      const timer = setTimeout(() => {
        fail(`Lobby '${cleanCode}' not found or host is unreachable. Check the code and try again.`);
      }, 10000);

      p.on('open', () => {
        if (settled) return;
        const conn = p.connect(PEER_PREFIX + cleanCode, {
          reliable: true,
          serialization: 'json',
        });
        p2pHostConn = conn;

        conn.on('open', () => {
          if (settled) return;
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

        conn.on('data', (msg) => {
          lastHostRxAt = Date.now();
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'ping') {
            p2pSendToConn(conn, { type: 'pong', t: msg.t || Date.now() }, false);
            return;
          }
          if (msg.type === 'pong') return;
          handleMessage(msg);
        });

        conn.on('close', () => {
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

        conn.on('error', () => {
          if (!settled) {
            fail(`Could not connect to lobby '${cleanCode}'.`);
          } else if (!intentionalLeave && inGame && !isHost && conn === p2pHostConn) {
            triggerGuestAutoReconnect('Connection error.');
          }
        });
      });

      p.on('error', (err) => {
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
  // Shared Message Handler & Public API
  // =========================================================================

  function sendRaw(obj) {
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
        }
        handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
        return;
      }

      case 'lobby_left': {
        stopHeartbeat();
        clearRoomState();
        clearSavedSession();
        handlers.lobbyLeft.forEach((fn) => fn());
        return;
      }

      case 'game_start': {
        inGame = true;
        if (lobby) lobby.inGame = true;
        saveSession();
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
        stopHeartbeat();
        if (transport === 'p2p') destroyP2P();
        clearRoomState();
        clearSavedSession();
        handlers.hostDisconnected.forEach((fn) => fn(msg.message || 'The host left the match.'));
        return;
      }

      case 'error': {
        const message = msg.message || 'Multiplayer error.';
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
    if (isStaticHost()) {
      transport = 'p2p';
      return 'p2p';
    }
    try {
      await connectWs(2400);
      return 'ws';
    } catch (_) {
      transport = 'p2p';
      return 'p2p';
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
    // Auto-fill saved slot if rejoining the same room code after refresh
    let resolvedSlot = rejoinSlot || null;
    if (!resolvedSlot) {
      const saved = getSavedSession();
      if (saved && saved.code === cleanCode && !saved.isHost && saved.slot) {
        resolvedSlot = saved.slot;
      }
    }
    const mode = await ensureTransport();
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
    stopHeartbeat();
    cancelReconnectLoop();
    clearSavedSession();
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
      destroyP2P();
      clearRoomState();
      return;
    }
    if (ws && ws.readyState === WebSocket.OPEN && roomCode) {
      sendRaw({ type: 'leave_lobby' });
    }
    clearRoomState();
  }

  function updatePlayer(slot, patch) {
    const payload = Object.assign({ type: 'update_player', slot }, patch || {});
    if (slot === mySlot && patch && patch.name) {
      myPlayerName = String(patch.name).trim().slice(0, 24);
      saveSession();
    }
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      p2pApplyUpdatePlayer(p2pHostRoom, mySlot, payload);
      return;
    }
    sendRaw(payload);
  }

  function updateSettings(patch) {
    const payload = Object.assign({ type: 'update_settings' }, patch || {});
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      p2pApplyUpdateSettings(p2pHostRoom, payload);
      return;
    }
    sendRaw(payload);
  }

  function startMatch(seed, config) {
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      if (p2pHostRoom.inGame) return;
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
      handleMessage(startMsg);
      return;
    }
    sendRaw({ type: 'start_match', seed, config });
  }

  function sendCommand(action, payload) {
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      if (!p2pHostRoom.inGame) return false;
      handlers.command.forEach((fn) => fn(mySlot, action, payload || {}));
      return true;
    }
    return sendRaw({ type: 'cmd', action, payload: payload || {} });
  }

  function sendState(snapshot) {
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      if (!p2pHostRoom.inGame) return false;
      // droppable=true enforces 64KB per-guest backpressure so slow guests never freeze or crash!
      p2pBroadcastGuests(p2pHostRoom, { type: 'state', snapshot }, null, true);
      return true;
    }
    return sendRaw({ type: 'state', snapshot });
  }

  function sendStateToSlot(targetSlot, snapshot) {
    if (transport === 'p2p' && isHost && p2pHostRoom) {
      const s = p2pHostRoom.slots[targetSlot - 1];
      if (s && s.conn && s.conn.open) {
        return p2pSendToConn(s.conn, { type: 'state', snapshot }, false);
      }
      return false;
    }
    return sendRaw({ type: 'state_target', targetSlot, snapshot });
  }

  // Test helper: simulates an abrupt guest disconnect so we can verify auto-reconnect cleanly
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
    updatePlayer,
    updateSettings,
    startMatch,
    sendCommand,
    sendState,
    sendStateToSlot,
    getSavedSession,
    on,
    _debugDropGuestConn,
    getTransport: () => transport || (isStaticHost() ? 'p2p' : 'ws'),
    isReconnecting: () => reconnecting,
    isConnected: () =>
      transport === 'p2p'
        ? Boolean(peer && !peer.destroyed && (isHost || (p2pHostConn && p2pHostConn.open)))
        : Boolean(ws && ws.readyState === WebSocket.OPEN),
    isInLobby: () => Boolean(roomCode),
    isHost: () => isHost,
    getMySlot: () => mySlot,
    getRoomCode: () => roomCode,
    getLobby: () => lobby,
  };
})();
