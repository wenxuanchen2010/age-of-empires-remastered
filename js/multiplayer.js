/**
 * WebSocket Multiplayer Client for Age of Empires 2D Web Game.
 * Handles Lobby creation with 6-character join codes, joining by code,
 * live lobby synchronization (up to 10 players), and real-time match state/command relay.
 */
window.AOE_NET = (function () {
  let ws = null;
  let connectPromise = null;
  let pingTimer = null;

  let roomCode = null;
  let mySlot = 1;
  let isHost = false;
  let lobby = null;
  let inGame = false;

  let pendingJoinResolve = null;
  let pendingJoinReject = null;

  const handlers = {
    lobbyState: new Set(),
    gameStart: new Set(),
    command: new Set(),
    state: new Set(),
    hostDisconnected: new Set(),
    playerLeft: new Set(),
    error: new Set(),
    lobbyLeft: new Set(),
  };

  function getWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  function clearRoomState() {
    roomCode = null;
    mySlot = 1;
    isHost = false;
    lobby = null;
    inGame = false;
  }

  function startHeartbeat() {
    stopHeartbeat();
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendRaw({ type: 'ping' });
      }
    }, 20000);
  }

  function stopHeartbeat() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function connect() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (connectPromise) return connectPromise;

    connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      try {
        ws = new WebSocket(getWsUrl());
      } catch (err) {
        connectPromise = null;
        reject(new Error('Could not open multiplayer connection.'));
        return;
      }

      ws.addEventListener('open', () => {
        settled = true;
        connectPromise = null;
        startHeartbeat();
        resolve();
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          connectPromise = null;
          reject(new Error('Multiplayer server unreachable. Make sure server.py is running.'));
        }
      });

      ws.addEventListener('close', () => {
        stopHeartbeat();
        ws = null;
        connectPromise = null;
        if (pendingJoinReject) {
          const rej = pendingJoinReject;
          pendingJoinResolve = null;
          pendingJoinReject = null;
          rej(new Error('Connection to multiplayer server closed.'));
        }
        if (inGame && !isHost) {
          clearRoomState();
          handlers.hostDisconnected.forEach((fn) => fn('Lost connection to the multiplayer server.'));
        } else if (roomCode) {
          clearRoomState();
          handlers.lobbyLeft.forEach((fn) => fn('Disconnected from lobby.'));
        }
      });

      ws.addEventListener('message', (ev) => {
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

  function sendRaw(obj) {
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
        return;

      case 'lobby_joined': {
        roomCode = msg.code;
        mySlot = msg.mySlot || 1;
        isHost = Boolean(msg.isHost);
        lobby = msg.lobby || null;
        inGame = Boolean(lobby && lobby.inGame);
        if (pendingJoinResolve) {
          const res = pendingJoinResolve;
          pendingJoinResolve = null;
          pendingJoinReject = null;
          res({ code: roomCode, mySlot, isHost, lobby });
        }
        handlers.lobbyState.forEach((fn) => fn(lobby, { code: roomCode, mySlot, isHost }));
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
        clearRoomState();
        handlers.lobbyLeft.forEach((fn) => fn());
        return;
      }

      case 'game_start': {
        inGame = true;
        if (lobby) lobby.inGame = true;
        handlers.gameStart.forEach((fn) =>
          fn({
            seed: msg.seed,
            config: msg.config,
            mySlot,
            isHost: msg.hostSlot === mySlot,
            code: roomCode,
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

      case 'host_disconnected': {
        clearRoomState();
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

  async function createLobby(hostName, settings) {
    await connect();
    return new Promise((resolve, reject) => {
      pendingJoinResolve = resolve;
      pendingJoinReject = reject;
      sendRaw({
        type: 'create_lobby',
        name: hostName || 'Player 1',
        settings: settings || {},
      });
    });
  }

  async function joinLobby(code, playerName) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Please enter a lobby code.');
    }
    await connect();
    return new Promise((resolve, reject) => {
      pendingJoinResolve = resolve;
      pendingJoinReject = reject;
      sendRaw({
        type: 'join_lobby',
        code: cleanCode,
        name: playerName || '',
      });
    });
  }

  function leaveLobby() {
    if (ws && ws.readyState === WebSocket.OPEN && roomCode) {
      sendRaw({ type: 'leave_lobby' });
    }
    clearRoomState();
  }

  function updatePlayer(slot, patch) {
    sendRaw(Object.assign({ type: 'update_player', slot }, patch || {}));
  }

  function updateSettings(patch) {
    sendRaw(Object.assign({ type: 'update_settings' }, patch || {}));
  }

  function startMatch(seed, config) {
    sendRaw({ type: 'start_match', seed, config });
  }

  function sendCommand(action, payload) {
    return sendRaw({ type: 'cmd', action, payload: payload || {} });
  }

  function sendState(snapshot) {
    return sendRaw({ type: 'state', snapshot });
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
    leaveLobby,
    updatePlayer,
    updateSettings,
    startMatch,
    sendCommand,
    sendState,
    on,
    isConnected: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    isInLobby: () => Boolean(roomCode),
    isHost: () => isHost,
    getMySlot: () => mySlot,
    getRoomCode: () => roomCode,
    getLobby: () => lobby,
  };
})();
