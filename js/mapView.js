/**
 * Interactive 2D World Map Viewer, Top-Right Minimap, HUD Counters,
 * Left-Side Build Menu, Base/Villager/Troop Controls & Combat Rendering.
 */
window.AOE_MAP_VIEW = (function () {
  const { TERRAIN, generateWorld, revealCircle, getTerrainInfo } = window.AOE_WORLD_GEN;
  const { BUILDINGS, UNIT_TYPES } = window.AOE_DATA;
  const SIM = window.AOE_GAME_SIM;
  const I18N = window.AOE_I18N;
  const t = (k, v) => (I18N ? I18N.t(k, v) : k);

  const FIXED_VISIBLE_TILE_AREA = 2500;
  const MIN_ZOOM = 1.0;
  const MAX_ZOOM = 2.6;
  const DRAG_THRESHOLD_PX = 6;

  // Color tables: deeper/darker shade = higher altitude
  const LAND_PALETTE = {
    1: [168, 194, 118],
    2: [134, 166, 89],
    3: [99, 132, 62],
    4: [69, 100, 43],
    5: [49, 75, 29],
    6: [36, 56, 22],
  };

  const HILL_PALETTE = {
    3: [108, 138, 67],
    4: [76, 106, 46],
    5: [49, 74, 29],
    6: [36, 56, 22],
  };

  const MOUNTAIN_PALETTE = {
    4: [108, 106, 101],
    5: [74, 73, 71],
    6: [43, 44, 46],
  };

  const MARSH_PALETTE = {
    1: [113, 130, 79],
    2: [86, 102, 59],
    3: [66, 80, 45],
  };

  const RIVER_RGB = [43, 110, 166];
  const SWAMP_WATER_RGB = [50, 88, 82];
  const SHORE_RGB = [196, 179, 132];
  const FOG_RGB = [16, 14, 11];

  function rgbCss(rgb) {
    return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  }

  function getTileRgb(terrainType, elevation) {
    if (window.AOE_RENDER_SPRITES && window.AOE_RENDER_SPRITES.TERRAIN_PALETTES) {
      const P = window.AOE_RENDER_SPRITES.TERRAIN_PALETTES;
      switch (terrainType) {
        case TERRAIN.RIVER:
          return P.river;
        case TERRAIN.SWAMP_WATER:
          return P.swampWater;
        case TERRAIN.SHORE:
          return P.shore;
        case TERRAIN.SWAMP_MARSH:
          return P.marsh[elevation] || P.marsh[1];
        case TERRAIN.HILL:
          return P.hill[elevation] || P.hill[3];
        case TERRAIN.MOUNTAIN:
          return P.mountain[elevation] || P.mountain[5];
        case TERRAIN.FOREST:
        case TERRAIN.LAND:
        default:
          return P.land[elevation] || P.land[1];
      }
    }
    switch (terrainType) {
      case TERRAIN.RIVER:
        return RIVER_RGB;
      case TERRAIN.SWAMP_WATER:
        return SWAMP_WATER_RGB;
      case TERRAIN.SHORE:
        return SHORE_RGB;
      case TERRAIN.SWAMP_MARSH:
        return MARSH_PALETTE[elevation] || MARSH_PALETTE[1];
      case TERRAIN.HILL:
        return HILL_PALETTE[elevation] || HILL_PALETTE[3];
      case TERRAIN.MOUNTAIN:
        return MOUNTAIN_PALETTE[elevation] || MOUNTAIN_PALETTE[5];
      case TERRAIN.FOREST:
      case TERRAIN.LAND:
      default:
        return LAND_PALETTE[elevation] || LAND_PALETTE[1];
    }
  }

  // DOM References
  let elGameScreen = null;
  let elMenuScreen = null;
  let worldCanvas = null;
  let worldCtx = null;
  let minimapCanvas = null;
  let minimapCtx = null;

  let elHudMapMeta = null;
  let elHudTileInfo = null;
  let elResWood = null;
  let elResIron = null;
  let elResGold = null;
  let elResFood = null;
  let elResUpkeep = null;
  let elResPop = null;
  let elHudMatchClock = null;
  let btnNetDiag = null;
  let elNetDiagDot = null;
  let elNetDiagLabel = null;
  let elNetDiagModal = null;
  let elNetDiagGrid = null;
  let elNetDiagLog = null;
  let lastClockSec = -1;
  let elPopBoardList = null;

  // Build menu & tablet touch controls
  let btnOpenBuild = null;
  let btnBoxSelect = null;
  let elBuildMenu = null;
  let btnBuildBack = null;
  let elBuildList = null;
  let elPlacementBanner = null;
  let elPlacementText = null;
  let btnConfirmPlace = null;
  let btnMultiPlace = null;
  let btnCancelPlace = null;

  // Villager popup
  let elVillagerPopup = null;
  let elVpopTitle = null;
  let elVpopBadge = null;
  let elVpopHpFill = null;
  let elVpopHp = null;
  let elVpopStatus = null;
  let elVpopActions = null;
  let elVpopHint = null;
  let btnVpopGo = null;
  let btnVpopMineGold = null;
  let btnVpopChop = null;
  let btnVpopBerries = null;
  let btnVpopFarm = null;
  let btnVpopMine = null;
  let elVpopTrainDivider = null;
  let btnVpopTrainMiner = null;
  let btnVpopTrainMelee = null;
  let btnVpopTrainArcher = null;
  let btnVpopTrainCavalry = null;
  let btnVpopTrainKnight = null;
  let btnVpopTrainChariot = null;
  let btnVpopTrainSpartan = null;
  let btnVpopTrainElephant = null;
  let btnVpopTrainPriest = null;
  let btnVpopStop = null;

  // Building popup (Base + all other buildings)
  let elBasePopup = null;
  let elBpopTitle = null;
  let elBpopHp = null;
  let elBpopStatus = null;
  let elBpopActions = null;
  let btnBpopAddVillager = null;
  let btnBpopRepair = null;
  let btnBpopMove = null;

  // Troop popup
  let elTroopPopup = null;
  let elTpopTitle = null;
  let elTpopOwner = null;
  let elTpopHpFill = null;
  let elTpopHp = null;
  let elTpopDmg = null;
  let elTpopRange = null;
  let elTpopPop = null;
  let elTpopStats = null;
  let elTpopActions = null;
  let elTpopHint = null;
  let btnTpopGo = null;
  let btnTpopAttack = null;
  let btnTpopStop = null;

  // Squad UI
  let elSquadPanel = null;
  let elSqTitle = null;
  let elSqCount = null;
  let elSqSummary = null;
  let elSqAssignRow = null;
  let elSqKeyGrid = null;
  let btnSqGo = null;
  let btnSqAttack = null;
  let btnSqStop = null;
  let btnSqDisband = null;
  let elSqHint = null;
  let elSquadBar = null;

  // Top/Minimap/Exit/GameOver buttons
  let btnToggleFog = null;
  let btnNewSeed = null;
  let btnZoomIn = null;
  let btnZoomOut = null;
  let btnResetCam = null;
  let btnExitGame = null;

  let elExitModal = null;
  let btnExitYes = null;
  let btnExitNo = null;

  let elGameOverModal = null;
  let elGameOverCard = null;
  let elGameOverEyebrow = null;
  let elGameOverTitle = null;
  let elGameOverReason = null;
  let elGameOverStats = null;
  let btnGameOverMenu = null;
  let btnGameOverReplay = null;

  // Offscreen minimap buffer (reused in place — zero per-frame allocations)
  let minimapBuffer = null;
  let minimapBufferCtx = null;
  let minimapImageData = null;
  let minimapDirty = false;
  let lastMinimapRebuildTime = 0;
  const MINIMAP_REBUILD_INTERVAL_MS = 180;

  // Runtime state
  let isActive = false;
  let currentConfig = null;
  let world = null;
  let sim = null;
  let mySlot = 1;
  let netMode = 'single'; // 'single' | 'host' | 'guest'
  let roomCode = null;
  let lastSnapshotSentAt = 0;
  const SNAPSHOT_INTERVAL_MS = 110; // ~9Hz adaptive snapshot cadence (prevents WebRTC SCTP congestion)
  let netUnsubscribers = [];
  let fogEnabled = false;
  let camera = { x: 0, y: 0, zoom: MIN_ZOOM };
  let baseTilePx = 22;

  let placingBuildingType = null; // null | building id
  let relocatingBuildingId = null; // null | existing building id being moved
  let multiPlaceMode = false; // tablet toggle equivalent of Shift+click multi-build
  let boxSelectMode = false; // tablet toggle equivalent of right-click box-drag
  let movingVillagerId = null; // null | unit id waiting for a click-to-go/attack destination
  let movingSquadMode = false; // true when Squad Go/Attack button is awaiting map click destination
  let movingCommandMode = 'go'; // 'go' (attack anything seen on way) | 'attack' (ignore all until dest)
  let hoverWorld = { x: 0, y: 0, valid: false };
  let lastPointerType =
    typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches
      ? 'touch'
      : 'mouse';
  const activePointers = new Map(); // pointerId -> { x, y, pointerType }
  let primaryPointerId = null;
  let isPinching = false;
  let pinchStartDist = 0;
  let pinchStartZoom = MIN_ZOOM;
  let pinchAnchorWorld = { tx: 0, ty: 0 };
  let isDraggingBuildGhost = false;
  let pointerDownOnMap = false;
  let isDraggingMap = false;
  let dragStart = { x: 0, y: 0, camX: 0, camY: 0 };
  let rightDownOnMap = false;
  let isBoxSelecting = false;
  let boxStartScreen = { x: 0, y: 0 };
  let boxCurScreen = { x: 0, y: 0 };
  let isDraggingMinimap = false;
  let minimapPointerId = null;
  let rafId = null;
  let hostBgInterval = null;
  let lastFrameTime = 0;
  let lastUpkeepDisplaySec = -1;
  let lastSquadBarSig = '';
  let lastPopBoardHtml = '';

  function init() {
    elGameScreen = document.getElementById('game-screen');
    elMenuScreen = document.getElementById('menu-screen');
    worldCanvas = document.getElementById('world-canvas');
    worldCtx = worldCanvas.getContext('2d', { alpha: false });
    minimapCanvas = document.getElementById('minimap-canvas');
    minimapCtx = minimapCanvas.getContext('2d');

    elHudMapMeta = document.getElementById('hud-map-meta');
    elHudTileInfo = document.getElementById('hud-tile-info');
    elResWood = document.getElementById('res-wood');
    elResIron = document.getElementById('res-iron');
    elResGold = document.getElementById('res-gold');
    elResFood = document.getElementById('res-food');
    elResUpkeep = document.getElementById('res-upkeep');
    elResPop = document.getElementById('res-pop');
    elHudMatchClock = document.getElementById('hud-match-clock');
    btnNetDiag = document.getElementById('btn-net-diag');
    elNetDiagDot = document.getElementById('net-diag-dot');
    elNetDiagLabel = document.getElementById('net-diag-label');
    elNetDiagModal = document.getElementById('net-diag-modal');
    elNetDiagGrid = document.getElementById('net-diag-grid');
    elNetDiagLog = document.getElementById('net-diag-log');

    const closeNetDiag = () => {
      if (elNetDiagModal) elNetDiagModal.classList.add('hidden');
    };
    const renderNetDiagModal = () => {
      if (!window.AOE_NET || !elNetDiagGrid || !elNetDiagLog) return;
      const d = window.AOE_NET.getDiagnostics();
      const kb = (b) => `${(Number(b || 0) / 1024).toFixed(1)} KB`;
      const pathMap = {
        host: 'LAN (host)',
        srflx: 'Internet Direct (STUN)',
        prflx: 'Internet Direct (NAT)',
        relay: 'Relay (TURN)',
        ws: 'WebSocket (/ws)',
      };
      const items = [
        [t('diag_match_time'), d.matchTime || '00:00'],
        [t('diag_transport'), `${(d.transport || 'ws').toUpperCase()} · ${d.role || 'idle'}`],
        [t('diag_path'), pathMap[d.candidateType] || d.candidateType || 'unknown'],
        [t('diag_ice'), `${d.iceState} / ${d.connState}`],
        [t('diag_rtt'), d.rttMs !== null ? `${d.rttMs} ms` : '—'],
        [t('diag_snap_size'), `${kb(d.lastSnapBytes)} (max ${kb(d.maxSnapBytes)})`],
        [t('diag_chunk_max'), `${kb(d.maxChunkBytes)} / sctp ${d.maxMessageSize ? kb(d.maxMessageSize) : 'auto'}`],
        [t('diag_drops'), `${d.droppedStateFrames} drop · ${d.reconnectCount} recon`],
      ];
      elNetDiagGrid.innerHTML = items
        .map(
          ([k, v]) =>
            `<div class="net-diag-cell"><span>${escapeHtml(k)}</span><strong>${escapeHtml(String(v))}</strong></div>`
        )
        .join('');
      const logs = window.AOE_NET.getRecentLogs(60);
      elNetDiagLog.textContent = logs.length
        ? logs
            .slice()
            .reverse()
            .map((e) => `[${e.mt}] ${e.cat.toUpperCase()} ${e.msg}${e.d ? ' ' + JSON.stringify(e.d) : ''}`)
            .join('\n')
        : t('diag_no_events');
    };

    if (btnNetDiag) {
      btnNetDiag.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!elNetDiagModal) return;
        renderNetDiagModal();
        elNetDiagModal.classList.remove('hidden');
      });
    }
    const btnCloseDiag1 = document.getElementById('btn-close-net-diag');
    const btnCloseDiag2 = document.getElementById('btn-close-net-diag-footer');
    const btnCopyDiag = document.getElementById('btn-copy-net-log');
    const btnDlDiag = document.getElementById('btn-download-net-log');
    const btnClrDiag = document.getElementById('btn-clear-net-log');
    if (btnCloseDiag1) btnCloseDiag1.addEventListener('click', closeNetDiag);
    if (btnCloseDiag2) btnCloseDiag2.addEventListener('click', closeNetDiag);
    if (elNetDiagModal) {
      elNetDiagModal.addEventListener('click', (e) => {
        if (e.target === elNetDiagModal) closeNetDiag();
      });
    }
    if (btnCopyDiag) {
      btnCopyDiag.addEventListener('click', async () => {
        if (!window.AOE_NET) return;
        const json = window.AOE_NET.exportLogJson();
        try {
          await navigator.clipboard.writeText(json);
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = json;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        const orig = btnCopyDiag.textContent;
        btnCopyDiag.textContent = t('copied');
        setTimeout(() => {
          btnCopyDiag.textContent = orig;
        }, 1400);
      });
    }
    if (btnDlDiag) {
      btnDlDiag.addEventListener('click', () => {
        if (!window.AOE_NET) return;
        const json = window.AOE_NET.exportLogJson();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `aoe-net-log-${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }
    if (btnClrDiag) {
      btnClrDiag.addEventListener('click', () => {
        if (window.AOE_NET) window.AOE_NET.clearFlightLog();
        renderNetDiagModal();
      });
    }
    window._aoeRenderNetDiag = renderNetDiagModal;
    elPopBoardList = document.getElementById('pop-board-list');

    btnOpenBuild = document.getElementById('btn-open-build');
    btnBoxSelect = document.getElementById('btn-box-select');
    elBuildMenu = document.getElementById('build-menu');
    btnBuildBack = document.getElementById('btn-build-back');
    elBuildList = document.getElementById('build-list');
    elPlacementBanner = document.getElementById('placement-banner');
    elPlacementText = document.getElementById('placement-text');
    btnConfirmPlace = document.getElementById('btn-confirm-place');
    btnMultiPlace = document.getElementById('btn-multi-place');
    btnCancelPlace = document.getElementById('btn-cancel-place');

    elVillagerPopup = document.getElementById('villager-popup');
    elVpopTitle = document.getElementById('vpop-title');
    elVpopBadge = document.getElementById('vpop-badge');
    elVpopHpFill = document.getElementById('vpop-hp-fill');
    elVpopHp = document.getElementById('vpop-hp');
    elVpopStatus = document.getElementById('vpop-status');
    elVpopActions = document.getElementById('vpop-actions');
    elVpopHint = document.getElementById('vpop-hint');
    btnVpopGo = document.getElementById('vpop-go');
    btnVpopMineGold = document.getElementById('vpop-mine-gold');
    btnVpopChop = document.getElementById('vpop-chop');
    btnVpopBerries = document.getElementById('vpop-berries');
    btnVpopFarm = document.getElementById('vpop-farm');
    btnVpopMine = document.getElementById('vpop-mine');
    elVpopTrainDivider = document.getElementById('vpop-train-divider');
    btnVpopTrainMiner = document.getElementById('vpop-train-miner');
    btnVpopTrainMelee = document.getElementById('vpop-train-melee');
    btnVpopTrainArcher = document.getElementById('vpop-train-archer');
    btnVpopTrainCavalry = document.getElementById('vpop-train-cavalry');
    btnVpopTrainKnight = document.getElementById('vpop-train-knight');
    btnVpopTrainChariot = document.getElementById('vpop-train-chariot');
    btnVpopTrainSpartan = document.getElementById('vpop-train-spartan');
    btnVpopTrainElephant = document.getElementById('vpop-train-elephant');
    btnVpopTrainPriest = document.getElementById('vpop-train-priest');
    btnVpopStop = document.getElementById('vpop-stop');

    elBasePopup = document.getElementById('base-popup');
    elBpopTitle = document.getElementById('bpop-title');
    elBpopHp = document.getElementById('bpop-hp');
    elBpopStatus = document.getElementById('bpop-status');
    elBpopActions = document.getElementById('bpop-actions');
    btnBpopAddVillager = document.getElementById('bpop-add-villager');
    btnBpopRepair = document.getElementById('bpop-repair');
    btnBpopMove = document.getElementById('bpop-move');

    elTroopPopup = document.getElementById('troop-popup');
    elTpopTitle = document.getElementById('tpop-title');
    elTpopOwner = document.getElementById('tpop-owner');
    elTpopHpFill = document.getElementById('tpop-hp-fill');
    elTpopHp = document.getElementById('tpop-hp');
    elTpopDmg = document.getElementById('tpop-dmg');
    elTpopRange = document.getElementById('tpop-range');
    elTpopPop = document.getElementById('tpop-pop');
    elTpopStats = document.getElementById('tpop-stats');
    elTpopActions = document.getElementById('tpop-actions');
    elTpopHint = document.getElementById('tpop-hint');
    btnTpopGo = document.getElementById('tpop-go');
    btnTpopAttack = document.getElementById('tpop-attack');
    btnTpopStop = document.getElementById('tpop-stop');

    elSquadPanel = document.getElementById('squad-panel');
    elSqTitle = document.getElementById('sq-title');
    elSqCount = document.getElementById('sq-count');
    elSqSummary = document.getElementById('sq-summary');
    elSqAssignRow = document.getElementById('sq-assign-row');
    elSqKeyGrid = document.getElementById('sq-key-grid');
    btnSqGo = document.getElementById('sq-go');
    btnSqAttack = document.getElementById('sq-attack');
    btnSqStop = document.getElementById('sq-stop');
    btnSqDisband = document.getElementById('sq-disband');
    elSqHint = document.getElementById('sq-hint');
    elSquadBar = document.getElementById('squad-bar');

    btnToggleFog = document.getElementById('btn-toggle-fog');
    btnNewSeed = document.getElementById('btn-new-seed');
    btnZoomIn = document.getElementById('btn-zoom-in');
    btnZoomOut = document.getElementById('btn-zoom-out');
    btnResetCam = document.getElementById('btn-reset-cam');
    btnExitGame = document.getElementById('btn-exit-game');

    elExitModal = document.getElementById('exit-modal');
    btnExitYes = document.getElementById('btn-exit-yes');
    btnExitNo = document.getElementById('btn-exit-no');

    elGameOverModal = document.getElementById('gameover-modal');
    elGameOverCard = document.getElementById('gameover-card');
    elGameOverEyebrow = document.getElementById('gameover-eyebrow');
    elGameOverTitle = document.getElementById('gameover-title');
    elGameOverReason = document.getElementById('gameover-reason');
    elGameOverStats = document.getElementById('gameover-stats');
    btnGameOverMenu = document.getElementById('btn-gameover-menu');
    btnGameOverReplay = document.getElementById('btn-gameover-replay');

    minimapBuffer = document.createElement('canvas');
    minimapBufferCtx = minimapBuffer.getContext('2d');

    bindEvents();
  }

  function bindEvents() {
    window.addEventListener('resize', () => {
      if (!isActive) return;
      resizeCanvas();
      clampCamera();
      positionActivePopup();
    });

    if (window.AOE_FULLSCREEN) {
      window.AOE_FULLSCREEN.subscribe(() => {
        if (!isActive) return;
        resizeCanvas();
        clampCamera();
        positionActivePopup();
        requestAnimationFrame(() => {
          if (!isActive) return;
          resizeCanvas();
          clampCamera();
          positionActivePopup();
        });
      });
    }

    // Suppress native context menu across the entire game screen so right-click box-drag / long-press never triggers menus
    elGameScreen.addEventListener('contextmenu', (e) => e.preventDefault());

    // Prevent sticky focus on in-game HUD buttons (fixes tablet fullscreen virtual-keyboard prompts) + subtle UI click SFX
    elGameScreen.addEventListener(
      'click',
      (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!btn) return;
        if (typeof btn.blur === 'function') btn.blur();
        if (window.AOE_AUDIO && !btn.classList.contains('btn-audio') && !btn.classList.contains('btn-fullscreen')) {
          window.AOE_AUDIO.play('click', { gain: 0.7 });
        }
      },
      true
    );

    // Prevent mouse Back/Forward side buttons (3 & 4) from kicking player out of an active match
    const blockBrowserNavMouse = (e) => {
      if (!isActive) return;
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('mousedown', blockBrowserNavMouse, true);
    window.addEventListener('mouseup', blockBrowserNavMouse, true);
    window.addEventListener('auxclick', blockBrowserNavMouse, true);

    // Prevent accidental horizontal trackpad swipe-back while allowing vertical scroll inside scrollable popups/menus
    elGameScreen.addEventListener(
      'wheel',
      (e) => {
        if (!isActive) return;
        const inScrollable =
          (elBuildMenu && elBuildMenu.contains(e.target)) ||
          (elVillagerPopup && elVillagerPopup.contains(e.target)) ||
          (elBasePopup && elBasePopup.contains(e.target)) ||
          (elTroopPopup && elTroopPopup.contains(e.target)) ||
          (elSquadPanel && elSquadPanel.contains(e.target));
        if (Math.abs(e.deltaX) > 0 || !inScrollable) {
          if (e.target !== worldCanvas) e.preventDefault();
        }
      },
      { passive: false }
    );

    // Guard against accidental browser Back navigation kicking the player out mid-game
    window.addEventListener('popstate', () => {
      if (!isActive) return;
      try {
        history.pushState({ aoeInGame: true }, '');
      } catch (_) {}
    });

    // Guard against accidental refresh/close while a match is running
    window.addEventListener('beforeunload', (e) => {
      if (!isActive || (sim && sim.gameOver)) return;
      e.preventDefault();
      e.returnValue = '';
    });

    function beginPinchGesture() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return;
      const p1 = pts[0];
      const p2 = pts[1];
      const rect = worldCanvas.getBoundingClientRect();
      const midX = (p1.x + p2.x) * 0.5 - rect.left;
      const midY = (p1.y + p2.y) * 0.5 - rect.top;
      isPinching = true;
      pointerDownOnMap = false;
      isDraggingMap = false;
      isDraggingBuildGhost = false;
      rightDownOnMap = false;
      isBoxSelecting = false;
      worldCanvas.classList.remove('dragging');
      pinchStartDist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      pinchStartZoom = camera.zoom;
      pinchAnchorWorld = screenToTile(midX, midY);
    }

    // Unified PointerEvent handler (Desktop Mouse + Tablet Single-Finger Pan/Tap/Box-Select + Two-Finger Pinch Zoom)
    worldCanvas.addEventListener('pointerdown', (e) => {
      if (!isActive || !world) return;
      if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) {
        document.activeElement.blur();
      }
      lastPointerType = e.pointerType || 'mouse';
      try {
        worldCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}

      activePointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType || 'mouse',
      });

      // Second touch pointer immediately enters smooth two-finger pinch-to-zoom
      if (activePointers.size >= 2 && e.pointerType !== 'mouse') {
        beginPinchGesture();
        return;
      }

      // Desktop right-click OR active Tablet Box-Select Mode -> draw squad box marquee
      if ((e.pointerType === 'mouse' && e.button === 2) || (boxSelectMode && (e.pointerType !== 'mouse' || e.button === 0))) {
        primaryPointerId = e.pointerId;
        rightDownOnMap = true;
        isBoxSelecting = false;
        boxStartScreen.x = e.clientX;
        boxStartScreen.y = e.clientY;
        boxCurScreen.x = e.clientX;
        boxCurScreen.y = e.clientY;
        return;
      }

      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;

      primaryPointerId = e.pointerId;
      pointerDownOnMap = true;
      isDraggingMap = false;
      isDraggingBuildGhost = false;
      dragStart.x = e.clientX;
      dragStart.y = e.clientY;
      dragStart.camX = camera.x;
      dragStart.camY = camera.y;

      // On touch during two-step placement, dragging directly on the preview ghost moves the ghost smoothly!
      if (e.pointerType === 'touch' && placingBuildingType && hoverWorld.valid) {
        const rect = worldCanvas.getBoundingClientRect();
        const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);
        const def = SIM.getBuildingDef(placingBuildingType);
        const grabR = (def ? def.radius : 1.0) + 1.6;
        if (Math.hypot(tx - hoverWorld.x, ty - hoverWorld.y) <= grabR) {
          isDraggingBuildGhost = true;
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!isActive || !world) return;

      if (isDraggingMinimap && (minimapPointerId === null || e.pointerId === minimapPointerId)) {
        jumpToMinimapEvent(e);
        return;
      }

      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
          pointerType: e.pointerType || 'mouse',
        });
      }

      // Two-finger Pinch-to-Zoom anchored to midpoint
      if (isPinching && activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const p1 = pts[0];
        const p2 = pts[1];
        const curDist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinchStartZoom * (curDist / pinchStartDist)));
        const rect = worldCanvas.getBoundingClientRect();
        const midX = (p1.x + p2.x) * 0.5 - rect.left;
        const midY = (p1.y + p2.y) * 0.5 - rect.top;
        camera.zoom = nextZoom;
        const tilePx = getTilePx();
        camera.x = pinchAnchorWorld.tx - (midX - rect.width / 2) / tilePx;
        camera.y = pinchAnchorWorld.ty - (midY - rect.height / 2) / tilePx;
        clampCamera();
        updateZoomButtons();
        positionActivePopup();
        return;
      }

      if (rightDownOnMap && e.pointerId === primaryPointerId) {
        boxCurScreen.x = e.clientX;
        boxCurScreen.y = e.clientY;
        const distPx = Math.hypot(e.clientX - boxStartScreen.x, e.clientY - boxStartScreen.y);
        if (!isBoxSelecting && distPx >= DRAG_THRESHOLD_PX) {
          isBoxSelecting = true;
        }
        return;
      }

      if (pointerDownOnMap && e.pointerId === primaryPointerId) {
        const distPx = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
        if (isDraggingBuildGhost && placingBuildingType) {
          const rect = worldCanvas.getBoundingClientRect();
          const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);
          hoverWorld.x = tx;
          hoverWorld.y = ty;
          hoverWorld.valid = true;
          updateTouchPlaceConfirmState();
          return;
        }
        // Forgiving drag threshold during placement / Go / touch tap so finger jitter never swallows taps
        const isTouch = e.pointerType === 'touch';
        const threshold =
          placingBuildingType || movingVillagerId || movingSquadMode
            ? isTouch
              ? 18
              : 14
            : isTouch
            ? 11
            : DRAG_THRESHOLD_PX;
        if (!isDraggingMap && distPx >= threshold) {
          isDraggingMap = true;
          worldCanvas.classList.add('dragging');
        }
        if (isDraggingMap) {
          const tilePx = getTilePx();
          const dx = (e.clientX - dragStart.x) / tilePx;
          const dy = (e.clientY - dragStart.y) / tilePx;
          camera.x = dragStart.camX - dx;
          camera.y = dragStart.camY - dy;
          clampCamera();
          positionActivePopup();
          if (!isTouch) {
            const rect = worldCanvas.getBoundingClientRect();
            const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);
            hoverWorld.x = tx;
            hoverWorld.y = ty;
            hoverWorld.valid = true;
          }
          return;
        }
      }

      if (e.target === worldCanvas && e.pointerType === 'mouse') {
        const rect = worldCanvas.getBoundingClientRect();
        const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);
        hoverWorld.x = tx;
        hoverWorld.y = ty;
        hoverWorld.valid = true;
        updateHoverInspector(e);
      }
    });

    function handlePointerRelease(e) {
      if (isDraggingMinimap && (minimapPointerId === null || e.pointerId === minimapPointerId)) {
        isDraggingMinimap = false;
        minimapPointerId = null;
      }

      const wasTracked = activePointers.delete(e.pointerId);

      // Clean exit from two-finger pinch without jumping camera when 1 finger stays down
      if (isPinching) {
        if (activePointers.size < 2) {
          isPinching = false;
          if (activePointers.size === 1) {
            const [remId, remPt] = activePointers.entries().next().value;
            primaryPointerId = remId;
            pointerDownOnMap = true;
            isDraggingMap = true;
            dragStart.x = remPt.x;
            dragStart.y = remPt.y;
            dragStart.camX = camera.x;
            dragStart.camY = camera.y;
          } else {
            primaryPointerId = null;
            pointerDownOnMap = false;
            isDraggingMap = false;
          }
        }
        return;
      }

      if (rightDownOnMap && e.pointerId === primaryPointerId) {
        const wasBox = isBoxSelecting;
        const wasBoxMode = boxSelectMode;
        rightDownOnMap = false;
        isBoxSelecting = false;
        primaryPointerId = null;

        if (wasBox) {
          if (wasBoxMode) setBoxSelectMode(false);
          finishRightClickBoxSelect();
        } else if (wasBoxMode) {
          // Small tap while Box Select mode is active: treat as single-tap box around finger or cancel
          const pad = 28;
          boxStartScreen.x = e.clientX - pad;
          boxStartScreen.y = e.clientY - pad;
          boxCurScreen.x = e.clientX + pad;
          boxCurScreen.y = e.clientY + pad;
          setBoxSelectMode(false);
          finishRightClickBoxSelect();
        } else {
          if (placingBuildingType || movingVillagerId || movingSquadMode) {
            cancelActiveMode();
          } else {
            handleMapRightClick(e);
          }
        }
        return;
      }

      if (pointerDownOnMap && e.pointerId === primaryPointerId) {
        const wasDrag = isDraggingMap;
        const wasGhostDrag = isDraggingBuildGhost;
        pointerDownOnMap = false;
        isDraggingMap = false;
        isDraggingBuildGhost = false;
        primaryPointerId = null;
        worldCanvas.classList.remove('dragging');

        if (!wasDrag && !wasGhostDrag && wasTracked && (e.pointerType !== 'mouse' || e.button === 0)) {
          handleMapLeftClick(e, e.pointerType === 'touch');
        }
      }
    }

    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);

    // Mouse-wheel zoom in (capped at spawn-area MIN_ZOOM = 1.0)
    worldCanvas.addEventListener(
      'wheel',
      (e) => {
        if (!isActive || !world) return;
        e.preventDefault();
        const rect = worldCanvas.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const beforeTile = screenToTile(mouseX, mouseY);
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom * factor));
        if (nextZoom === camera.zoom) return;
        camera.zoom = nextZoom;

        const tilePx = getTilePx();
        camera.x = beforeTile.tx - (mouseX - rect.width / 2) / tilePx;
        camera.y = beforeTile.ty - (mouseY - rect.height / 2) / tilePx;
        clampCamera();
        updateZoomButtons();
        positionActivePopup();
      },
      { passive: false }
    );

    // Top-right minimap click & touch-drag to jump POV
    minimapCanvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      try {
        minimapCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      isDraggingMinimap = true;
      minimapPointerId = e.pointerId;
      jumpToMinimapEvent(e);
    });

    // Left-side Build button, Box-Select Mode toggle & Placement controls
    btnOpenBuild.addEventListener('click', (e) => {
      e.stopPropagation();
      openBuildMenu();
    });

    if (btnBoxSelect) {
      btnBoxSelect.addEventListener('click', (e) => {
        e.stopPropagation();
        e.currentTarget.blur();
        setBoxSelectMode(!boxSelectMode);
      });
    }

    btnBuildBack.addEventListener('click', (e) => {
      e.stopPropagation();
      closeBuildMenu();
    });

    if (btnConfirmPlace) {
      btnConfirmPlace.addEventListener('click', (e) => {
        e.stopPropagation();
        e.currentTarget.blur();
        confirmPendingBuildPlacement(multiPlaceMode);
      });
    }

    if (btnMultiPlace) {
      btnMultiPlace.addEventListener('click', (e) => {
        e.stopPropagation();
        e.currentTarget.blur();
        multiPlaceMode = !multiPlaceMode;
        btnMultiPlace.classList.toggle('active', multiPlaceMode);
        btnMultiPlace.setAttribute('aria-pressed', String(multiPlaceMode));
      });
    }

    btnCancelPlace.addEventListener('click', (e) => {
      e.stopPropagation();
      cancelActiveMode();
    });

    elBuildMenu.addEventListener('pointerdown', (e) => e.stopPropagation());
    elPlacementBanner.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Villager / Miner "Go" click-to-move command
    btnVpopGo.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || !sim.selectedUnitId) return;
      const v = SIM.getUnitById(sim, sim.selectedUnitId);
      if (!v || !SIM.isWorkerType(v.type)) return;
      startUnitGoMode(v);
    });

    // Miner "Mine Gold" action button
    if (btnVpopMineGold) {
      btnVpopMineGold.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!sim || !sim.selectedUnitId) return;
        const unitId = sim.selectedUnitId;
        if (netMode === 'guest') {
          window.AOE_NET.sendCommand('assign_miner', { unitId, task: 'mine_gold' });
          SIM.deselectAll(sim);
          hideAllPopups();
          return;
        }
        const res = SIM.assignMinerTask(sim, unitId, 'mine_gold');
        if (res.ok) {
          hideAllPopups();
          updateHudCounters();
        }
      });
    }

    // Villager action popup buttons
    const bindVillagerBtn = (btn, task) => {
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!sim || !sim.selectedUnitId) return;
        const unitId = sim.selectedUnitId;
        const u = SIM.getUnitById(sim, unitId);
        if (task === 'stop' && u && u.type === 'miner') {
          if (netMode === 'guest') {
            window.AOE_NET.sendCommand('assign_miner', { unitId, task: 'stop' });
            SIM.deselectAll(sim);
            hideAllPopups();
            return;
          }
          const res = SIM.assignMinerTask(sim, unitId, 'stop');
          if (res.ok) {
            hideAllPopups();
            updateHudCounters();
          }
          return;
        }
        if (netMode === 'guest') {
          window.AOE_NET.sendCommand('assign_villager', { unitId, task });
          SIM.deselectAll(sim);
          hideAllPopups();
          return;
        }
        const res = SIM.assignVillagerTask(sim, unitId, task);
        if (res.ok) {
          hideAllPopups();
          updateHudCounters();
        }
      });
    };
    bindVillagerBtn(btnVpopChop, 'chop');
    bindVillagerBtn(btnVpopBerries, 'berries');
    bindVillagerBtn(btnVpopFarm, 'farm');
    bindVillagerBtn(btnVpopMine, 'mine');
    bindVillagerBtn(btnVpopTrainMiner, 'train_miner');
    bindVillagerBtn(btnVpopTrainMelee, 'train_melee');
    bindVillagerBtn(btnVpopTrainArcher, 'train_archer');
    bindVillagerBtn(btnVpopTrainCavalry, 'train_cavalry');
    bindVillagerBtn(btnVpopTrainKnight, 'train_knight');
    bindVillagerBtn(btnVpopTrainChariot, 'train_chariot');
    bindVillagerBtn(btnVpopTrainSpartan, 'train_spartan');
    bindVillagerBtn(btnVpopTrainElephant, 'train_elephant');
    bindVillagerBtn(btnVpopTrainPriest, 'train_priest');
    bindVillagerBtn(btnVpopStop, 'stop');

    // Building popup buttons (Add Villager / Repair / Move)
    btnBpopAddVillager.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || !sim.selectedBuildingId) return;
      if (netMode === 'guest') {
        window.AOE_NET.sendCommand('queue_villager', { buildingId: sim.selectedBuildingId });
        return;
      }
      const res = SIM.queueVillagerAtBase(sim, sim.selectedBuildingId);
      if (res.ok) {
        refreshBasePopup();
        updateHudCounters();
      }
    });

    if (btnBpopRepair) {
      btnBpopRepair.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!sim || !sim.selectedBuildingId) return;
        const b = SIM.getBuildingById(sim, sim.selectedBuildingId);
        if (!b || b.ownerSlot !== mySlot) return;
        if (netMode === 'guest') {
          window.AOE_NET.sendCommand('repair_building', { buildingId: b.id });
          return;
        }
        const res = SIM.commandRepairBuilding(sim, mySlot, b.id);
        if (res.ok) {
          refreshBasePopup();
          updateHudCounters();
        } else if (res.reason) {
          sim.floatingTexts.push({
            x: b.x,
            y: b.y - b.radius - 0.5,
            text: res.reason,
            color: '#ff8a7a',
            age: 0,
            duration: 1.4,
          });
          if (window.AOE_AUDIO) window.AOE_AUDIO.play('error');
        }
      });
    }

    if (btnBpopMove) {
      btnBpopMove.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!sim || !sim.selectedBuildingId) return;
        const b = SIM.getBuildingById(sim, sim.selectedBuildingId);
        if (!b || b.ownerSlot !== mySlot || b.underConstruction || b.relocating) return;
        startRelocateBuilding(b);
      });
    }

    // Troop popup buttons (Go = move & fight anything seen; Attack = ignore all until destination)
    btnTpopGo.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || !sim.selectedUnitId) return;
      const u = SIM.getUnitById(sim, sim.selectedUnitId);
      if (!u || u.ownerSlot !== mySlot) return;
      startUnitGoMode(u, 'go');
    });

    btnTpopAttack.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || !sim.selectedUnitId) return;
      const u = SIM.getUnitById(sim, sim.selectedUnitId);
      if (!u || u.ownerSlot !== mySlot) return;
      startUnitGoMode(u, 'attack');
    });

    btnTpopStop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || !sim.selectedUnitId) return;
      if (netMode === 'guest') {
        window.AOE_NET.sendCommand('stop_unit', { unitId: sim.selectedUnitId });
      } else {
        SIM.stopMilitaryUnit(sim, sim.selectedUnitId);
      }
      refreshTroopPopup();
    });

    [elVillagerPopup, elBasePopup, elTroopPopup, elSquadPanel, elSquadBar].forEach((el) => {
      el.addEventListener('mousedown', (e) => e.stopPropagation());
    });

    // Squad panel buttons (Go, Attack, Stop, Disband)
    btnSqGo.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || sim.selectedSquadUnitIds.length === 0) return;
      startSquadGoMode('go');
    });

    btnSqAttack.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || sim.selectedSquadUnitIds.length === 0) return;
      startSquadGoMode('attack');
    });

    btnSqStop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim || sim.selectedSquadUnitIds.length === 0) return;
      if (netMode === 'guest') {
        window.AOE_NET.sendCommand('stop_squad', { unitIds: sim.selectedSquadUnitIds.slice() });
      } else {
        SIM.stopSquad(sim);
      }
      refreshSquadUI();
    });

    btnSqDisband.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sim) return;
      if (sim.activeSquadSlot) {
        const num = sim.activeSquadSlot;
        const keyLabel = num === 10 ? '0' : String(num);
        SIM.disbandSquad(sim, num);
        sim.floatingTexts.push({
          x: camera.x,
          y: camera.y - 1.5,
          text: t('squad_disbanded', { n: num, key: keyLabel }),
          color: '#f2d586',
          age: 0,
          duration: 1.4,
        });
      } else if (sim.selectedSquadUnitIds && sim.selectedSquadUnitIds.length > 0) {
        // Also allow disbanding/clearing an unsaved box selection (and detaching boxed units from any prior squad)
        const selectedSet = new Set(sim.selectedSquadUnitIds);
        for (const key of Object.keys(sim.squads)) {
          sim.squads[key] = sim.squads[key].filter((id) => !selectedSet.has(id));
          if (sim.squads[key].length === 0) delete sim.squads[key];
        }
        SIM.deselectAll(sim);
      }
      cancelActiveMode();
      refreshSquadUI();
    });

    // HUD buttons (blur after click so Space/Enter can never accidentally re-trigger them)
    btnToggleFog.addEventListener('click', (e) => {
      e.currentTarget.blur();
      fogEnabled = !fogEnabled;
      updateFogButton();
      rebuildMinimapBuffer(true);
    });

    btnNewSeed.addEventListener('click', (e) => {
      e.currentTarget.blur();
      if (!currentConfig) return;
      loadWorld(currentConfig);
    });

    btnZoomIn.addEventListener('click', (e) => {
      e.currentTarget.blur();
      adjustZoom(1.25);
    });
    btnZoomOut.addEventListener('click', (e) => {
      e.currentTarget.blur();
      adjustZoom(1 / 1.25);
    });

    btnResetCam.addEventListener('click', (e) => {
      e.currentTarget.blur();
      if (!world) return;
      const myBase = SIM.getOwnedBuildings(sim, mySlot, 'base')[0];
      camera.x = myBase ? myBase.x : world.spawnOrigin.tx + 0.5;
      camera.y = myBase ? myBase.y : world.spawnOrigin.ty + 0.5;
      camera.zoom = MIN_ZOOM;
      clampCamera();
      updateZoomButtons();
      positionActivePopup();
    });

    // Exit & Game Over modals
    btnExitGame.addEventListener('click', (e) => {
      e.currentTarget.blur();
      openExitModal();
    });
    btnExitYes.addEventListener('click', exitToMainMenu);
    btnExitNo.addEventListener('click', closeExitModal);
    elExitModal.addEventListener('click', (e) => {
      if (e.target === elExitModal) closeExitModal();
    });

    btnGameOverMenu.addEventListener('click', exitToMainMenu);
    btnGameOverReplay.addEventListener('click', () => {
      elGameOverModal.classList.add('hidden');
      if (currentConfig) loadWorld(currentConfig);
    });

    document.addEventListener('keydown', (e) => {
      if (!isActive || !sim) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        if (!elExitModal.classList.contains('hidden')) {
          closeExitModal();
        } else if (placingBuildingType || movingVillagerId || movingSquadMode || boxSelectMode) {
          cancelActiveMode();
        } else if (!elBuildMenu.classList.contains('hidden')) {
          closeBuildMenu();
        } else if (sim.selectedUnitId || sim.selectedBuildingId || sim.selectedSquadUnitIds.length > 0) {
          SIM.deselectAll(sim);
          hideAllPopups();
          refreshSquadUI();
        } else {
          openExitModal();
        }
        return;
      }

      // Squad hotkeys 1-9 and 0 (= Squad 10)
      if (!sim.gameOver && elExitModal.classList.contains('hidden') && /^[0-9]$/.test(e.key)) {
        const slotNum = e.key === '0' ? 10 : Number(e.key);
        handleSquadKey(slotNum);
        return;
      }

      // 'B' hotkey toggles Build menu
      if (!sim.gameOver && elExitModal.classList.contains('hidden') && (e.key === 'b' || e.key === 'B')) {
        if (elBuildMenu.classList.contains('hidden')) openBuildMenu();
        else closeBuildMenu();
      }
    });
  }

  // Build Menu, Tablet Box-Select Mode & Two-Step Placement Mode
  function setBoxSelectMode(enabled) {
    const next = Boolean(enabled);
    if (next) {
      cancelActiveMode();
      closeBuildMenu();
      hideAllPopups();
      boxSelectMode = true;
      if (btnBoxSelect) {
        btnBoxSelect.classList.add('active');
        btnBoxSelect.setAttribute('aria-pressed', 'true');
      }
      if (btnConfirmPlace) btnConfirmPlace.classList.add('hidden');
      if (btnMultiPlace) btnMultiPlace.classList.add('hidden');
      elPlacementText.textContent = t('box_select_banner');
      elPlacementBanner.classList.remove('hidden');
      if (worldCanvas) worldCanvas.style.cursor = 'crosshair';
    } else {
      boxSelectMode = false;
      if (btnBoxSelect) {
        btnBoxSelect.classList.remove('active');
        btnBoxSelect.setAttribute('aria-pressed', 'false');
      }
      if (!placingBuildingType && !movingVillagerId && !movingSquadMode) {
        elPlacementBanner.classList.add('hidden');
        if (worldCanvas) worldCanvas.style.cursor = '';
      }
    }
  }

  function updateTouchPlaceConfirmState() {
    if (!btnConfirmPlace || !placingBuildingType || !sim) return;
    if (!hoverWorld.valid) {
      btnConfirmPlace.disabled = true;
      return;
    }
    const snapped = SIM.snapBuildingPos(placingBuildingType, hoverWorld.x, hoverWorld.y);
    const check = relocatingBuildingId
      ? SIM.canPlaceBuilding(sim, mySlot, placingBuildingType, snapped.x, snapped.y, {
          ignoreBuildingId: relocatingBuildingId,
          skipCostCheck: true,
          skipVillagerCheck: true,
        })
      : SIM.canPlaceBuilding(sim, mySlot, placingBuildingType, snapped.x, snapped.y);
    btnConfirmPlace.disabled = !check.ok;
  }

  function executePlaceAt(typeToPlace, tx, ty, keepOpen) {
    if (!sim || !typeToPlace) return;

    // Relocate existing building mode (5s rebuild by dispatched villager)
    if (relocatingBuildingId) {
      const targetBid = relocatingBuildingId;
      if (netMode === 'guest') {
        const check = SIM.canPlaceBuilding(sim, mySlot, typeToPlace, tx, ty, {
          ignoreBuildingId: targetBid,
          skipCostCheck: true,
          skipVillagerCheck: true,
        });
        if (check.ok) {
          window.AOE_NET.sendCommand('move_building', { buildingId: targetBid, x: check.x, y: check.y });
          cancelPlacement();
        } else {
          sim.floatingTexts.push({
            x: tx,
            y: ty - 0.6,
            text: check.reason,
            color: '#ff8a7a',
            age: 0,
            duration: 1.4,
          });
        }
        return;
      }

      const res = SIM.commandMoveBuilding(sim, mySlot, targetBid, tx, ty);
      if (res.ok) {
        cancelPlacement();
        updateHudCounters();
      } else {
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.6,
          text: res.reason,
          color: '#ff8a7a',
          age: 0,
          duration: 1.4,
        });
        if (window.AOE_AUDIO) window.AOE_AUDIO.play('error');
      }
      return;
    }

    if (netMode === 'guest') {
      const check = SIM.canPlaceBuilding(sim, mySlot, typeToPlace, tx, ty);
      if (check.ok) {
        window.AOE_NET.sendCommand('place_building', { typeId: typeToPlace, x: check.x, y: check.y });
        if (!keepOpen) cancelPlacement();
      } else {
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.6,
          text: check.reason,
          color: '#ff8a7a',
          age: 0,
          duration: 1.4,
        });
      }
      return;
    }

    const res = SIM.placeBuilding(sim, mySlot, typeToPlace, tx, ty);
    if (res.ok) {
      const def = SIM.getBuildingDef(typeToPlace);
      const me = SIM.getPlayerBySlot(sim, mySlot);
      const canPlaceAnother =
        keepOpen &&
        def &&
        me &&
        me.resources.wood >= (def.woodCost || 0) &&
        me.resources.iron >= (def.ironCost || 0) &&
        SIM.countAvailableBuilderVillagers(sim, mySlot) > 0;
      if (!canPlaceAnother) {
        cancelPlacement();
      } else {
        // Offset preview slightly so next multi-placed building sits neatly adjacent
        hoverWorld.x = res.building.x + (def.radius * 2 + 0.2);
        hoverWorld.y = res.building.y;
        hoverWorld.valid = true;
        updateTouchPlaceConfirmState();
      }
      rebuildMinimapBuffer(true);
      updateHudCounters();
    } else {
      sim.floatingTexts.push({
        x: tx,
        y: ty - 0.6,
        text: res.reason,
        color: '#ff8a7a',
        age: 0,
        duration: 1.4,
      });
      if (window.AOE_AUDIO) window.AOE_AUDIO.play('error');
    }
  }

  function confirmPendingBuildPlacement(keepOpen) {
    if (!placingBuildingType || !hoverWorld.valid) return;
    executePlaceAt(placingBuildingType, hoverWorld.x, hoverWorld.y, Boolean(keepOpen));
  }

  function openBuildMenu() {
    cancelPlacement();
    renderBuildList();
    elBuildMenu.classList.remove('hidden');
    btnOpenBuild.classList.add('hidden');
    if (btnBoxSelect) btnBoxSelect.classList.add('hidden');
  }

  function closeBuildMenu() {
    elBuildMenu.classList.add('hidden');
    btnOpenBuild.classList.remove('hidden');
    if (btnBoxSelect) btnBoxSelect.classList.remove('hidden');
  }

  function getBuildingSummaryForSociety(b, socId) {
    if (I18N) return I18N.buildingSummary(b.id, socId);
    if (b.id === 'hut' && socId === 'india') return '+7 Max Population (cap 170)';
    if (b.id === 'farm' && socId === 'china') return '10 Food / 20s (2× China bonus)';
    if (b.id === 'mine' && socId === 'china') return '2 Iron / sec (2× China bonus)';
    if (b.id === 'archery_academy' && socId === 'mongolia') return 'Mounted Archers (fast · 15 Iron)';
    if (b.id === 'horse_field' && socId === 'france') return 'Cavalry & Armored Knights';
    if (b.id === 'horse_field' && socId === 'mongolia') return 'Cavalry (-5 Iron/min upkeep)';
    return b.summary;
  }

  function renderBuildList() {
    if (!sim || !elBuildList) return;
    const me = SIM.getPlayerBySlot(sim, mySlot);
    const wood = me ? me.resources.wood : 0;
    const iron = me ? me.resources.iron : 0;
    const mySocId = SIM.getPlayerSocietyId(sim, mySlot) || 'default';
    const langTag = I18N ? I18N.getLang() : 'en';
    const listSig = `${mySocId}|${langTag}`;
    const availBuildings = SIM.getAvailableBuildingsForPlayer(sim, mySlot);

    // Create building buttons ONCE per society+language so live ticks never destroy DOM nodes mid-click or flash hover
    if (elBuildList.dataset.societyId !== listSig || elBuildList.children.length !== availBuildings.length) {
      elBuildList.dataset.societyId = listSig;
      elBuildList.innerHTML = '';
      availBuildings.forEach((b) => {
        const woodCost = b.woodCost || 0;
        const ironCost = b.ironCost || 0;
        const costText = I18N ? I18N.costText(woodCost, ironCost) : ironCost > 0 ? `${woodCost} Wood · ${ironCost} Iron` : `${woodCost} Wood`;
        const bName = I18N ? I18N.buildingName(b.id) : b.name;
        const descText = getBuildingSummaryForSociety(b, mySocId);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'build-item';
        btn.dataset.buildingId = b.id;
        btn.innerHTML = `
          <div class="build-item-top">
            <span class="build-item-name">${escapeHtml(bName)}</span>
            <span class="build-item-cost">${escapeHtml(costText)}</span>
          </div>
          <div class="build-item-desc">${escapeHtml(descText)}</div>
        `;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.currentTarget.blur();
          startPlacement(b.id);
        });
        elBuildList.appendChild(btn);
      });
    }

    // Patch affordability & active state cleanly in place
    availBuildings.forEach((b, idx) => {
      const btn = elBuildList.children[idx];
      if (!btn) return;
      const woodCost = b.woodCost || 0;
      const ironCost = b.ironCost || 0;
      const canAfford = wood >= woodCost && iron >= ironCost;
      btn.disabled = !canAfford;
      btn.classList.toggle('active', placingBuildingType === b.id);
    });
  }

  function startPlacement(typeId) {
    const def = SIM.getBuildingDef(typeId);
    if (!def) return;
    cancelActiveMode();
    SIM.deselectAll(sim);
    hideAllPopups();
    refreshSquadUI();
    closeBuildMenu();
    placingBuildingType = typeId;
    multiPlaceMode = false;
    const isTouch =
      lastPointerType === 'touch' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

    // Seed preview ghost right near camera center on touch so player sees footprint immediately and can drag/tap to adjust!
    if (isTouch || !hoverWorld.valid) {
      hoverWorld.x = camera.x;
      hoverWorld.y = camera.y;
      hoverWorld.valid = true;
    }

    const costLabel = I18N ? I18N.costText(def.woodCost, def.ironCost) : `${def.woodCost} Wood`;
    const bName = I18N ? I18N.buildingName(def.id) : def.name;
    elPlacementText.textContent = isTouch
      ? t('touch_place_banner', { name: bName, cost: costLabel })
      : t('placing_banner', { name: bName, cost: costLabel });

    if (btnConfirmPlace) {
      btnConfirmPlace.classList.remove('hidden');
      updateTouchPlaceConfirmState();
    }
    if (btnMultiPlace) {
      btnMultiPlace.classList.remove('hidden');
      btnMultiPlace.classList.remove('active');
      btnMultiPlace.setAttribute('aria-pressed', 'false');
    }
    elPlacementBanner.classList.remove('hidden');
    worldCanvas.style.cursor = 'crosshair';
  }

  function startRelocateBuilding(building) {
    if (!building) return;
    const def = SIM.getBuildingDef(building.type);
    if (!def) return;
    cancelActiveMode();
    SIM.deselectAll(sim);
    hideAllPopups();
    refreshSquadUI();
    closeBuildMenu();
    relocatingBuildingId = building.id;
    placingBuildingType = building.type;
    multiPlaceMode = false;
    const isTouch =
      lastPointerType === 'touch' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

    hoverWorld.x = building.x + def.radius * 2 + 1;
    hoverWorld.y = building.y;
    hoverWorld.valid = true;

    const bName = I18N ? I18N.buildingName(def.id) : def.name;
    elPlacementText.textContent = isTouch
      ? t('touch_move_building_banner', { name: bName })
      : t('move_building_banner', { name: bName });

    if (btnConfirmPlace) {
      btnConfirmPlace.classList.remove('hidden');
      updateTouchPlaceConfirmState();
    }
    if (btnMultiPlace) {
      btnMultiPlace.classList.add('hidden');
    }
    elPlacementBanner.classList.remove('hidden');
    worldCanvas.style.cursor = 'crosshair';
  }

  function startUnitGoMode(u, mode = 'go') {
    cancelActiveMode();
    closeBuildMenu();
    hideAllPopups();
    movingVillagerId = u.id;
    movingCommandMode = mode === 'attack' ? 'attack' : 'go';
    const name =
      u.type === 'villager'
        ? I18N
          ? `${I18N.unitName('villager')} ${u.label.replace(/\D+/g, '') || ''}`.trim()
          : u.label
        : I18N
        ? I18N.unitName(u.type, u.isMountedArcher)
        : UNIT_TYPES[u.type].name;
    if (SIM.isWorkerType(u.type)) {
      elPlacementText.textContent = t('cmd_villager_go', { name });
    } else if (movingCommandMode === 'attack') {
      elPlacementText.textContent = t('cmd_unit_attack', { name });
    } else {
      elPlacementText.textContent = t('cmd_unit_go', { name });
    }
    if (btnConfirmPlace) btnConfirmPlace.classList.add('hidden');
    if (btnMultiPlace) btnMultiPlace.classList.add('hidden');
    elPlacementBanner.classList.remove('hidden');
    worldCanvas.style.cursor = 'crosshair';
  }

  function startSquadGoMode(mode = 'go') {
    placingBuildingType = null;
    movingVillagerId = null;
    boxSelectMode = false;
    if (btnBoxSelect) {
      btnBoxSelect.classList.remove('active');
      btnBoxSelect.setAttribute('aria-pressed', 'false');
    }
    closeBuildMenu();
    movingSquadMode = true;
    movingCommandMode = mode === 'attack' ? 'attack' : 'go';
    const label = sim.activeSquadSlot
      ? t('squad_n', { n: sim.activeSquadSlot })
      : t('n_units', { n: sim.selectedSquadUnitIds.length });
    elPlacementText.textContent =
      movingCommandMode === 'attack'
        ? t('cmd_squad_attack', { label })
        : t('cmd_squad_go', { label });
    if (btnConfirmPlace) btnConfirmPlace.classList.add('hidden');
    if (btnMultiPlace) btnMultiPlace.classList.add('hidden');
    elPlacementBanner.classList.remove('hidden');
    worldCanvas.style.cursor = 'crosshair';
  }

  function cancelActiveMode() {
    if (movingVillagerId && sim) {
      SIM.deselectAll(sim);
    }
    placingBuildingType = null;
    relocatingBuildingId = null;
    multiPlaceMode = false;
    boxSelectMode = false;
    isDraggingBuildGhost = false;
    movingVillagerId = null;
    movingSquadMode = false;
    movingCommandMode = 'go';
    if (btnBoxSelect) {
      btnBoxSelect.classList.remove('active');
      btnBoxSelect.setAttribute('aria-pressed', 'false');
    }
    if (btnConfirmPlace) btnConfirmPlace.classList.add('hidden');
    if (btnMultiPlace) {
      btnMultiPlace.classList.add('hidden');
      btnMultiPlace.classList.remove('active');
      btnMultiPlace.setAttribute('aria-pressed', 'false');
    }
    elPlacementBanner.classList.add('hidden');
    if (worldCanvas) worldCanvas.style.cursor = '';
  }

  function finishRightClickBoxSelect() {
    if (!sim || !world || sim.gameOver) return;
    const rect = worldCanvas.getBoundingClientRect();
    const a = screenToTile(boxStartScreen.x - rect.left, boxStartScreen.y - rect.top);
    const b = screenToTile(boxCurScreen.x - rect.left, boxCurScreen.y - rect.top);
    const minX = Math.min(a.tx, b.tx);
    const maxX = Math.max(a.tx, b.tx);
    const minY = Math.min(a.ty, b.ty);
    const maxY = Math.max(a.ty, b.ty);

    cancelActiveMode();
    hideAllPopups();
    const boxed = SIM.selectUnitsInBox(sim, minX, minY, maxX, maxY, mySlot);
    if (boxed.length === 0) {
      refreshSquadUI();
      return;
    }
    refreshSquadUI();
  }

  function handleSquadKey(slotNum) {
    if (!sim) return;
    const keyLabel = slotNum === 10 ? '0' : String(slotNum);
    // If the user has an unsaved boxed selection, assign it to this squad slot
    if (sim.selectedSquadUnitIds.length > 0 && sim.activeSquadSlot === null) {
      if (SIM.assignSquad(sim, slotNum)) {
        if (window.AOE_AUDIO) window.AOE_AUDIO.play('squad');
        sim.floatingTexts.push({
          x: camera.x,
          y: camera.y - 1.5,
          text: t('squad_created', { n: slotNum, key: keyLabel }),
          color: '#f2d586',
          age: 0,
          duration: 1.4,
        });
        refreshSquadUI();
      }
      return;
    }

    // Otherwise recall an existing squad by its number
    if (SIM.recallSquad(sim, slotNum)) {
      if (window.AOE_AUDIO) window.AOE_AUDIO.play('select');
      cancelActiveMode();
      hideAllPopups();
      refreshSquadUI();
    }
  }

  function refreshSquadUI() {
    if (!sim || !elSquadPanel || !elSquadBar) return;
    SIM.pruneSquads(sim);

    // 1. Render saved Squads hotbar strip (only update DOM when squad membership/selection changes)
    const savedKeys = Object.keys(sim.squads)
      .map(Number)
      .sort((a, b) => a - b);

    const squadBarSig = savedKeys
      .map((num) => `${num}:${sim.squads[num].length}:${sim.activeSquadSlot === num ? 1 : 0}`)
      .join('|');

    if (squadBarSig !== lastSquadBarSig) {
      lastSquadBarSig = squadBarSig;
      if (savedKeys.length === 0) {
        elSquadBar.classList.add('hidden');
        elSquadBar.innerHTML = '';
      } else {
        elSquadBar.classList.remove('hidden');
        elSquadBar.innerHTML = '';
        savedKeys.forEach((num) => {
          const keyLabel = num === 10 ? '0' : String(num);
          const count = sim.squads[num].length;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `squad-pill${sim.activeSquadSlot === num ? ' active' : ''}`;
          btn.title = `Press ${keyLabel} to call Squad ${num} (${count} units)`;
          btn.innerHTML = `<kbd>${keyLabel}</kbd><span>· ${count}</span>`;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            SIM.recallSquad(sim, num);
            cancelActiveMode();
            hideAllPopups();
            refreshSquadUI();
          });
          elSquadBar.appendChild(btn);
        });
      }
    }

    // 2. Render Squad Command Panel if units are boxed or a squad is recalled
    const selectedIds = sim.selectedSquadUnitIds;
    if (selectedIds.length === 0) {
      elSquadPanel.classList.add('hidden');
      return;
    }

    elSquadPanel.classList.remove('hidden');
    const members = selectedIds.map((id) => SIM.getUnitById(sim, id)).filter(Boolean);
    const mySocId = SIM.getPlayerSocietyId(sim, mySlot);
    const counts = {
      villager: 0,
      miner: 0,
      melee: 0,
      archer: 0,
      cavalry: 0,
      knight: 0,
      chariot: 0,
      spartan: 0,
      elephant_rider: 0,
      priest: 0,
    };
    members.forEach((u) => {
      if (counts[u.type] !== undefined) counts[u.type]++;
    });
    const parts = [];
    const uLbl = (id, isMA = false) => (I18N ? I18N.unitName(id, isMA) : id);
    if (counts.villager) parts.push(`${counts.villager} ${uLbl('villager')}`);
    if (counts.miner) parts.push(`${counts.miner} ${uLbl('miner')}`);
    if (counts.melee) parts.push(`${counts.melee} ${uLbl('melee')}`);
    if (counts.archer) parts.push(`${counts.archer} ${uLbl('archer', mySocId === 'mongolia')}`);
    if (counts.cavalry) parts.push(`${counts.cavalry} ${uLbl('cavalry')}`);
    if (counts.knight) parts.push(`${counts.knight} ${uLbl('knight')}`);
    if (counts.chariot) parts.push(`${counts.chariot} ${uLbl('chariot')}`);
    if (counts.spartan) parts.push(`${counts.spartan} ${uLbl('spartan')}`);
    if (counts.elephant_rider) parts.push(`${counts.elephant_rider} ${uLbl('elephant_rider')}`);
    if (counts.priest) parts.push(`${counts.priest} ${uLbl('priest')}`);

    const isNamed = sim.activeSquadSlot !== null;
    const slotKeyLabel = sim.activeSquadSlot === 10 ? '0' : String(sim.activeSquadSlot);
    elSqTitle.textContent = isNamed
      ? t('squad_key_title', { n: sim.activeSquadSlot, key: slotKeyLabel })
      : members.length === 1
      ? t('unit_boxed')
      : t('units_boxed', { n: members.length });
    elSqCount.textContent = `${members.length} / ${SIM.MAX_SQUAD_SIZE}`;
    elSqSummary.textContent = parts.join(' · ') || t('empty');

    // Show key assignment row when unsaved box draft; ALWAYS keep Disband visible inside the 2x2 command grid
    elSqAssignRow.classList.toggle('hidden', isNamed);
    btnSqDisband.classList.remove('hidden');
    const disbandLabel = btnSqDisband.querySelector('span');
    if (disbandLabel) {
      disbandLabel.textContent = isNamed ? t('disband') : t('disband_clear');
    }
    elSqHint.textContent = isNamed
      ? t('squad_hint_named', { key: slotKeyLabel })
      : t('squad_hint_draft');

    if (!isNamed) {
      const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      if (elSqKeyGrid.children.length !== order.length) {
        elSqKeyGrid.innerHTML = '';
        order.forEach((num) => {
          const keyLabel = num === 10 ? '0' : String(num);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sq-key-btn';
          btn.textContent = keyLabel;
          btn.title = `Assign as Squad ${num} (key ${keyLabel})`;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            handleSquadKey(num);
          });
          elSqKeyGrid.appendChild(btn);
        });
      }
      order.forEach((num, idx) => {
        const btn = elSqKeyGrid.children[idx];
        if (btn) btn.classList.toggle('occupied', Boolean(sim.squads[num]));
      });
    }
  }

  function cancelPlacement() {
    cancelActiveMode();
  }

  function handleMapLeftClick(e, isTouch = false) {
    if (!sim || !world || sim.gameOver) return;
    const rect = worldCanvas.getBoundingClientRect();
    const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);

    // 0a. Squad Go / Attack destination mode
    if (movingSquadMode) {
      let ok = false;
      if (netMode === 'guest') {
        const ids = sim.selectedSquadUnitIds.slice();
        ok = ids.length > 0 && world.terrain[Math.floor(ty) * world.width + Math.floor(tx)] !== TERRAIN.MOUNTAIN;
        if (ok) {
          window.AOE_NET.sendCommand('command_squad_move', {
            unitIds: ids,
            x: tx,
            y: ty,
            mode: movingCommandMode,
          });
        }
      } else {
        ok = SIM.commandSquadMove(sim, tx, ty, movingCommandMode);
      }
      if (ok) {
        if (window.AOE_AUDIO) {
          window.AOE_AUDIO.play('command');
        }
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.3,
          text: movingCommandMode === 'attack' ? t('ft_squad_atk') : t('ft_squad_go'),
          color: movingCommandMode === 'attack' ? '#ff9b85' : '#f2d586',
          age: 0,
          duration: 1.1,
        });
        movingSquadMode = false;
        movingCommandMode = 'go';
        elPlacementBanner.classList.add('hidden');
        worldCanvas.style.cursor = '';
      } else {
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.3,
          text: t('ft_impassable'),
          color: '#ff8a7a',
          age: 0,
          duration: 1.1,
        });
      }
      return;
    }

    // 0b. Single-Unit Go / Attack destination mode (works for Villagers AND all Military Troops)
    if (movingVillagerId) {
      const targetUnit = SIM.getUnitById(sim, movingVillagerId);
      let ok = false;
      if (targetUnit) {
        if (netMode === 'guest') {
          ok = world.terrain[Math.floor(ty) * world.width + Math.floor(tx)] !== TERRAIN.MOUNTAIN;
          if (ok) {
            if (targetUnit.type === 'villager') {
              window.AOE_NET.sendCommand('move_villager', { unitId: movingVillagerId, x: tx, y: ty });
            } else if (targetUnit.type === 'miner') {
              window.AOE_NET.sendCommand('move_miner', { unitId: movingVillagerId, x: tx, y: ty });
            } else {
              window.AOE_NET.sendCommand('move_unit', {
                unitId: movingVillagerId,
                x: tx,
                y: ty,
                mode: movingCommandMode,
              });
            }
          }
        } else {
          ok =
            targetUnit.type === 'villager'
              ? SIM.commandVillagerMove(sim, movingVillagerId, tx, ty)
              : targetUnit.type === 'miner'
              ? SIM.commandMinerMove(sim, movingVillagerId, tx, ty)
              : SIM.commandUnitMove(sim, movingVillagerId, tx, ty, movingCommandMode);
        }
      }
      if (ok) {
        const isWorker = targetUnit && SIM.isWorkerType(targetUnit.type);
        const isAttack = targetUnit && !isWorker && movingCommandMode === 'attack';
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.3,
          text: isAttack ? t('ft_unit_atk') : !isWorker ? t('ft_unit_go') : t('ft_moving_here'),
          color: isAttack ? '#ff9b85' : '#f2d586',
          age: 0,
          duration: 1.0,
        });
        SIM.deselectAll(sim);
        movingVillagerId = null;
        movingCommandMode = 'go';
        elPlacementBanner.classList.add('hidden');
        worldCanvas.style.cursor = '';
      } else {
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.3,
          text: t('ft_impassable'),
          color: '#ff8a7a',
          age: 0,
          duration: 1.1,
        });
      }
      return;
    }

    // 1. Building placement mode (Desktop: immediate place + Shift multi; Touch: two-step preview -> Confirm button or tap preview again!)
    if (placingBuildingType) {
      if (isTouch) {
        const snappedTap = SIM.snapBuildingPos(placingBuildingType, tx, ty);
        const snappedCur = hoverWorld.valid ? SIM.snapBuildingPos(placingBuildingType, hoverWorld.x, hoverWorld.y) : null;
        // Tapping directly on the already-positioned preview ghost confirms placement; tapping elsewhere moves the preview!
        if (snappedCur && Math.hypot(snappedTap.x - snappedCur.x, snappedTap.y - snappedCur.y) <= 0.85) {
          executePlaceAt(placingBuildingType, snappedCur.x, snappedCur.y, multiPlaceMode);
        } else {
          hoverWorld.x = tx;
          hoverWorld.y = ty;
          hoverWorld.valid = true;
          updateTouchPlaceConfirmState();
        }
        return;
      }
      executePlaceAt(placingBuildingType, tx, ty, Boolean(e.shiftKey || multiPlaceMode));
      return;
    }

    // 2. Click on a Unit (Generous hit radius for touch fingers so 1.0x zoom selection is effortless)
    const hitRadius = isTouch ? Math.max(1.75, 36 / getTilePx()) : Math.max(1.15, 22 / getTilePx());
    const prevSelectedId = sim.selectedUnitId;
    const prevSelectedUnit = prevSelectedId ? SIM.getUnitById(sim, prevSelectedId) : null;

    const unpausePrevIfGuest = (nextId) => {
      if (
        netMode === 'guest' &&
        prevSelectedUnit &&
        SIM.isWorkerType(prevSelectedUnit.type) &&
        prevSelectedUnit.ownerSlot === mySlot &&
        prevSelectedUnit.id !== nextId
      ) {
        window.AOE_NET.sendCommand('pause_villager', { unitId: prevSelectedUnit.id, paused: false });
      }
    };

    const clickedOwnUnit = SIM.findUnitAtWorldPos(sim, tx, ty, mySlot, hitRadius);
    if (clickedOwnUnit) {
      unpausePrevIfGuest(clickedOwnUnit.id);
      SIM.selectUnit(sim, clickedOwnUnit.id);
      if (netMode === 'guest' && SIM.isWorkerType(clickedOwnUnit.type)) {
        window.AOE_NET.sendCommand('pause_villager', { unitId: clickedOwnUnit.id, paused: true });
      }
      hideAllPopups();
      refreshSquadUI();
      if (SIM.isWorkerType(clickedOwnUnit.type)) {
        showVillagerPopup(clickedOwnUnit);
      } else {
        showTroopPopup(clickedOwnUnit);
      }
      return;
    }

    const clickedAnyUnit = SIM.findUnitAtWorldPos(sim, tx, ty, null, hitRadius);
    if (clickedAnyUnit) {
      unpausePrevIfGuest(null);
      SIM.selectUnit(sim, clickedAnyUnit.id);
      hideAllPopups();
      refreshSquadUI();
      if (SIM.isWorkerType(clickedAnyUnit.type)) {
        showVillagerPopup(clickedAnyUnit);
      } else {
        showTroopPopup(clickedAnyUnit);
      }
      return;
    }

    // 3. Click on ANY building (displays building type & HP; own Base also offers Add Villager)
    const clickedBuilding = SIM.findBuildingAtWorldPos(sim, tx, ty, null);
    if (clickedBuilding) {
      unpausePrevIfGuest(null);
      SIM.selectBuilding(sim, clickedBuilding.id);
      hideAllPopups();
      refreshSquadUI();
      showBuildingPopup(clickedBuilding);
      return;
    }

    // 4. Clicked off onto empty map -> deselect (unpauses any paused villager!)
    if (sim.selectedUnitId || sim.selectedBuildingId || sim.selectedSquadUnitIds.length > 0) {
      unpausePrevIfGuest(null);
      SIM.deselectAll(sim);
      hideAllPopups();
      refreshSquadUI();
    }
  }

  function handleMapRightClick(e) {
    if (!sim || !world || sim.gameOver) return;
    const rect = worldCanvas.getBoundingClientRect();
    const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);

    // If a squad is selected, right-click moves the entire squad as 1 unit (Go mode)
    if (sim.selectedSquadUnitIds.length > 0) {
      let ok = false;
      if (netMode === 'guest') {
        ok = world.terrain[Math.floor(ty) * world.width + Math.floor(tx)] !== TERRAIN.MOUNTAIN;
        if (ok) {
          window.AOE_NET.sendCommand('command_squad_move', {
            unitIds: sim.selectedSquadUnitIds.slice(),
            x: tx,
            y: ty,
            mode: 'go',
          });
        }
      } else {
        ok = SIM.commandSquadMove(sim, tx, ty, 'go');
      }
      if (ok) {
        if (window.AOE_AUDIO) {
          window.AOE_AUDIO.play('command');
        }
        sim.floatingTexts.push({
          x: tx,
          y: ty - 0.3,
          text: t('ft_squad_go'),
          color: '#f2d586',
          age: 0,
          duration: 1.0,
        });
      }
      return;
    }

    if (!sim.selectedUnitId) return;
    const u = SIM.getUnitById(sim, sim.selectedUnitId);
    if (!u || u.ownerSlot !== mySlot || SIM.isWorkerType(u.type)) return;

    const enemyUnit = SIM.findEnemyUnitAtWorldPos(sim, tx, ty, mySlot, 1.5);
    if (enemyUnit) {
      if (netMode === 'guest') window.AOE_NET.sendCommand('attack_unit', { unitId: u.id, targetUnitId: enemyUnit.id });
      else SIM.commandUnitAttackUnit(sim, u.id, enemyUnit.id);
      refreshTroopPopup();
      return;
    }
    const enemyBld = SIM.findEnemyBuildingAtWorldPos(sim, tx, ty, mySlot);
    if (enemyBld) {
      if (netMode === 'guest') window.AOE_NET.sendCommand('attack_building', { unitId: u.id, targetBuildingId: enemyBld.id });
      else SIM.commandUnitAttackBuilding(sim, u.id, enemyBld.id);
      refreshTroopPopup();
      return;
    }
    if (netMode === 'guest') window.AOE_NET.sendCommand('move_unit', { unitId: u.id, x: tx, y: ty, mode: 'go' });
    else SIM.commandUnitMove(sim, u.id, tx, ty, 'go');
    refreshTroopPopup();
  }

  function hideAllPopups() {
    elVillagerPopup.classList.add('hidden');
    elBasePopup.classList.add('hidden');
    elTroopPopup.classList.add('hidden');
  }

  function showVillagerPopup(v) {
    if (!sim || !v) return;
    const isOwn = v.ownerSlot === mySlot;
    const isMiner = v.type === 'miner';
    const owner = SIM.getPlayerBySlot(sim, v.ownerSlot);
    const hpPct = Math.max(0, Math.min(100, (v.hp / v.maxHp) * 100));

    if (isMiner) {
      elVpopTitle.textContent = I18N ? I18N.unitName('miner') : 'Miner';
    } else {
      const vNum = (v.label || '').replace(/\D+/g, '');
      elVpopTitle.textContent = I18N ? `${I18N.unitName('villager')}${vNum ? ` ${vNum}` : ''}` : v.label;
    }
    const isAlly = !isOwn && SIM.arePlayersAllied(sim, mySlot, v.ownerSlot);
    elVpopBadge.textContent = isOwn
      ? t('paused')
      : isAlly && owner
      ? `${t('ally')} · T${owner.team}`
      : owner
      ? owner.name
      : t('enemy');
    elVpopHpFill.style.width = `${hpPct}%`;
    elVpopHpFill.style.backgroundColor = hpPct > 40 ? '#48bb78' : '#e53e3e';
    elVpopHp.textContent = `${Math.ceil(v.hp)} / ${v.maxHp}`;
    elVpopStatus.textContent = SIM.getUnitStatusText(v, sim);

    if (!isOwn) {
      elVpopActions.classList.add('hidden');
      elVpopHint.textContent = t('click_off_close');
      elVillagerPopup.classList.remove('hidden');
      positionActivePopup();
      return;
    }

    elVpopActions.classList.remove('hidden');
    elVpopHint.textContent = t('click_off_resume');

    const gLbl = t('res_gold');
    if (isMiner) {
      // Dedicated Miner action view: Go, Mine Gold, Stop
      if (btnVpopMineGold) {
        const hasGold = SIM.hasActiveGoldMine(sim);
        btnVpopMineGold.classList.remove('hidden');
        btnVpopMineGold.disabled = !hasGold;
        btnVpopMineGold.classList.toggle('active', v.assignedTask === 'mine_gold');
        btnVpopMineGold.querySelector('small').textContent = hasGold
          ? `+5 ${gLbl} · 3s`
          : t('no_gold_left');
      }
      [
        btnVpopChop,
        btnVpopBerries,
        btnVpopFarm,
        btnVpopMine,
        elVpopTrainDivider,
        btnVpopTrainMiner,
        btnVpopTrainMelee,
        btnVpopTrainArcher,
        btnVpopTrainCavalry,
        btnVpopTrainKnight,
        btnVpopTrainChariot,
        btnVpopTrainSpartan,
        btnVpopTrainElephant,
        btnVpopTrainPriest,
      ].forEach((el) => {
        if (el) el.classList.add('hidden');
      });
      const hasTask = Boolean(v.assignedTask || v.state !== 'idle');
      btnVpopStop.disabled = !hasTask;
      elVillagerPopup.classList.remove('hidden');
      positionActivePopup();
      return;
    }

    // Standard Villager action view
    if (btnVpopMineGold) btnVpopMineGold.classList.add('hidden');
    [btnVpopChop, btnVpopBerries, btnVpopFarm, btnVpopMine, elVpopTrainDivider, btnVpopTrainMiner, btnVpopTrainArcher, btnVpopTrainCavalry].forEach((el) => {
      if (el) el.classList.remove('hidden');
    });

    const me = SIM.getPlayerBySlot(sim, mySlot);
    const mySocId = SIM.getPlayerSocietyId(sim, mySlot);
    const isChina = mySocId === 'china';
    const isMongolia = mySocId === 'mongolia';
    const iron = me ? me.resources.iron : 0;
    const gold = me ? me.resources.gold || 0 : 0;
    const hasTrees = SIM.hasNearbyResource(sim, v, 'chop');
    const hasBerries = SIM.hasNearbyResource(sim, v, 'berries');
    const hasFarm = SIM.getOwnedBuildings(sim, mySlot, 'farm').length > 0;
    const hasFreeFarm = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'farm', v.x, v.y, v.id));
    const hasMine = SIM.getOwnedBuildings(sim, mySlot, 'mine').length > 0;
    const hasFreeMine = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'mine', v.x, v.y, v.id));
    const hasGoldMine = SIM.getOwnedBuildings(sim, mySlot, 'gold_mine').length > 0;
    const hasFreeGoldMine = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'gold_mine', v.x, v.y, v.id));
    const hasTG = SIM.getOwnedBuildings(sim, mySlot, 'training_grounds').length > 0;
    const hasFreeTG = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'training_grounds', v.x, v.y, v.id));
    const hasAA = SIM.getOwnedBuildings(sim, mySlot, 'archery_academy').length > 0;
    const hasFreeAA = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'archery_academy', v.x, v.y, v.id));
    const hasHF = SIM.getOwnedBuildings(sim, mySlot, 'horse_field').length > 0;
    const hasFreeHF = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, 'horse_field', v.x, v.y, v.id));

    const pop = SIM.getPlayerPopulation(sim, mySlot);
    const pending = SIM.getPendingVillagerSpawns(sim, mySlot) + SIM.getPendingTrainPopIncrease(sim, mySlot, v.id);
    const cap = SIM.getPlayerPopCap(sim, mySlot);
    const canFitPop = (netGain) => pop + pending + netGain <= cap;
    const wLbl = t('res_wood');
    const fLbl = t('res_food');
    const iLbl = t('res_iron');
    const pLbl = t('pop_short');

    btnVpopChop.disabled = !hasTrees;
    btnVpopChop.classList.toggle('active', v.assignedTask === 'chop');
    btnVpopChop.querySelector('small').textContent = hasTrees ? `+5 ${wLbl} · 3s` : t('none_nearby');

    btnVpopBerries.disabled = !hasBerries;
    btnVpopBerries.classList.toggle('active', v.assignedTask === 'berries');
    btnVpopBerries.querySelector('small').textContent = hasBerries ? `+5 ${fLbl} · 3s` : t('none_nearby');

    btnVpopFarm.disabled = !hasFreeFarm;
    btnVpopFarm.classList.toggle('active', v.assignedTask === 'farm');
    btnVpopFarm.querySelector('small').textContent = !hasFarm
      ? t('build_farm')
      : !hasFreeFarm
      ? t('full_1_farm')
      : isChina
      ? `+10 ${fLbl} / 20s (2×)`
      : `+5 ${fLbl} / 20s`;

    btnVpopMine.disabled = !hasFreeMine;
    btnVpopMine.classList.toggle('active', v.assignedTask === 'mine');
    btnVpopMine.querySelector('small').textContent = !hasMine
      ? t('build_mine')
      : !hasFreeMine
      ? t('full_1_mine')
      : isChina
      ? `+2 ${iLbl} / s (2×)`
      : `+1 ${iLbl} / s`;

    if (btnVpopTrainMiner) {
      btnVpopTrainMiner.disabled = !hasFreeGoldMine;
      btnVpopTrainMiner.classList.toggle('active', v.assignedTask === 'train_miner');
      btnVpopTrainMiner.querySelector('small').textContent = !hasGoldMine
        ? t('need_building', { name: I18N.buildingName('gold_mine') })
        : !hasFreeGoldMine
        ? t('busy_station')
        : `10s · +5 ${gLbl}`;
    }

    // Mongolia cannot buy melee troops
    btnVpopTrainMelee.classList.toggle('hidden', isMongolia);
    if (!isMongolia) {
      btnVpopTrainMelee.disabled = !hasFreeTG || iron < 10;
      btnVpopTrainMelee.classList.toggle('active', v.assignedTask === 'train_melee');
      btnVpopTrainMelee.querySelector('small').textContent = !hasTG
        ? t('need_building', { name: I18N.buildingName('training_grounds') })
        : !hasFreeTG
        ? t('busy_station')
        : `10 ${iLbl} · 10s`;
    }

    btnVpopTrainArcher.querySelector('span').textContent = isMongolia ? t('train_mounted_archer') : t('train_archer');
    btnVpopTrainArcher.disabled = !hasFreeAA || iron < 15;
    btnVpopTrainArcher.classList.toggle('active', v.assignedTask === 'train_archer');
    btnVpopTrainArcher.querySelector('small').textContent = !hasAA
      ? t('need_building', { name: I18N.buildingName('archery_academy') })
      : !hasFreeAA
      ? t('busy_station')
      : `15 ${iLbl} · 15s`;

    const canFitCav = canFitPop(1);
    const cavGold = UNIT_TYPES.cavalry.goldCost || 0;
    btnVpopTrainCavalry.disabled = !hasFreeHF || iron < 15 || gold < cavGold || !canFitCav;
    btnVpopTrainCavalry.classList.toggle('active', v.assignedTask === 'train_cavalry');
    btnVpopTrainCavalry.querySelector('small').textContent = !hasHF
      ? t('need_building', { name: I18N.buildingName('horse_field') })
      : !hasFreeHF
      ? t('busy_station')
      : !canFitCav
      ? t('pop_cap_n', { n: 2 })
      : isMongolia
      ? `15 ${iLbl} · ${cavGold} ${gLbl} · 2 ${pLbl}`
      : `15 ${iLbl} · ${cavGold} ${gLbl} · 2 ${pLbl}`;

    // Society-exclusive special troop buttons (strictly shown ONLY for matching society)
    const updateSpecialTrainBtn = (btn, reqSoc, taskKey, buildingType, readyLabel) => {
      const visible = mySocId === reqSoc;
      btn.classList.toggle('hidden', !visible);
      if (!visible) return;
      const spec = SIM.TRAIN_TASK_MAP[taskKey];
      const hasBld = SIM.getOwnedBuildings(sim, mySlot, buildingType).length > 0;
      const hasFreeBld = Boolean(SIM.findNearestAvailableWorkBuilding(sim, mySlot, buildingType, v.x, v.y, v.id));
      const netPop = Math.max(0, spec.popCost - 1);
      const fitsPop = canFitPop(netPop);
      const reqGold = spec.goldCost || 0;
      btn.disabled = !hasFreeBld || iron < spec.ironCost || gold < reqGold || !fitsPop;
      btn.classList.toggle('active', v.assignedTask === taskKey);
      btn.querySelector('small').textContent = !hasBld
        ? t('need_building', { name: I18N.buildingName(buildingType) })
        : !hasFreeBld
        ? t('busy_station')
        : !fitsPop
        ? t('pop_cap_n', { n: spec.popCost })
        : readyLabel;
    };

    updateSpecialTrainBtn(btnVpopTrainKnight, 'france', 'train_knight', 'horse_field', `20 ${iLbl} · 20 ${gLbl} · 20s`);
    updateSpecialTrainBtn(btnVpopTrainChariot, 'rome', 'train_chariot', 'cart_grounds', `25 ${iLbl} · 20 ${gLbl} · 30s`);
    updateSpecialTrainBtn(btnVpopTrainSpartan, 'greece', 'train_spartan', 'agoge', `20 ${iLbl} · 20 ${gLbl} · 30s`);
    updateSpecialTrainBtn(btnVpopTrainElephant, 'mali', 'train_elephant', 'elephant_training', `35 ${iLbl} · 20 ${gLbl} · 40s`);
    updateSpecialTrainBtn(btnVpopTrainPriest, 'persia', 'train_priest', 'mosque', `25 ${iLbl} · 20 ${gLbl} · 60s`);

    const hasTask = Boolean(v.assignedTask || v.state !== 'idle');
    btnVpopStop.disabled = !hasTask;

    elVillagerPopup.classList.remove('hidden');
    positionActivePopup();
  }

  function refreshVillagerHp() {
    if (!sim || !sim.selectedUnitId || elVillagerPopup.classList.contains('hidden')) return;
    const v = SIM.getUnitById(sim, sim.selectedUnitId);
    if (!v || !SIM.isWorkerType(v.type)) {
      elVillagerPopup.classList.add('hidden');
      return;
    }
    const hpPct = Math.max(0, Math.min(100, (v.hp / v.maxHp) * 100));
    elVpopHpFill.style.width = `${hpPct}%`;
    elVpopHpFill.style.backgroundColor = hpPct > 40 ? '#48bb78' : '#e53e3e';
    elVpopHp.textContent = `${Math.ceil(v.hp)} / ${v.maxHp}`;
  }

  function showBuildingPopup(building) {
    if (!sim || !building) return;
    elBasePopup.classList.remove('hidden');
    refreshBasePopup();
    positionActivePopup();
  }

  function refreshBasePopup() {
    if (!sim || !sim.selectedBuildingId || elBasePopup.classList.contains('hidden')) return;
    const b = SIM.getBuildingById(sim, sim.selectedBuildingId);
    if (!b) {
      elBasePopup.classList.add('hidden');
      return;
    }

    const def = SIM.getBuildingDef(b.type);
    const owner = SIM.getPlayerBySlot(sim, b.ownerSlot);
    const ownerLabel = owner ? owner.name : t('empire');
    const isOwn = b.ownerSlot === mySlot;
    const isOwnBase = b.type === 'base' && isOwn;
    const isConstructing = Boolean(b.underConstruction);
    const isRelocating = Boolean(b.relocating && !b.underConstruction);
    const isRepairing = Boolean(b.repairerUnitId);

    elBpopTitle.textContent = I18N ? I18N.buildingName(b.type) : def ? def.name : b.type;
    elBpopHp.textContent = `${Math.ceil(b.hp)}/${b.maxHp} HP`;

    if (isConstructing) {
      const dur = b.buildDuration || SIM.BUILDING_CONSTRUCTION_TIME;
      const rem = Math.max(0, dur - (b.buildProgress || 0)).toFixed(1);
      const pct = Math.min(100, Math.round(((b.buildProgress || 0) / dur) * 100));
      elBpopStatus.textContent = b.builderUnitId
        ? t('bpop_building_progress', { owner: ownerLabel, pct, rem })
        : t('bpop_building_stalled', { owner: ownerLabel, pct });
    } else if (isRelocating) {
      elBpopStatus.textContent = t('bpop_relocating', { owner: ownerLabel });
    } else if (isOwnBase) {
      const pop = SIM.getPlayerPopulation(sim, mySlot);
      const pending = SIM.getPendingVillagerSpawns(sim, mySlot) + SIM.getPendingTrainPopIncrease(sim, mySlot);
      const cap = SIM.getPlayerPopCap(sim, mySlot);

      if (b.spawnQueue > 0) {
        const rem = Math.max(0, SIM.BASE_VILLAGER_SPAWN_TIME - b.spawnTimer).toFixed(1);
        elBpopStatus.textContent = t('base_spawning', { owner: ownerLabel, rem, q: b.spawnQueue });
      } else {
        elBpopStatus.textContent = t('base_pop_status', { owner: ownerLabel, pop, cap });
      }
      if (isRepairing) {
        elBpopStatus.textContent += ` · ${t('bpop_repairing_tag')}`;
      }
    } else {
      const ownerSocId = SIM.getPlayerSocietyId(sim, b.ownerSlot);
      let extra = def ? getBuildingSummaryForSociety(def, ownerSocId) : '';
      if (b.type === 'farm' || b.type === 'mine') {
        const occupied = SIM.isWorkBuildingOccupied(sim, b.id, null);
        extra = `${occupied ? t('occupied_worker') : t('vacant_worker')} · ${extra}`;
      } else if (
        b.type === 'gold_mine' ||
        b.type === 'training_grounds' ||
        b.type === 'archery_academy' ||
        b.type === 'horse_field' ||
        b.type === 'cart_grounds' ||
        b.type === 'agoge' ||
        b.type === 'elephant_training' ||
        b.type === 'mosque'
      ) {
        const occupied = SIM.isWorkBuildingOccupied(sim, b.id, null);
        extra = `${occupied ? t('training_busy') : t('available_station')} · ${extra}`;
      } else if (b.type === 'archer_tower') {
        const effRange = SIM.getTowerEffectiveRange(world, b);
        extra = t('tower_stats', { dmg: def.attack, range: effRange.toFixed(1) });
      }
      if (isRepairing) {
        extra = `${t('bpop_repairing_tag')} · ${extra}`;
      }
      elBpopStatus.textContent = `${ownerLabel} · ${extra}`;
    }

    if (isOwn) {
      elBpopActions.classList.remove('hidden');

      // 1. Add Villager (completed Base only)
      if (isOwnBase && !isConstructing && !isRelocating) {
        const pop = SIM.getPlayerPopulation(sim, mySlot);
        const pending = SIM.getPendingVillagerSpawns(sim, mySlot) + SIM.getPendingTrainPopIncrease(sim, mySlot);
        const cap = SIM.getPlayerPopCap(sim, mySlot);
        const atCap = pop + pending + 1 > cap;
        btnBpopAddVillager.classList.remove('hidden');
        btnBpopAddVillager.disabled = atCap;
        btnBpopAddVillager.querySelector('small').textContent = atCap
          ? t('cap_reached', { cap })
          : `5s · 1 ${t('pop_short')}`;
      } else {
        btnBpopAddVillager.classList.add('hidden');
      }

      // 2. Repair / Resume Build button
      if (btnBpopRepair) {
        const canResume = isConstructing && !b.builderUnitId;
        const needsRepair = !isConstructing && !isRelocating && b.hp < b.maxHp;
        const showRepair = !isRelocating;
        btnBpopRepair.classList.toggle('hidden', !showRepair);
        const labelSpan = btnBpopRepair.querySelector('span');
        const smallEl = btnBpopRepair.querySelector('small');
        if (canResume) {
          if (labelSpan) labelSpan.textContent = t('resume_build');
          if (smallEl) smallEl.textContent = t('send_villager');
          btnBpopRepair.disabled = false;
        } else if (isConstructing) {
          if (labelSpan) labelSpan.textContent = t('repair_building');
          if (smallEl) smallEl.textContent = t('building_in_progress');
          btnBpopRepair.disabled = true;
        } else if (isRepairing) {
          if (labelSpan) labelSpan.textContent = t('repair_building');
          if (smallEl) smallEl.textContent = t('bpop_repairing_tag');
          btnBpopRepair.disabled = true;
        } else if (needsRepair) {
          if (labelSpan) labelSpan.textContent = t('repair_building');
          if (smallEl) smallEl.textContent = '+10 HP/s';
          btnBpopRepair.disabled = false;
        } else {
          if (labelSpan) labelSpan.textContent = t('repair_building');
          if (smallEl) smallEl.textContent = t('full_hp');
          btnBpopRepair.disabled = true;
        }
      }

      // 3. Move / Relocate Building button (5s rebuild at new spot)
      if (btnBpopMove) {
        btnBpopMove.classList.remove('hidden');
        const canMove = !isConstructing && !isRelocating;
        btnBpopMove.disabled = !canMove;
        const moveSmall = btnBpopMove.querySelector('small');
        if (moveSmall) {
          moveSmall.textContent = isRelocating ? t('relocating_short') : '5s';
        }
      }
    } else {
      elBpopActions.classList.add('hidden');
    }
  }

  function showTroopPopup(u) {
    if (!sim || !u) return;
    elTroopPopup.classList.remove('hidden');
    refreshTroopPopup();
    positionActivePopup();
  }

  function refreshTroopPopup() {
    if (!sim || !sim.selectedUnitId || elTroopPopup.classList.contains('hidden')) return;
    const u = SIM.getUnitById(sim, sim.selectedUnitId);
    if (!u || u.type === 'villager') {
      elTroopPopup.classList.add('hidden');
      return;
    }
    const def = UNIT_TYPES[u.type];
    const owner = SIM.getPlayerBySlot(sim, u.ownerSlot);
    const effRange = SIM.getEffectiveRange(world, u);
    const hpPct = Math.max(0, Math.min(100, (u.hp / u.maxHp) * 100));
    const isOwn = u.ownerSlot === mySlot;
    const ironUpkeep = SIM.getUnitIronUpkeep(sim, u);

    const baseName = I18N ? I18N.unitName(u.type, u.isMountedArcher) : def.name;
    const displayName = u.undead
      ? I18N
        ? I18N.format(I18N.getLang() === 'zh' ? '亡灵木乃伊（{name}）' : I18N.getLang() === 'es' ? 'Momia No-Muerta ({name})' : 'Undead Mummy ({name})', { name: baseName })
        : `Undead Mummy (${def.name})`
      : baseName;

    elTpopTitle.textContent = displayName;
    const isAlly = !isOwn && SIM.arePlayersAllied(sim, mySlot, u.ownerSlot);
    elTpopOwner.textContent =
      isAlly && owner
        ? `${owner.name} (${t('ally')} · T${owner.team})`
        : owner && sim.teamMode && owner.team
        ? `${owner.name} (T${owner.team})`
        : owner
        ? owner.name
        : t('empire');
    elTpopHpFill.style.width = `${hpPct}%`;
    elTpopHpFill.style.backgroundColor = u.undead ? '#d69e2e' : hpPct > 40 ? '#48bb78' : '#e53e3e';
    elTpopHp.textContent = `${Math.ceil(u.hp)} / ${u.maxHp}`;
    elTpopDmg.textContent = String(def.attack);
    elTpopRange.textContent = t('tiles_unit', { n: effRange.toFixed(1) });
    elTpopPop.textContent = String(def.popCost);
    const phalanxNote = u.phalanxActive ? t('phalanx_badge') : '';
    const cNote = I18N ? I18N.unitCounterNote(u.type) : def.counterNote;
    const counterText = cNote ? ` · ${cNote}` : '';
    elTpopStats.textContent = `${SIM.getUnitStatusText(u, sim)}${phalanxNote}${counterText}`;

    elTpopActions.classList.toggle('hidden', !isOwn);
    elTpopHint.textContent = isOwn
      ? t('troop_hint_own', { upkeep: ironUpkeep })
      : t('troop_hint_other', { upkeep: ironUpkeep });
  }

  function positionActivePopup() {
    if (!sim) return;
    let popupEl = null;
    let wx = 0;
    let wy = 0;

    if (!elVillagerPopup.classList.contains('hidden') && sim.selectedUnitId) {
      const u = SIM.getUnitById(sim, sim.selectedUnitId);
      if (u) {
        popupEl = elVillagerPopup;
        wx = u.x;
        wy = u.y;
      }
    } else if (!elTroopPopup.classList.contains('hidden') && sim.selectedUnitId) {
      const u = SIM.getUnitById(sim, sim.selectedUnitId);
      if (u) {
        popupEl = elTroopPopup;
        wx = u.x;
        wy = u.y;
      }
    } else if (!elBasePopup.classList.contains('hidden') && sim.selectedBuildingId) {
      const b = SIM.getBuildingById(sim, sim.selectedBuildingId);
      if (b) {
        popupEl = elBasePopup;
        wx = b.x;
        wy = b.y;
      }
    }

    if (!popupEl) return;

    const pos = tileToScreen(wx, wy);
    const popW = Math.min(popupEl.offsetWidth || 224, window.innerWidth - 24);
    const popH = Math.min(popupEl.offsetHeight || 220, window.innerHeight - 76);
    const pad = 12;
    const minTop = window.innerWidth <= 900 ? 60 : 66;

    let left = pos.x + 26;
    let top = pos.y - popH * 0.45;

    if (left + popW > window.innerWidth - pad) {
      left = pos.x - popW - 26;
    }
    left = Math.max(pad, Math.min(window.innerWidth - popW - pad, left));
    top = Math.max(minTop, Math.min(window.innerHeight - popH - pad, top));

    popupEl.style.left = `${Math.round(left)}px`;
    popupEl.style.top = `${Math.round(top)}px`;
  }

  function getTilePx() {
    return baseTilePx * camera.zoom;
  }

  function tileToScreen(tx, ty) {
    const tilePx = getTilePx();
    return {
      x: window.innerWidth / 2 + (tx - camera.x) * tilePx,
      y: window.innerHeight / 2 + (ty - camera.y) * tilePx,
    };
  }

  function screenToTile(screenX, screenY) {
    const rect = worldCanvas.getBoundingClientRect();
    const tilePx = getTilePx();
    return {
      tx: camera.x + (screenX - rect.width / 2) / tilePx,
      ty: camera.y + (screenY - rect.height / 2) / tilePx,
    };
  }

  function updateZoomButtons() {
    if (!btnZoomOut || !btnZoomIn) return;
    btnZoomOut.disabled = camera.zoom <= MIN_ZOOM + 0.001;
    btnZoomIn.disabled = camera.zoom >= MAX_ZOOM - 0.001;
  }

  function adjustZoom(factor) {
    if (!world) return;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom * factor));
    if (nextZoom === camera.zoom) return;
    camera.zoom = nextZoom;
    clampCamera();
    updateZoomButtons();
    positionActivePopup();
  }

  function jumpToMinimapEvent(e) {
    if (!world) return;
    const rect = minimapCanvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    camera.x = nx * world.width;
    camera.y = ny * world.height;
    clampCamera();
    positionActivePopup();
  }

  function clampCamera() {
    if (!world || !worldCanvas) return;
    const rect = worldCanvas.getBoundingClientRect();
    const tilePx = getTilePx();
    const halfViewW = rect.width / (2 * tilePx);
    const halfViewH = rect.height / (2 * tilePx);

    if (halfViewW * 2 >= world.width) {
      camera.x = world.width / 2;
    } else {
      camera.x = Math.max(halfViewW, Math.min(world.width - halfViewW, camera.x));
    }

    if (halfViewH * 2 >= world.height) {
      camera.y = world.height / 2;
    } else {
      camera.y = Math.max(halfViewH, Math.min(world.height - halfViewH, camera.y));
    }
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    baseTilePx = Math.sqrt((w * h) / FIXED_VISIBLE_TILE_AREA);
    worldCanvas.width = Math.floor(w * dpr);
    worldCanvas.height = Math.floor(h * dpr);
    worldCanvas.style.width = `${w}px`;
    worldCanvas.style.height = `${h}px`;
    worldCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function updateFogButton() {
    btnToggleFog.textContent = fogEnabled ? t('fog_on') : t('fog_off');
    btnToggleFog.classList.toggle('active', fogEnabled);
  }

  function updateHudCounters() {
    if (!sim) return;
    const me = SIM.getPlayerBySlot(sim, mySlot);
    if (me) {
      elResWood.textContent = String(me.resources.wood);
      elResIron.textContent = String(me.resources.iron);
      if (elResGold) elResGold.textContent = String(me.resources.gold || 0);
      elResFood.textContent = String(me.resources.food);
      elResPop.textContent = `${SIM.getPlayerPopulation(sim, mySlot)}/${SIM.getPlayerPopCap(sim, mySlot)}`;
    }

    const popHtml = sim.players
      .map((p) => {
        const pop = SIM.getPlayerPopulation(sim, p.slot);
        const cap = SIM.getPlayerPopCap(sim, p.slot);
        const teamBadge =
          sim.teamMode && p.team
            ? `<span class="pop-team-badge t${p.team}">T${p.team}</span>`
            : '';
        return `
          <div class="pop-row${p.slot === mySlot ? ' is-human' : ''}${p.eliminated ? ' eliminated' : ''}">
            <div class="pop-row-left">
              <span class="pop-dot" style="background:${p.color.hex}"></span>
              ${teamBadge}
              <span class="pop-name">${escapeHtml(p.name)}</span>
            </div>
            <span class="pop-count">${pop}/${cap}</span>
          </div>
        `;
      })
      .join('');

    if (popHtml !== lastPopBoardHtml) {
      lastPopBoardHtml = popHtml;
      elPopBoardList.innerHTML = popHtml;
    }

    if (!elBuildMenu.classList.contains('hidden')) {
      renderBuildList();
    }
    refreshSquadUI();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function markMinimapDirty() {
    minimapDirty = true;
    if (window.AOE_RENDER_WORLD) window.AOE_RENDER_WORLD.markFogDirty();
  }

  function rebuildMinimapBuffer(force = false) {
    if (!world) return;
    const now = performance.now();
    if (!force && now - lastMinimapRebuildTime < MINIMAP_REBUILD_INTERVAL_MS) {
      minimapDirty = true;
      return;
    }
    minimapDirty = false;
    lastMinimapRebuildTime = now;

    const { width, height, terrain, elevation, trees, bushes, explored } = world;
    if (
      !minimapImageData ||
      minimapBuffer.width !== width ||
      minimapBuffer.height !== height
    ) {
      minimapBuffer.width = width;
      minimapBuffer.height = height;
      minimapImageData = minimapBufferCtx.createImageData(width, height);
    }
    const data = minimapImageData.data;

    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      if (fogEnabled && explored[i] === 0) {
        data[p] = FOG_RGB[0];
        data[p + 1] = FOG_RGB[1];
        data[p + 2] = FOG_RGB[2];
        data[p + 3] = 255;
        continue;
      }

      if (world.goldTileIndex && world.goldTileIndex[i] >= 0) {
        const gm = world.goldMines[world.goldTileIndex[i]];
        if (gm && gm.goldRemaining > 0) {
          data[p] = 248;
          data[p + 1] = 204;
          data[p + 2] = 48;
          data[p + 3] = 255;
          continue;
        }
      }

      if (bushes[i] > 0) {
        data[p] = 175;
        data[p + 1] = 58;
        data[p + 2] = 66;
        data[p + 3] = 255;
        continue;
      }

      const rgb = getTileRgb(terrain[i], elevation[i]);
      let r = rgb[0];
      let g = rgb[1];
      let b = rgb[2];

      if (trees[i] > 0) {
        r = Math.max(0, Math.round(r * 0.56));
        g = Math.max(0, Math.round(g * 0.68));
        b = Math.max(0, Math.round(b * 0.52));
      }

      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }

    minimapBufferCtx.putImageData(minimapImageData, 0, 0);
  }

  function updateHoverInspector(e) {
    if (!world || !elHudTileInfo) return;
    const rect = worldCanvas.getBoundingClientRect();
    const { tx, ty } = screenToTile(e.clientX - rect.left, e.clientY - rect.top);
    const gx = Math.floor(tx);
    const gy = Math.floor(ty);
    const info = getTerrainInfo(world, gx, gy);
    if (!info) return;

    if (fogEnabled && !info.explored) {
      elHudTileInfo.innerHTML = `<strong>${escapeHtml(t('unexplored'))}</strong> <span>(${gx}, ${gy})</span>`;
      return;
    }

    const elevLabel = info.elevation === 0 ? t('water_level') : t('altitude_n', { n: info.elevation });
    const tLabel = I18N ? I18N.terrainLabel(info.label) : info.label;
    const tDetail = info.hasGold
      ? t('gold_mtn_detail', { rem: info.goldRemaining, max: info.maxGold })
      : I18N
      ? I18N.terrainDetail(info.detail, info.rangeBonus)
      : info.detail;
    elHudTileInfo.innerHTML = `
      <strong>${escapeHtml(tLabel)}</strong>
      <span class="sep">·</span>
      <span>${escapeHtml(elevLabel)}</span>
      <span class="sep">·</span>
      <span class="muted">${escapeHtml(tDetail)}</span>
      <span class="sep">·</span>
      <span class="coords">(${gx}, ${gy})</span>
    `;
  }

  function showGameOverModal(gameOver) {
    hideAllPopups();
    cancelActiveMode();
    closeBuildMenu();
    refreshSquadUI();

    const isVictory = gameOver.result === 'victory';
    if (window.AOE_AUDIO) {
      window.AOE_AUDIO.play(isVictory ? 'victory' : 'defeat');
    }
    elGameOverCard.classList.toggle('defeat', !isVictory);
    elGameOverEyebrow.textContent = isVictory ? t('empire_triumphant') : t('empire_fallen');
    elGameOverTitle.textContent = isVictory ? t('victory') : t('defeat');
    elGameOverReason.textContent = gameOver.reason;

    if (sim) {
      const me = SIM.getPlayerBySlot(sim, mySlot);
      const pop = SIM.getPlayerPopulation(sim, mySlot);
      const cap = SIM.getPlayerPopCap(sim, mySlot);
      const mins = Math.floor(sim.elapsed / 60);
      const secs = Math.floor(sim.elapsed % 60);
      const timeStr = `${mins}:${String(secs).padStart(2, '0')}`;
      const socName = me && me.society ? (I18N ? I18N.societyName(me.society.id) : me.society.name) : t('empire');
      const bCount = SIM.getOwnedBuildings(sim, mySlot).length;
      elGameOverStats.innerHTML = `
        <span class="summary-chip">${escapeHtml(t('stat_empire'))} <strong>${escapeHtml(me ? me.name : t('player_n', { n: 1 }))} (${escapeHtml(socName)})</strong></span>
        <span class="summary-chip">${escapeHtml(t('stat_time'))} <strong>${timeStr}</strong></span>
        <span class="summary-chip">${escapeHtml(t('stat_pop'))} <strong>${pop}/${cap}</strong></span>
        <span class="summary-chip">${escapeHtml(t('stat_buildings'))} <strong>${bCount}</strong></span>
      `;
    }

    btnGameOverReplay.classList.toggle('hidden', netMode !== 'single');
    elGameOverModal.classList.remove('hidden');
  }

  function formatMatchTime(sec) {
    const total = Math.max(0, Math.floor(sec || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function updateMatchClockDisplay() {
    if (!elHudMatchClock || !sim) return;
    const sec = Math.max(0, Math.floor(sim.elapsed || 0));
    if (sec !== lastClockSec) {
      lastClockSec = sec;
      elHudMatchClock.textContent = formatMatchTime(sec);
    }
  }

  function updateNetDiagBadge(diag) {
    if (!btnNetDiag || !elNetDiagDot || !elNetDiagLabel) return;
    if (netMode === 'single') {
      btnNetDiag.classList.add('hidden');
      return;
    }
    btnNetDiag.classList.remove('hidden');
    const d = diag || (window.AOE_NET ? window.AOE_NET.getDiagnostics() : null);
    if (!d) return;
    let status = 'ok';
    if (!d.connected || d.reconnecting || d.iceState === 'failed' || d.iceState === 'disconnected') {
      status = 'bad';
    } else if ((d.rttMs !== null && d.rttMs > 180) || d.bufferedAmount > 32768) {
      status = 'warn';
    }
    elNetDiagDot.className = `net-dot ${status}`;
    const tr = (d.transport || 'p2p').toUpperCase();
    elNetDiagLabel.textContent = d.reconnecting
      ? t('reconnecting_short')
      : d.rttMs !== null
      ? `${d.rttMs}ms`
      : tr;
    if (elNetDiagModal && !elNetDiagModal.classList.contains('hidden') && window._aoeRenderNetDiag) {
      window._aoeRenderNetDiag();
    }
  }

  function startLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    if (hostBgInterval) {
      if (typeof hostBgInterval.stop === 'function') hostBgInterval.stop();
      else clearInterval(hostBgInterval);
      hostBgInterval = null;
    }
    lastFrameTime = performance.now();
    lastClockSec = -1;
    updateMatchClockDisplay();
    rafId = requestAnimationFrame(tickFrame);

    // Keep Host simulation & snapshot broadcasts ticking reliably via Web Worker even when Host tab is backgrounded
    if (netMode === 'host') {
      const hostBgTick = () => {
        if (!isActive || !world || !sim || netMode !== 'host') return;
        const now = performance.now();
        if (now - lastFrameTime >= 110) {
          const dt = Math.min(0.25, Math.max(0, (now - lastFrameTime) / 1000));
          lastFrameTime = now;
          SIM.update(sim, dt, {
            onWorldDirty: () => markMinimapDirty(),
            onHudDirty: () => updateHudCounters(),
            onGameOver: (g) => showGameOverModal(g),
          });
          if (window.AOE_NET) {
            lastSnapshotSentAt = now;
            window.AOE_NET.sendState(SIM.createSnapshot(sim));
          }
        }
      };
      try {
        const blob = new Blob([`setInterval(() => postMessage(1), 100);`], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const w = new Worker(url);
        URL.revokeObjectURL(url);
        w.onmessage = hostBgTick;
        hostBgInterval = {
          stop() {
            try {
              w.terminate();
            } catch (_) {}
          },
        };
      } catch (_) {
        const id = setInterval(hostBgTick, 100);
        hostBgInterval = { stop: () => clearInterval(id) };
      }
    }
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (hostBgInterval) {
      if (typeof hostBgInterval.stop === 'function') hostBgInterval.stop();
      else clearInterval(hostBgInterval);
      hostBgInterval = null;
    }
  }

  function clearNetListeners() {
    netUnsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (_) {}
    });
    netUnsubscribers = [];
  }

  function setupNetListeners() {
    clearNetListeners();
    updateNetDiagBadge();
    if (netMode === 'single' || !window.AOE_NET) return;

    if (typeof window.AOE_NET.setMatchTimeProvider === 'function') {
      window.AOE_NET.setMatchTimeProvider(() => formatMatchTime(sim ? sim.elapsed : 0));
    }
    netUnsubscribers.push(
      window.AOE_NET.on('diagnostics', (diag) => {
        updateNetDiagBadge(diag);
      })
    );

    let elReconnectBanner = null;
    function setReconnectBanner(msg) {
      if (!elGameScreen) return;
      if (!msg) {
        if (elReconnectBanner) elReconnectBanner.classList.add('hidden');
        return;
      }
      if (!elReconnectBanner) {
        elReconnectBanner = document.getElementById('net-reconnect-banner');
      }
      if (!elReconnectBanner) {
        elReconnectBanner = document.createElement('div');
        elReconnectBanner.id = 'net-reconnect-banner';
        elReconnectBanner.style.cssText =
          'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:55;' +
          'padding:8px 16px;border-radius:999px;background:rgba(36,24,12,0.95);' +
          'border:1px solid #f2d586;color:#f2d586;font-size:0.82rem;font-weight:700;' +
          'box-shadow:0 8px 24px rgba(0,0,0,0.6);pointer-events:none;white-space:nowrap;';
        elGameScreen.appendChild(elReconnectBanner);
      }
      elReconnectBanner.textContent = msg;
      elReconnectBanner.classList.remove('hidden');
    }

    if (netMode === 'host') {
      netUnsubscribers.push(
        window.AOE_NET.on('command', (senderSlot, action, payload) => {
          if (!sim || !isActive) return;
          const res = SIM.executeRemoteCommand(sim, senderSlot, action, payload);
          if (res && res.ok) {
            updateHudCounters();
            if (action === 'place_building' || action === 'move_building') markMinimapDirty();
            // Push responsive snapshot with 60ms burst throttle so multi-player clicks never flood SCTP
            const now = performance.now();
            if (now - lastSnapshotSentAt >= 60) {
              lastSnapshotSentAt = now;
              window.AOE_NET.sendState(SIM.createSnapshot(sim));
            }
          }
        })
      );

      netUnsubscribers.push(
        window.AOE_NET.on('playerLeft', (slot) => {
          if (!sim || !isActive) return;
          const p = SIM.getPlayerBySlot(sim, slot);
          SIM.convertPlayerToAi(sim, slot);
          if (p) {
            sim.floatingTexts.push({
              x: camera.x,
              y: camera.y - 2,
              text: t('ft_left_ai', { name: p.name }),
              color: '#f2d586',
              age: 0,
              duration: 2.5,
            });
          }
        })
      );

      netUnsubscribers.push(
        window.AOE_NET.on('playerRejoined', (slot, playerName) => {
          if (!sim || !isActive) return;
          SIM.restorePlayerToHuman(sim, slot);
          const p = SIM.getPlayerBySlot(sim, slot);
          const label = (p && p.name) || playerName || `Player ${slot}`;
          sim.floatingTexts.push({
            x: camera.x,
            y: camera.y - 2,
            text: t('ft_rejoined', { name: label }),
            color: '#9ae6b4',
            age: 0,
            duration: 2.5,
          });
          // Send targeted full-world resync snapshot immediately to the rejoining player
          if (window.AOE_NET && typeof window.AOE_NET.sendStateToSlot === 'function') {
            window.AOE_NET.sendStateToSlot(slot, SIM.createSnapshot(sim, { fullWorld: true }));
          }
        })
      );
    } else if (netMode === 'guest') {
      netUnsubscribers.push(
        window.AOE_NET.on('state', (snap) => {
          if (!sim || !isActive) return;
          setReconnectBanner(null);
          const res = SIM.applySnapshot(sim, snap);
          if (res.worldDirty) markMinimapDirty();
          if (res.hudDirty) updateHudCounters();
          if (res.ended && sim.gameOver) showGameOverModal(sim.gameOver);
        })
      );

      netUnsubscribers.push(
        window.AOE_NET.on('reconnecting', ({ attempt, maxAttempts }) => {
          if (!isActive) return;
          setReconnectBanner(t('net_reconnecting', { a: attempt, m: maxAttempts }));
        })
      );

      netUnsubscribers.push(
        window.AOE_NET.on('reconnected', () => {
          if (!isActive || !sim) return;
          setReconnectBanner(null);
          sim.floatingTexts.push({
            x: camera.x,
            y: camera.y - 1.8,
            text: t('net_reconnected'),
            color: '#9ae6b4',
            age: 0,
            duration: 2.2,
          });
        })
      );

      netUnsubscribers.push(
        window.AOE_NET.on('hostDisconnected', (message) => {
          if (!isActive) return;
          setReconnectBanner(null);
          showGameOverModal({
            result: 'defeat',
            reason: message || 'The host disconnected from the match.',
          });
        })
      );
    }
  }

  function tickFrame(now) {
    if (!isActive || !world || !sim) {
      rafId = null;
      return;
    }
    const _tWork0 = performance.now();
    const dt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    if (netMode === 'guest') {
      // Smoothly interpolate unit positions between ~12.5Hz Host snapshots
      const alpha = Math.min(1, dt * 16);
      for (const u of sim.units) {
        if (typeof u._netX === 'number' && typeof u._netY === 'number') {
          const dx = (u._netX - u.x) * alpha;
          const dy = (u._netY - u.y) * alpha;
          const step = Math.hypot(dx, dy);
          if (step > 0.002) {
            u.walkPhase = ((u.walkPhase || 0) + step * 3.9) % (Math.PI * 2);
          }
          u.x += dx;
          u.y += dy;
        }
      }
      for (let i = sim.floatingTexts.length - 1; i >= 0; i--) {
        sim.floatingTexts[i].age += Math.min(dt, 0.05);
        if (sim.floatingTexts[i].age >= sim.floatingTexts[i].duration) {
          sim.floatingTexts.splice(i, 1);
        }
      }
    } else {
      SIM.update(sim, dt, {
        onWorldDirty: () => markMinimapDirty(),
        onHudDirty: () => updateHudCounters(),
        onGameOver: (g) => showGameOverModal(g),
      });

      if (netMode === 'host' && window.AOE_NET && now - lastSnapshotSentAt >= SNAPSHOT_INTERVAL_MS) {
        lastSnapshotSentAt = now;
        window.AOE_NET.sendState(SIM.createSnapshot(sim));
      }
    }

    // Update pooled FX engine (only emits ambient smoke/fire/dust inside viewport)
    if (window.AOE_RENDER_FX) {
      const tilePxNow = getTilePx();
      const halfTilesW = window.innerWidth / (2 * tilePxNow);
      const halfTilesH = window.innerHeight / (2 * tilePxNow);
      window.AOE_RENDER_FX.update(
        sim,
        dt,
        camera.x - halfTilesW,
        camera.x + halfTilesW,
        camera.y - halfTilesH,
        camera.y + halfTilesH
      );
    }

    if (minimapDirty && now - lastMinimapRebuildTime >= MINIMAP_REBUILD_INTERVAL_MS) {
      rebuildMinimapBuffer(true);
    }

    // Update live upkeep countdown once per second
    const remUpkeep = Math.max(0, Math.ceil(SIM.UPKEEP_INTERVAL - sim.upkeepTimer));
    if (remUpkeep !== lastUpkeepDisplaySec) {
      lastUpkeepDisplaySec = remUpkeep;
      elResUpkeep.textContent = `${remUpkeep}s`;
    }
    updateMatchClockDisplay();

    // Keep open Base/Troop/Villager popups live
    if (!elBasePopup.classList.contains('hidden')) refreshBasePopup();
    if (!elVillagerPopup.classList.contains('hidden')) refreshVillagerHp();
    if (!elTroopPopup.classList.contains('hidden')) {
      refreshTroopPopup();
      positionActivePopup();
    }

    const _tDraw0 = performance.now();
    drawWorld();
    drawMinimap();
    window.AOE_PERF_LAST_DRAW_MS = performance.now() - _tDraw0;
    window.AOE_PERF_LAST_WORK_MS = performance.now() - _tWork0;

    rafId = requestAnimationFrame(tickFrame);
  }

  function drawBuilding(b, bx, by, tilePx, colorHex, ownerName, isSelected) {
    const half = b.radius * tilePx;

    // Selection highlight
    if (isSelected) {
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 2.5;
      worldCtx.strokeRect(bx - half - 4, by - half - 4, half * 2 + 8, half * 2 + 8);
    }

    // Shadow
    worldCtx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    worldCtx.fillRect(bx - half + 3, by - half + 4, half * 2, half * 2);

    if (b.type === 'base') {
      worldCtx.fillStyle = '#cfc3a8';
      worldCtx.strokeStyle = '#5c4d38';
      worldCtx.lineWidth = Math.max(1.5, tilePx * 0.08);
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      const roofHalf = half * 0.64;
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - roofHalf, by - roofHalf, roofHalf * 2, roofHalf * 2);
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = Math.max(1.2, tilePx * 0.07);
      worldCtx.strokeRect(bx - roofHalf, by - roofHalf, roofHalf * 2, roofHalf * 2);

      const tower = half * 0.32;
      worldCtx.fillStyle = '#8b7d6b';
      [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].forEach(([sx, sy]) => {
        worldCtx.fillRect(bx + sx * half - tower / 2, by + sy * half - tower / 2, tower, tower);
      });

      worldCtx.strokeStyle = '#f7df9d';
      worldCtx.lineWidth = 2;
      worldCtx.beginPath();
      worldCtx.moveTo(bx, by - roofHalf * 0.3);
      worldCtx.lineTo(bx, by - half * 1.15);
      worldCtx.stroke();
      worldCtx.fillStyle = colorHex;
      worldCtx.beginPath();
      worldCtx.moveTo(bx, by - half * 1.15);
      worldCtx.lineTo(bx + half * 0.45, by - half * 0.95);
      worldCtx.lineTo(bx, by - half * 0.75);
      worldCtx.closePath();
      worldCtx.fill();

      // Base villager spawn progress bar
      if (b.spawnQueue > 0) {
        const pct = Math.min(1, b.spawnTimer / SIM.BASE_VILLAGER_SPAWN_TIME);
        const barW = half * 1.6;
        worldCtx.fillStyle = 'rgba(14, 12, 9, 0.85)';
        worldCtx.fillRect(bx - barW / 2 - 1, by - half - 12, barW + 2, 7);
        worldCtx.fillStyle = '#f2d586';
        worldCtx.fillRect(bx - barW / 2, by - half - 11, barW * pct, 5);
      }

      worldCtx.font = `700 ${Math.max(10, Math.round(tilePx * 0.44))}px Inter, sans-serif`;
      worldCtx.textAlign = 'center';
      const tag = `${ownerName} Base`;
      const tagW = worldCtx.measureText(tag).width + 10;
      worldCtx.fillStyle = 'rgba(14, 12, 9, 0.72)';
      worldCtx.fillRect(bx - tagW / 2, by + half + 4, tagW, 15);
      worldCtx.fillStyle = '#f5efe2';
      worldCtx.fillText(tag, bx, by + half + 14.5);
    } else if (b.type === 'hut') {
      // Cozy round thatched roof hut
      worldCtx.fillStyle = '#a67b44';
      worldCtx.strokeStyle = '#573d1d';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(bx, by, half * 0.96, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      worldCtx.fillStyle = colorHex;
      worldCtx.beginPath();
      worldCtx.arc(bx, by, half * 0.36, 0, Math.PI * 2);
      worldCtx.fill();
    } else if (b.type === 'farm') {
      // Tilled soil + golden wheat rows
      worldCtx.fillStyle = '#6e522e';
      worldCtx.strokeStyle = '#a8844c';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      worldCtx.fillStyle = '#d4af37';
      const rows = 4;
      const gap = (half * 1.7) / rows;
      for (let i = 0; i < rows; i++) {
        worldCtx.fillRect(bx - half * 0.82, by - half * 0.78 + i * gap, half * 1.64, gap * 0.46);
      }
      // Small banner corner post
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half + 2, by - half + 2, 7, 7);
    } else if (b.type === 'mine') {
      // Stone quarry + dark mine shaft + iron flecks
      worldCtx.fillStyle = '#696764';
      worldCtx.strokeStyle = '#333230';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Dark shaft entrance
      worldCtx.fillStyle = '#181716';
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.08, half * 0.48, Math.PI, 0);
      worldCtx.lineTo(bx + half * 0.48, by + half * 0.65);
      worldCtx.lineTo(bx - half * 0.48, by + half * 0.65);
      worldCtx.closePath();
      worldCtx.fill();

      // Iron ore glints
      worldCtx.fillStyle = '#cbd5e1';
      worldCtx.fillRect(bx - half * 0.72, by - half * 0.62, 5, 5);
      worldCtx.fillRect(bx + half * 0.48, by - half * 0.56, 5, 5);
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half + 2, by - half + 2, 7, 7);
    } else if (b.type === 'training_grounds') {
      // Timber military barracks + crossed swords emblem
      worldCtx.fillStyle = '#7a5233';
      worldCtx.strokeStyle = '#3e2715';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half * 0.85, by - half * 0.85, half * 1.7, half * 0.32);

      // Crossed swords symbol
      worldCtx.strokeStyle = '#e2e8f0';
      worldCtx.lineWidth = 2.2;
      worldCtx.beginPath();
      worldCtx.moveTo(bx - half * 0.42, by + half * 0.52);
      worldCtx.lineTo(bx + half * 0.42, by - half * 0.25);
      worldCtx.moveTo(bx + half * 0.42, by + half * 0.52);
      worldCtx.lineTo(bx - half * 0.42, by - half * 0.25);
      worldCtx.stroke();
    } else if (b.type === 'archery_academy') {
      // Wooden range + archery bullseye target
      worldCtx.fillStyle = '#6c5a3c';
      worldCtx.strokeStyle = '#3a2f1e';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half * 0.85, by - half * 0.85, half * 1.7, half * 0.3);

      // Target rings
      const tr = half * 0.44;
      worldCtx.fillStyle = '#f8fafc';
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.16, tr, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.fillStyle = '#dc2626';
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.16, tr * 0.62, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.fillStyle = '#facc15';
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.16, tr * 0.28, 0, Math.PI * 2);
      worldCtx.fill();
    } else if (b.type === 'horse_field') {
      // Fenced corral + stable roof
      worldCtx.fillStyle = '#756441';
      worldCtx.strokeStyle = '#b48a54';
      worldCtx.lineWidth = 2;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Stable shed at top
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.56);
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.2;
      worldCtx.strokeRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.56);

      // Corral silhouette
      worldCtx.fillStyle = '#5c3a21';
      worldCtx.beginPath();
      worldCtx.ellipse(bx, by + half * 0.3, half * 0.42, half * 0.22, 0, 0, Math.PI * 2);
      worldCtx.fill();
    } else if (b.type === 'archer_tower') {
      // Defensive stone watchtower with battlements & range ring when selected
      if (isSelected) {
        const effRange = SIM.getTowerEffectiveRange(world, b) * tilePx;
        worldCtx.save();
        worldCtx.strokeStyle = 'rgba(242, 213, 134, 0.55)';
        worldCtx.fillStyle = 'rgba(242, 213, 134, 0.08)';
        worldCtx.lineWidth = 1.5;
        worldCtx.setLineDash([6, 4]);
        worldCtx.beginPath();
        worldCtx.arc(bx, by, effRange, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();
        worldCtx.restore();
      }

      worldCtx.fillStyle = '#8e8a82';
      worldCtx.strokeStyle = '#3b3935';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Stone corner battlements
      const merlon = half * 0.42;
      worldCtx.fillStyle = '#b4afa4';
      [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].forEach(([sx, sy]) => {
        worldCtx.fillRect(bx + sx * half - merlon / 2, by + sy * half - merlon / 2, merlon, merlon);
        worldCtx.strokeRect(bx + sx * half - merlon / 2, by + sy * half - merlon / 2, merlon, merlon);
      });

      // Central parapet platform
      const core = half * 0.62;
      worldCtx.fillStyle = '#5a554c';
      worldCtx.fillRect(bx - core, by - core, core * 2, core * 2);
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.2;
      worldCtx.strokeRect(bx - core, by - core, core * 2, core * 2);

      // Actual garrisoned Archer standing atop the tower parapet!
      const dir = b.facing || 1;
      const ar = Math.max(5.5, half * 0.34);
      const ax = bx - dir * ar * 0.15;
      const ay = by + ar * 0.12;

      // Archer cloak/body in player banner color
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.lineWidth = 1.3;
      worldCtx.beginPath();
      worldCtx.arc(ax, ay, ar * 0.82, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Archer hood/head
      worldCtx.fillStyle = '#3f5f35';
      worldCtx.beginPath();
      worldCtx.arc(ax, ay - ar * 0.56, ar * 0.48, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Curved wooden bow + bowstring + nocked arrow
      const bowX = ax + dir * ar * 0.85;
      const bowY = ay - ar * 0.1;
      worldCtx.strokeStyle = '#a16207';
      worldCtx.lineWidth = 2.1;
      worldCtx.beginPath();
      if (dir > 0) {
        worldCtx.arc(bowX - ar * 0.34, bowY, ar * 0.78, -Math.PI * 0.44, Math.PI * 0.44);
      } else {
        worldCtx.arc(bowX + ar * 0.34, bowY, ar * 0.78, Math.PI * 0.56, Math.PI * 1.44);
      }
      worldCtx.stroke();

      // Bowstring
      worldCtx.strokeStyle = '#f5efe2';
      worldCtx.lineWidth = 0.9;
      worldCtx.beginPath();
      worldCtx.moveTo(bowX - dir * ar * 0.14, bowY - ar * 0.72);
      worldCtx.lineTo(bowX - dir * ar * 0.14, bowY + ar * 0.72);
      worldCtx.stroke();

      // Nocked arrow pointing outward
      worldCtx.strokeStyle = '#f8fafc';
      worldCtx.lineWidth = 1.4;
      worldCtx.beginPath();
      worldCtx.moveTo(bowX - dir * ar * 0.25, bowY);
      worldCtx.lineTo(bowX + dir * ar * 0.75, bowY);
      worldCtx.stroke();
    } else if (b.type === 'cart_grounds') {
      // Rome: Stone courtyard + Roman crimson roof + twin chariot wheels
      worldCtx.fillStyle = '#9c8b73';
      worldCtx.strokeStyle = '#4e3f2f';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Imperial banner roof strip
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.42);
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.2;
      worldCtx.strokeRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.42);

      // Twin spoked chariot wheels + axle
      const wr = half * 0.34;
      const wy = by + half * 0.28;
      worldCtx.strokeStyle = '#5c3416';
      worldCtx.lineWidth = 2.2;
      worldCtx.beginPath();
      worldCtx.moveTo(bx - half * 0.48, wy);
      worldCtx.lineTo(bx + half * 0.48, wy);
      worldCtx.stroke();

      [-0.45, 0.45].forEach((ox) => {
        const wx = bx + half * ox;
        worldCtx.strokeStyle = '#d4af37';
        worldCtx.lineWidth = 2;
        worldCtx.beginPath();
        worldCtx.arc(wx, wy, wr, 0, Math.PI * 2);
        worldCtx.stroke();
        worldCtx.lineWidth = 1;
        worldCtx.beginPath();
        worldCtx.moveTo(wx - wr, wy);
        worldCtx.lineTo(wx + wr, wy);
        worldCtx.moveTo(wx, wy - wr);
        worldCtx.lineTo(wx, wy + wr);
        worldCtx.stroke();
      });
    } else if (b.type === 'agoge') {
      // Greece: Marble temple portico + columns + bronze Spartan shield (Lambda)
      worldCtx.fillStyle = '#d6cfc2';
      worldCtx.strokeStyle = '#5b5347';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Pediment banner top
      worldCtx.fillStyle = colorHex;
      worldCtx.beginPath();
      worldCtx.moveTo(bx - half * 0.9, by - half * 0.42);
      worldCtx.lineTo(bx, by - half * 0.94);
      worldCtx.lineTo(bx + half * 0.9, by - half * 0.42);
      worldCtx.closePath();
      worldCtx.fill();
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.1;
      worldCtx.stroke();

      // Columns on left & right
      worldCtx.fillStyle = '#f3efe6';
      [-0.74, 0.56].forEach((ox) => {
        worldCtx.fillRect(bx + half * ox, by - half * 0.36, half * 0.18, half * 1.16);
      });

      // Center bronze hoplon shield with Lambda
      const sr = half * 0.4;
      worldCtx.fillStyle = '#d49a3a';
      worldCtx.strokeStyle = '#5c3c10';
      worldCtx.lineWidth = 1.5;
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.22, sr, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      worldCtx.strokeStyle = '#8b1e1e';
      worldCtx.lineWidth = 1.8;
      worldCtx.beginPath();
      worldCtx.moveTo(bx - sr * 0.45, by + half * 0.22 + sr * 0.48);
      worldCtx.lineTo(bx, by + half * 0.22 - sr * 0.48);
      worldCtx.lineTo(bx + sr * 0.45, by + half * 0.22 + sr * 0.48);
      worldCtx.stroke();
    } else if (b.type === 'elephant_training') {
      // Mali: Reinforced timber elephant pen + curved ivory tusk arch
      worldCtx.fillStyle = '#8a6842';
      worldCtx.strokeStyle = '#473018';
      worldCtx.lineWidth = 2.2;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Banner awning
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.44);
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.2;
      worldCtx.strokeRect(bx - half * 0.88, by - half * 0.88, half * 1.76, half * 0.44);

      // Elephant head silhouette + twin ivory tusks
      worldCtx.fillStyle = '#6b7280';
      worldCtx.beginPath();
      worldCtx.arc(bx, by + half * 0.2, half * 0.36, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.strokeStyle = '#f8f4e6';
      worldCtx.lineWidth = 2.4;
      worldCtx.beginPath();
      worldCtx.moveTo(bx - half * 0.22, by + half * 0.28);
      worldCtx.quadraticCurveTo(bx - half * 0.62, by + half * 0.62, bx - half * 0.52, by + half * 0.08);
      worldCtx.moveTo(bx + half * 0.22, by + half * 0.28);
      worldCtx.quadraticCurveTo(bx + half * 0.62, by + half * 0.62, bx + half * 0.52, by + half * 0.08);
      worldCtx.stroke();
    } else if (b.type === 'mosque') {
      // Persia: Sandstone courtyard + ornate teal/gold dome + corner minarets + crescent
      worldCtx.fillStyle = '#dec99f';
      worldCtx.strokeStyle = '#755c34';
      worldCtx.lineWidth = 1.8;
      worldCtx.fillRect(bx - half, by - half, half * 2, half * 2);
      worldCtx.strokeRect(bx - half, by - half, half * 2, half * 2);

      // Four slender corner minarets
      const mr = half * 0.2;
      worldCtx.fillStyle = '#f5e7c6';
      [
        [-0.78, -0.78],
        [0.78, -0.78],
        [-0.78, 0.78],
        [0.78, 0.78],
      ].forEach(([sx, sy]) => {
        worldCtx.beginPath();
        worldCtx.arc(bx + sx * half, by + sy * half, mr, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();
      });

      // Central teal/banner dome
      worldCtx.fillStyle = '#1f7a8c';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.8;
      worldCtx.beginPath();
      worldCtx.arc(bx, by, half * 0.58, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Inner player-color finial + golden crescent
      worldCtx.fillStyle = colorHex;
      worldCtx.beginPath();
      worldCtx.arc(bx, by, half * 0.26, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(bx, by, half * 0.16, 0.4, Math.PI * 1.65);
      worldCtx.stroke();
    }

    // Building HP bar when damaged
    if (b.hp < b.maxHp) {
      const pct = Math.max(0, b.hp / b.maxHp);
      const barW = half * 1.7;
      const barY = by - half - (b.spawnQueue > 0 ? 20 : 10);
      worldCtx.fillStyle = 'rgba(14, 12, 9, 0.85)';
      worldCtx.fillRect(bx - barW / 2 - 1, barY - 1, barW + 2, 6);
      worldCtx.fillStyle = pct > 0.4 ? '#48bb78' : '#e53e3e';
      worldCtx.fillRect(bx - barW / 2, barY, barW * pct, 4);
    }
  }

  function drawAnimatedHorse(cx, cy, r, dir, stride, bodyColor, farLegColor, armored) {
    const legW = Math.max(2.0, r * 0.23);
    const bodyY = cy + r * 0.08;
    const footY = cy + r * 1.02;

    // Flowing horse tail
    worldCtx.strokeStyle = '#2d190b';
    worldCtx.lineWidth = Math.max(1.8, r * 0.2);
    worldCtx.lineCap = 'round';
    worldCtx.beginPath();
    worldCtx.moveTo(cx - dir * r * 0.92, bodyY - r * 0.05);
    worldCtx.quadraticCurveTo(cx - dir * r * 1.32, bodyY + r * 0.12, cx - dir * r * 1.22, bodyY + r * 0.5);
    worldCtx.stroke();

    // Far-side legs
    worldCtx.strokeStyle = farLegColor;
    worldCtx.lineWidth = legW;
    worldCtx.beginPath();
    worldCtx.moveTo(cx - dir * r * 0.56, bodyY + r * 0.22);
    worldCtx.lineTo(cx - dir * r * 0.62 - stride, footY - r * 0.06);
    worldCtx.moveTo(cx + dir * r * 0.56, bodyY + r * 0.22);
    worldCtx.lineTo(cx + dir * r * 0.62 + stride, footY - r * 0.06);
    worldCtx.stroke();

    // Horse barrel / body
    worldCtx.fillStyle = bodyColor;
    worldCtx.strokeStyle = '#23150b';
    worldCtx.lineWidth = 1.4;
    worldCtx.beginPath();
    worldCtx.ellipse(cx, bodyY, r * 0.98, r * 0.44, 0, 0, Math.PI * 2);
    worldCtx.fill();
    worldCtx.stroke();

    // Steel armor barding for French Knights
    if (armored) {
      worldCtx.fillStyle = '#94a3b8';
      worldCtx.strokeStyle = '#e2e8f0';
      worldCtx.lineWidth = 1.2;
      worldCtx.beginPath();
      worldCtx.ellipse(cx + dir * r * 0.1, bodyY - r * 0.02, r * 0.82, r * 0.34, 0, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
    }

    // Near-side legs + dark hooves
    const drawLeg = (topX, botX) => {
      worldCtx.strokeStyle = bodyColor;
      worldCtx.lineWidth = legW;
      worldCtx.beginPath();
      worldCtx.moveTo(topX, bodyY + r * 0.25);
      worldCtx.lineTo(botX, footY);
      worldCtx.stroke();

      worldCtx.strokeStyle = '#1c120a';
      worldCtx.lineWidth = legW + 0.5;
      worldCtx.beginPath();
      worldCtx.moveTo(botX, footY - r * 0.14);
      worldCtx.lineTo(botX, footY + r * 0.04);
      worldCtx.stroke();
    };
    drawLeg(cx - dir * r * 0.72, cx - dir * r * 0.78 + stride);
    drawLeg(cx + dir * r * 0.7, cx + dir * r * 0.76 - stride);

    // Arched horse neck
    worldCtx.fillStyle = armored ? '#cbd5e1' : bodyColor;
    worldCtx.strokeStyle = '#23150b';
    worldCtx.lineWidth = 1.3;
    worldCtx.beginPath();
    worldCtx.moveTo(cx + dir * r * 0.55, bodyY - r * 0.15);
    worldCtx.lineTo(cx + dir * r * 0.92, bodyY - r * 0.76);
    worldCtx.lineTo(cx + dir * r * 1.16, bodyY - r * 0.56);
    worldCtx.lineTo(cx + dir * r * 0.88, bodyY + r * 0.12);
    worldCtx.closePath();
    worldCtx.fill();
    worldCtx.stroke();

    // Dark mane
    worldCtx.strokeStyle = '#2d190b';
    worldCtx.lineWidth = Math.max(1.6, r * 0.16);
    worldCtx.beginPath();
    worldCtx.moveTo(cx + dir * r * 0.56, bodyY - r * 0.24);
    worldCtx.lineTo(cx + dir * r * 0.9, bodyY - r * 0.74);
    worldCtx.stroke();

    // Horse head / muzzle & armored chanfron
    const hx = cx + dir * r * 1.15;
    const hy = bodyY - r * 0.62;
    worldCtx.fillStyle = bodyColor;
    worldCtx.strokeStyle = '#23150b';
    worldCtx.lineWidth = 1.25;
    worldCtx.beginPath();
    worldCtx.ellipse(hx, hy, r * 0.4, r * 0.24, dir * 0.35, 0, Math.PI * 2);
    worldCtx.fill();
    worldCtx.stroke();

    if (armored) {
      worldCtx.fillStyle = '#e2e8f0';
      worldCtx.beginPath();
      worldCtx.ellipse(hx + dir * r * 0.08, hy - r * 0.05, r * 0.26, r * 0.12, dir * 0.35, 0, Math.PI * 2);
      worldCtx.fill();
    }

    // Ear
    worldCtx.fillStyle = bodyColor;
    worldCtx.beginPath();
    worldCtx.moveTo(cx + dir * r * 0.92, bodyY - r * 0.78);
    worldCtx.lineTo(cx + dir * r * 0.98, bodyY - r * 1.05);
    worldCtx.lineTo(cx + dir * r * 1.08, bodyY - r * 0.78);
    worldCtx.closePath();
    worldCtx.fill();
    worldCtx.stroke();

    return bodyY;
  }

  function drawUnit(u, vx, vy, tilePx, colorHex, isSelected) {
    const r = Math.max(7, tilePx * 0.44);
    const isMountedArcher = u.type === 'archer' && Boolean(u.isMountedArcher);
    const isLarge =
      u.type === 'cavalry' ||
      u.type === 'knight' ||
      u.type === 'chariot' ||
      u.type === 'elephant_rider' ||
      isMountedArcher;
    const isHuge = u.type === 'chariot' || u.type === 'elephant_rider';
    const swing = u.attackAnimTimer > 0 ? Math.sin((u.attackAnimTimer / 0.24) * Math.PI) * 0.65 : 0;
    const bob =
      (u.state === 'gathering' || u.state === 'working_farm' || u.state === 'working_mine') && !u.paused
        ? Math.sin(sim.elapsed * 10) * (tilePx * 0.07)
        : 0;
    const dir = u.facing || 1;
    const isRiding = u.state === 'moving' || u.state === 'attacking';

    // Selection ring
    if (isSelected) {
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 2.4;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy, r * (isHuge ? 1.9 : isLarge ? 1.55 : 1.0) + 5, 0, Math.PI * 2);
      worldCtx.stroke();
    }

    // Greek Spartan 8+ Phalanx subtle golden aura
    if (u.type === 'spartan' && u.phalanxActive && !u.undead) {
      worldCtx.strokeStyle = 'rgba(242, 213, 134, 0.68)';
      worldCtx.lineWidth = 1.8;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy + r * 0.2, r * 1.18, 0, Math.PI * 2);
      worldCtx.stroke();
    }

    // Ground shadow
    worldCtx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    worldCtx.beginPath();
    worldCtx.ellipse(
      vx,
      vy + r * (isHuge ? 1.1 : isLarge ? 0.9 : 0.75),
      r * (isHuge ? 1.65 : isLarge ? 1.3 : 0.85),
      r * (isHuge ? 0.56 : 0.45),
      0,
      0,
      Math.PI * 2
    );
    worldCtx.fill();

    // EGYPTIAN UNDEAD MUMMY MODE (overrides normal sprite for 2 seconds upon death!)
    if (u.undead) {
      const auraR = r * 1.15 + Math.sin(sim.elapsed * 14) * 1.5;
      worldCtx.strokeStyle = 'rgba(134, 239, 172, 0.78)';
      worldCtx.fillStyle = 'rgba(214, 188, 120, 0.2)';
      worldCtx.lineWidth = 2;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy, auraR, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Linen-wrapped mummy body
      worldCtx.fillStyle = '#e5dcc2';
      worldCtx.strokeStyle = '#5c4e32';
      worldCtx.lineWidth = 1.5;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy + r * 0.05, r * 0.8, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Bandage wrap stripes across torso
      worldCtx.strokeStyle = '#8b7752';
      worldCtx.lineWidth = 1.3;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - r * 0.65, vy - r * 0.15);
      worldCtx.lineTo(vx + r * 0.65, vy + r * 0.1);
      worldCtx.moveTo(vx - r * 0.6, vy + r * 0.25);
      worldCtx.lineTo(vx + r * 0.6, vy + r * 0.45);
      worldCtx.stroke();

      // Outstretched bandaged mummy arms
      worldCtx.strokeStyle = '#dfd4b5';
      worldCtx.lineWidth = Math.max(2.4, r * 0.28);
      worldCtx.beginPath();
      worldCtx.moveTo(vx + dir * r * 0.4, vy - r * 0.15);
      worldCtx.lineTo(vx + dir * r * (1.15 + swing * 0.4), vy - r * 0.25);
      worldCtx.moveTo(vx + dir * r * 0.35, vy + r * 0.18);
      worldCtx.lineTo(vx + dir * r * (1.05 + swing * 0.4), vy + r * 0.08);
      worldCtx.stroke();

      // Bandaged mummy head
      worldCtx.fillStyle = '#eee6ce';
      worldCtx.strokeStyle = '#5c4e32';
      worldCtx.lineWidth = 1.4;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.62, r * 0.46, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Glowing emerald-gold undead eyes
      worldCtx.fillStyle = '#68f0a4';
      worldCtx.beginPath();
      worldCtx.arc(vx + dir * r * 0.12 - r * 0.11, vy - r * 0.64, Math.max(1.5, r * 0.11), 0, Math.PI * 2);
      worldCtx.arc(vx + dir * r * 0.12 + r * 0.11, vy - r * 0.64, Math.max(1.5, r * 0.11), 0, Math.PI * 2);
      worldCtx.fill();

      // 2-second undead countdown bar
      const pct = Math.max(0, Math.min(1, u.undeadTimer / (SIM.EGYPT_UNDEAD_DURATION || 2.0)));
      const barW = Math.max(26, r * 2.5);
      const by = vy - r * 1.7;
      worldCtx.fillStyle = 'rgba(14, 12, 9, 0.85)';
      worldCtx.fillRect(vx - barW / 2 - 1, by - 1, barW + 2, 6);
      worldCtx.fillStyle = '#68f0a4';
      worldCtx.fillRect(vx - barW / 2, by, barW * pct, 4);
      return;
    }

    if (u.type === 'cavalry' || u.type === 'knight' || isMountedArcher) {
      const isKnight = u.type === 'knight';
      const stride = isRiding ? Math.sin(sim.elapsed * (isMountedArcher ? 15 : 14)) * r * 0.34 : 0;
      const bodyColor = isKnight ? '#4a3525' : isMountedArcher ? '#9c6e3e' : '#7c4d2b';
      const farLegColor = isKnight ? '#2d1f15' : '#4e2e17';
      const bodyY = drawAnimatedHorse(vx, vy, r, dir, stride, bodyColor, farLegColor, isKnight);

      // Saddle cloth + Rider tunic
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = isKnight ? '#f2d586' : '#14110d';
      worldCtx.lineWidth = 1.4;
      worldCtx.fillRect(vx - r * 0.36, bodyY - r * 0.35, r * 0.72, r * 0.48);
      if (isKnight) {
        worldCtx.strokeRect(vx - r * 0.36, bodyY - r * 0.35, r * 0.72, r * 0.48);
      }

      // Rider torso (steel plate for Knight, banner tunic for Cavalry/Mounted Archer)
      worldCtx.fillStyle = isKnight ? '#cbd5e1' : colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.beginPath();
      worldCtx.arc(vx - dir * r * 0.05, bodyY - r * 0.56, r * (isKnight ? 0.54 : 0.48), 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      if (isKnight) {
        // Knight visor helmet + crimson/gold plume + armored kite shield
        worldCtx.fillStyle = '#e2e8f0';
        worldCtx.strokeStyle = '#334155';
        worldCtx.lineWidth = 1.5;
        worldCtx.beginPath();
        worldCtx.arc(vx - dir * r * 0.05, bodyY - r * 1.12, r * 0.36, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();

        // Helmet visor slit
        worldCtx.strokeStyle = '#1e293b';
        worldCtx.lineWidth = 1.6;
        worldCtx.beginPath();
        worldCtx.moveTo(vx + dir * r * 0.02, bodyY - r * 1.12);
        worldCtx.lineTo(vx + dir * r * 0.28, bodyY - r * 1.12);
        worldCtx.stroke();

        // Knight plume
        worldCtx.strokeStyle = colorHex;
        worldCtx.lineWidth = 2.6;
        worldCtx.beginPath();
        worldCtx.moveTo(vx - dir * r * 0.08, bodyY - r * 1.44);
        worldCtx.quadraticCurveTo(vx - dir * r * 0.42, bodyY - r * 1.56, vx - dir * r * 0.55, bodyY - r * 1.2);
        worldCtx.stroke();

        // Knight armored shield with banner stripe
        worldCtx.fillStyle = colorHex;
        worldCtx.strokeStyle = '#f2d586';
        worldCtx.lineWidth = 1.5;
        worldCtx.beginPath();
        worldCtx.moveTo(vx + dir * r * 0.15, bodyY - r * 0.72);
        worldCtx.lineTo(vx + dir * r * 0.58, bodyY - r * 0.62);
        worldCtx.lineTo(vx + dir * r * 0.45, bodyY - r * 0.1);
        worldCtx.lineTo(vx + dir * r * 0.12, bodyY - r * 0.25);
        worldCtx.closePath();
        worldCtx.fill();
        worldCtx.stroke();

        // Heavy gilded knight lance
        worldCtx.strokeStyle = '#f8fafc';
        worldCtx.lineWidth = 2.6;
        worldCtx.beginPath();
        worldCtx.moveTo(vx - dir * r * 0.32, bodyY - r * 0.5);
        worldCtx.lineTo(vx + dir * r * (1.85 + swing), bodyY - r * (1.02 - swing * 0.4));
        worldCtx.stroke();
      } else if (isMountedArcher) {
        // Mongolian Mounted Archer: fur-trimmed steppe helmet + recurved bow
        worldCtx.fillStyle = '#3f5f35';
        worldCtx.strokeStyle = '#d4af37';
        worldCtx.lineWidth = 1.3;
        worldCtx.beginPath();
        worldCtx.arc(vx - dir * r * 0.05, bodyY - r * 1.06, r * 0.34, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();

        const bowX = vx + dir * r * 0.68;
        const bowY = bodyY - r * 0.68;
        worldCtx.strokeStyle = '#a16207';
        worldCtx.lineWidth = 2.3;
        worldCtx.beginPath();
        if (dir > 0) {
          worldCtx.arc(bowX - r * 0.32, bowY, r * 0.68, -Math.PI * 0.42, Math.PI * 0.42);
        } else {
          worldCtx.arc(bowX + r * 0.32, bowY, r * 0.68, Math.PI * 0.58, Math.PI * 1.42);
        }
        worldCtx.stroke();
        worldCtx.strokeStyle = '#f5efe2';
        worldCtx.lineWidth = 0.95;
        worldCtx.beginPath();
        worldCtx.moveTo(bowX - dir * r * 0.15, bowY - r * 0.62);
        worldCtx.lineTo(bowX - dir * r * 0.15, bowY + r * 0.62);
        worldCtx.stroke();
      } else {
        // Standard Cavalry steel helmet + lance
        worldCtx.fillStyle = '#d4d8df';
        worldCtx.beginPath();
        worldCtx.arc(vx - dir * r * 0.05, bodyY - r * 1.08, r * 0.32, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();

        worldCtx.strokeStyle = '#e2e8f0';
        worldCtx.lineWidth = 2.1;
        worldCtx.beginPath();
        worldCtx.moveTo(vx - dir * r * 0.28, bodyY - r * 0.48);
        worldCtx.lineTo(vx + dir * r * (1.72 + swing), bodyY - r * (0.95 - swing * 0.4));
        worldCtx.stroke();
      }
    } else if (u.type === 'chariot') {
      // ROME CHARIOT: Two animated horses pulling a wheeled chariot with a warrior riding!
      const hr = r * 0.72;
      const stride = isRiding ? Math.sin(sim.elapsed * 16) * hr * 0.38 : 0;
      const h1x = vx + dir * r * 0.78;
      const h1y = vy - r * 0.32;
      const h2x = vx + dir * r * 0.92;
      const h2y = vy + r * 0.22;

      // Back horse (slightly higher)
      drawAnimatedHorse(h1x, h1y, hr, dir, -stride, '#8c5a32', '#4e2e17', false);
      // Front horse (slightly lower)
      drawAnimatedHorse(h2x, h2y, hr, dir, stride, '#b37a46', '#5e3a1e', false);

      // Harness shafts linking both horses to chariot cab
      const cabX = vx - dir * r * 0.62;
      const cabY = vy + r * 0.15;
      worldCtx.strokeStyle = '#6b4226';
      worldCtx.lineWidth = 2.1;
      worldCtx.beginPath();
      worldCtx.moveTo(cabX + dir * r * 0.2, cabY - r * 0.2);
      worldCtx.lineTo(h1x + dir * hr * 0.3, h1y + hr * 0.08);
      worldCtx.moveTo(cabX + dir * r * 0.2, cabY + r * 0.1);
      worldCtx.lineTo(h2x + dir * hr * 0.3, h2y + hr * 0.08);
      worldCtx.stroke();

      // Chariot armored wooden/gold cab
      worldCtx.fillStyle = '#7c4a21';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.7;
      worldCtx.beginPath();
      worldCtx.roundRect(cabX - r * 0.56, cabY - r * 0.42, r * 1.05, r * 0.72, 4);
      worldCtx.fill();
      worldCtx.stroke();

      // Banner trim on chariot side
      worldCtx.fillStyle = colorHex;
      worldCtx.fillRect(cabX - r * 0.46, cabY - r * 0.28, r * 0.85, r * 0.26);

      // Roman warrior riding inside the chariot
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.lineWidth = 1.3;
      worldCtx.beginPath();
      worldCtx.arc(cabX - dir * r * 0.05, cabY - r * 0.62, r * 0.44, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Roman bronze helmet + crimson crest
      worldCtx.fillStyle = '#e5b869';
      worldCtx.beginPath();
      worldCtx.arc(cabX - dir * r * 0.05, cabY - r * 1.1, r * 0.3, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
      worldCtx.strokeStyle = '#dc2626';
      worldCtx.lineWidth = 2.4;
      worldCtx.beginPath();
      worldCtx.arc(cabX - dir * r * 0.05, cabY - r * 1.18, r * 0.34, Math.PI * 1.1, Math.PI * 1.9);
      worldCtx.stroke();

      // Chariot warrior spear
      worldCtx.strokeStyle = '#f1f5f9';
      worldCtx.lineWidth = 2.1;
      worldCtx.beginPath();
      worldCtx.moveTo(cabX - dir * r * 0.25, cabY - r * 0.65);
      worldCtx.lineTo(cabX + dir * r * (1.45 + swing), cabY - r * (1.05 - swing * 0.35));
      worldCtx.stroke();

      // Spoked golden-rimmed chariot wheel
      const wx = cabX - dir * r * 0.1;
      const wy = cabY + r * 0.35;
      const wr = r * 0.44;
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.fillStyle = 'rgba(40, 24, 12, 0.45)';
      worldCtx.lineWidth = 2.2;
      worldCtx.beginPath();
      worldCtx.arc(wx, wy, wr, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
      const spin = isRiding ? sim.elapsed * 12 * dir : 0;
      worldCtx.lineWidth = 1.2;
      for (let k = 0; k < 4; k++) {
        const a = spin + (k * Math.PI) / 4;
        worldCtx.beginPath();
        worldCtx.moveTo(wx - Math.cos(a) * wr, wy - Math.sin(a) * wr);
        worldCtx.lineTo(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr);
        worldCtx.stroke();
      }
    } else if (u.type === 'elephant_rider') {
      // MALI WAR ELEPHANT + RIDER
      const er = r * 1.22;
      const stride = isRiding ? Math.sin(sim.elapsed * 7) * er * 0.22 : 0;
      const bodyY = vy + er * 0.06;
      const footY = vy + er * 1.0;

      // 4 thick elephant legs (far pair + near pair)
      const legW = Math.max(3.6, er * 0.32);
      worldCtx.strokeStyle = '#4b5563';
      worldCtx.lineWidth = legW;
      worldCtx.lineCap = 'round';
      worldCtx.beginPath();
      worldCtx.moveTo(vx - dir * er * 0.55, bodyY + er * 0.25);
      worldCtx.lineTo(vx - dir * er * 0.58 - stride, footY - er * 0.06);
      worldCtx.moveTo(vx + dir * er * 0.5, bodyY + er * 0.25);
      worldCtx.lineTo(vx + dir * er * 0.52 + stride, footY - er * 0.06);
      worldCtx.stroke();

      // Massive elephant torso
      worldCtx.fillStyle = '#6b7280';
      worldCtx.strokeStyle = '#1f2937';
      worldCtx.lineWidth = 1.8;
      worldCtx.beginPath();
      worldCtx.ellipse(vx - dir * er * 0.05, bodyY, er * 1.05, er * 0.68, 0, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Near-side thick legs
      worldCtx.strokeStyle = '#6b7280';
      worldCtx.lineWidth = legW;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - dir * er * 0.72, bodyY + er * 0.28);
      worldCtx.lineTo(vx - dir * er * 0.74 + stride, footY);
      worldCtx.moveTo(vx + dir * er * 0.62, bodyY + er * 0.28);
      worldCtx.lineTo(vx + dir * er * 0.64 - stride, footY);
      worldCtx.stroke();

      // Elephant head + large ear
      const hx = vx + dir * er * 0.92;
      const hy = bodyY - er * 0.16;
      worldCtx.fillStyle = '#6b7280';
      worldCtx.strokeStyle = '#1f2937';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(hx, hy, er * 0.54, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Flapping ear
      worldCtx.fillStyle = '#525b68';
      worldCtx.beginPath();
      worldCtx.ellipse(hx - dir * er * 0.28, hy + er * 0.05, er * 0.34, er * 0.48, dir * 0.15, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Raised curling trunk
      worldCtx.strokeStyle = '#6b7280';
      worldCtx.lineWidth = Math.max(3.2, er * 0.28);
      worldCtx.beginPath();
      worldCtx.moveTo(hx + dir * er * 0.42, hy + er * 0.05);
      worldCtx.quadraticCurveTo(
        hx + dir * er * (0.98 + swing * 0.3),
        hy + er * (0.4 - swing * 0.6),
        hx + dir * er * (0.85 + swing * 0.4),
        hy + er * (0.78 - swing * 0.9)
      );
      worldCtx.stroke();

      // Curved white ivory tusks
      worldCtx.strokeStyle = '#fefce8';
      worldCtx.lineWidth = Math.max(2.4, er * 0.18);
      worldCtx.beginPath();
      worldCtx.moveTo(hx + dir * er * 0.3, hy + er * 0.22);
      worldCtx.quadraticCurveTo(hx + dir * er * 0.85, hy + er * 0.55, hx + dir * er * 1.05, hy + er * 0.08);
      worldCtx.stroke();

      // Ornate gilded howdah saddle cloth on back
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.6;
      worldCtx.fillRect(vx - er * 0.48, bodyY - er * 0.72, er * 0.9, er * 0.54);
      worldCtx.strokeRect(vx - er * 0.48, bodyY - er * 0.72, er * 0.9, er * 0.54);

      // Elephant Rider seated atop howdah
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.lineWidth = 1.4;
      worldCtx.beginPath();
      worldCtx.arc(vx - dir * er * 0.02, bodyY - er * 0.96, r * 0.46, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
      worldCtx.fillStyle = '#f2d586';
      worldCtx.beginPath();
      worldCtx.arc(vx - dir * er * 0.02, bodyY - er * 1.38, r * 0.3, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Rider war spear
      worldCtx.strokeStyle = '#f8fafc';
      worldCtx.lineWidth = 2.2;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - dir * er * 0.2, bodyY - er * 0.95);
      worldCtx.lineTo(vx + dir * er * (1.25 + swing * 0.5), bodyY - er * (1.2 - swing * 0.35));
      worldCtx.stroke();
    } else if (u.type === 'spartan') {
      // GREECE SPARTAN: Crimson/banner cape, bronze armor, crested Corinthian helmet, Lambda hoplon shield & dory spear
      // Flowing cloak behind
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.lineWidth = 1.3;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - dir * r * 0.2, vy - r * 0.3);
      worldCtx.lineTo(vx - dir * r * 1.05, vy + r * 0.55);
      worldCtx.lineTo(vx - dir * r * 0.25, vy + r * 0.72);
      worldCtx.closePath();
      worldCtx.fill();
      worldCtx.stroke();

      // Bronze cuirass torso
      worldCtx.fillStyle = '#c88d32';
      worldCtx.strokeStyle = '#3b2509';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy + r * 0.04, r * 0.82, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Corinthian bronze helmet + crimson crest
      worldCtx.fillStyle = '#e5b869';
      worldCtx.strokeStyle = '#3b2509';
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.62, r * 0.46, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      worldCtx.strokeStyle = '#dc2626';
      worldCtx.lineWidth = 3.0;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.72, r * 0.48, Math.PI * 1.05, Math.PI * 1.95);
      worldCtx.stroke();

      // Long Spartan Dory Spear
      worldCtx.strokeStyle = '#e2e8f0';
      worldCtx.lineWidth = 2.4;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - dir * r * 0.55, vy + r * 0.2);
      worldCtx.lineTo(vx + dir * r * (1.75 + swing), vy - r * (0.75 - swing * 0.45));
      worldCtx.stroke();

      // Round bronze Hoplon Shield with Lambda
      const sx = vx + dir * r * 0.52;
      const sy = vy + r * 0.1;
      worldCtx.fillStyle = '#d49a3a';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(sx, sy, r * 0.54, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      worldCtx.strokeStyle = '#8b1e1e';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.moveTo(sx - r * 0.22, sy + r * 0.24);
      worldCtx.lineTo(sx, sy - r * 0.24);
      worldCtx.lineTo(sx + r * 0.22, sy + r * 0.24);
      worldCtx.stroke();
    } else if (u.type === 'priest') {
      // PERSIA PRIEST: Robes, ornate turban, glowing conversion staff
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.moveTo(vx - r * 0.72, vy + r * 0.72);
      worldCtx.lineTo(vx - r * 0.46, vy - r * 0.42);
      worldCtx.lineTo(vx + r * 0.46, vy - r * 0.42);
      worldCtx.lineTo(vx + r * 0.72, vy + r * 0.72);
      worldCtx.closePath();
      worldCtx.fill();
      worldCtx.stroke();

      // White & gold Persian turban
      worldCtx.fillStyle = '#f8fafc';
      worldCtx.strokeStyle = '#d4af37';
      worldCtx.lineWidth = 1.5;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.62, r * 0.48, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
      worldCtx.fillStyle = '#a855f7';
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.72, r * 0.14, 0, Math.PI * 2);
      worldCtx.fill();

      // Ornate golden staff + glowing violet-gold orb
      const stX = vx + dir * r * 0.78;
      worldCtx.strokeStyle = '#d4af37';
      worldCtx.lineWidth = 2.3;
      worldCtx.beginPath();
      worldCtx.moveTo(stX, vy + r * 0.68);
      worldCtx.lineTo(stX, vy - r * 1.15);
      worldCtx.stroke();

      const glow = 0.26 + Math.sin(sim.elapsed * 8) * 0.06;
      worldCtx.fillStyle = `rgba(192, 132, 252, ${glow + 0.35})`;
      worldCtx.beginPath();
      worldCtx.arc(stX, vy - r * 1.25, r * 0.42, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.fillStyle = '#f5d0fe';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.2;
      worldCtx.beginPath();
      worldCtx.arc(stX, vy - r * 1.25, r * 0.24, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();
    } else {
      // Human body (tunic) — Villager, Melee, Standard Archer
      worldCtx.fillStyle = colorHex;
      worldCtx.strokeStyle = '#14110d';
      worldCtx.lineWidth = 1.6;
      worldCtx.beginPath();
      worldCtx.arc(vx, vy + bob * 0.5, r * 0.78, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      // Head / Helmet
      worldCtx.fillStyle = u.type === 'melee' ? '#cbd5e1' : u.type === 'archer' ? '#3f5f35' : '#f2d0a7';
      worldCtx.beginPath();
      worldCtx.arc(vx, vy - r * 0.55 + bob, r * 0.44, 0, Math.PI * 2);
      worldCtx.fill();
      worldCtx.stroke();

      if (u.type === 'melee') {
        // Gleaming sword blade + crossguard
        const sx = vx + u.facing * r * 0.65;
        const sy = vy + r * 0.05;
        worldCtx.save();
        worldCtx.translate(sx, sy);
        worldCtx.rotate(u.facing * (-0.55 + swing));
        worldCtx.strokeStyle = '#f1f5f9';
        worldCtx.lineWidth = 2.6;
        worldCtx.beginPath();
        worldCtx.moveTo(0, 0);
        worldCtx.lineTo(0, -r * 1.45);
        worldCtx.stroke();
        worldCtx.strokeStyle = '#e5b869';
        worldCtx.lineWidth = 2.2;
        worldCtx.beginPath();
        worldCtx.moveTo(-r * 0.32, -r * 0.22);
        worldCtx.lineTo(r * 0.32, -r * 0.22);
        worldCtx.stroke();
        worldCtx.restore();
      } else if (u.type === 'archer') {
        // Curved wooden bow + bowstring
        const bx = vx + u.facing * r * 0.78;
        const by = vy - r * 0.1;
        worldCtx.strokeStyle = '#a16207';
        worldCtx.lineWidth = 2.4;
        worldCtx.beginPath();
        if (u.facing > 0) {
          worldCtx.arc(bx - r * 0.35, by, r * 0.75, -Math.PI * 0.42, Math.PI * 0.42);
        } else {
          worldCtx.arc(bx + r * 0.35, by, r * 0.75, Math.PI * 0.58, Math.PI * 1.42);
        }
        worldCtx.stroke();
        // Bowstring
        worldCtx.strokeStyle = '#f5efe2';
        worldCtx.lineWidth = 1;
        worldCtx.beginPath();
        worldCtx.moveTo(bx - u.facing * r * 0.18, by - r * 0.7);
        worldCtx.lineTo(bx - u.facing * r * 0.18, by + r * 0.7);
        worldCtx.stroke();
      } else if (u.carrying) {
        // Villager carry bundle
        const carryX = vx + u.facing * r * 0.88;
        const carryY = vy - r * 0.05;
        if (u.carrying.type === 'wood') {
          worldCtx.fillStyle = '#9c6b3e';
          worldCtx.strokeStyle = '#f2d586';
          worldCtx.lineWidth = 1;
          worldCtx.fillRect(carryX - r * 0.38, carryY - r * 0.24, r * 0.76, r * 0.46);
          worldCtx.strokeRect(carryX - r * 0.38, carryY - r * 0.24, r * 0.76, r * 0.46);
        } else {
          worldCtx.fillStyle = '#e53e3e';
          worldCtx.strokeStyle = '#ffd5d5';
          worldCtx.lineWidth = 1;
          worldCtx.beginPath();
          worldCtx.arc(carryX, carryY, r * 0.34, 0, Math.PI * 2);
          worldCtx.fill();
          worldCtx.stroke();
        }
      }
    }

    // Progress bar for gathering, farming, or training
    let progressPct = null;
    let progressColor = '#e5b869';
    if (u.state === 'gathering') {
      progressPct = Math.min(1, u.gatherTimer / SIM.GATHER_DURATION);
      progressColor = u.assignedTask === 'chop' ? '#e5b869' : '#f27272';
    } else if (u.state === 'training' && u.trainDuration > 0) {
      progressPct = Math.min(1, u.trainTimer / u.trainDuration);
      progressColor = '#63b3ed';
    } else if (u.state === 'working_farm') {
      progressPct = Math.min(1, u.workTimer / SIM.FARM_CYCLE_SECONDS);
      progressColor = '#f28b82';
    }

    if (progressPct !== null) {
      const barW = Math.max(26, r * 2.5);
      const bx = vx - barW / 2;
      const by = vy - r * 1.75;
      worldCtx.fillStyle = 'rgba(14, 12, 9, 0.82)';
      worldCtx.fillRect(bx - 1, by - 1, barW + 2, 7);
      worldCtx.fillStyle = progressColor;
      worldCtx.fillRect(bx, by, barW * progressPct, 5);
    }

    // Unit HP bar when damaged
    if (u.hp < u.maxHp) {
      const pct = Math.max(0, u.hp / u.maxHp);
      const barW = Math.max(24, r * 2.4);
      const by = vy - r * (isHuge ? 2.15 : isLarge ? 1.8 : 1.55) - (progressPct !== null ? 9 : 0);
      worldCtx.fillStyle = 'rgba(14, 12, 9, 0.85)';
      worldCtx.fillRect(vx - barW / 2 - 1, by - 1, barW + 2, 6);
      worldCtx.fillStyle = pct > 0.4 ? '#48bb78' : '#e53e3e';
      worldCtx.fillRect(vx - barW / 2, by, barW * pct, 4);
    }

    // Paused badge for clicked villager
    if (u.paused) {
      worldCtx.font = '700 10px Inter, sans-serif';
      worldCtx.textAlign = 'center';
      const pillW = 48;
      const pillY = vy - r * 2.55 - 8;
      worldCtx.fillStyle = 'rgba(20, 17, 12, 0.9)';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1;
      worldCtx.fillRect(vx - pillW / 2, pillY, pillW, 14);
      worldCtx.strokeRect(vx - pillW / 2, pillY, pillW, 14);
      worldCtx.fillStyle = '#f2d586';
      worldCtx.fillText('PAUSED', vx, pillY + 10.5);
    }
  }

  function drawWorld() {
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    const tilePx = getTilePx();

    // Delegate to 2.5D Chunked + Sprite-Atlas + Pooled-FX World Renderer
    if (window.AOE_RENDER_WORLD) {
      window.AOE_RENDER_WORLD.drawWorld({
        ctx: worldCtx,
        world,
        sim,
        camera,
        tilePx,
        viewW,
        viewH,
        fogEnabled,
        mySlot,
        placingBuildingType,
        relocatingBuildingId,
        hoverWorld,
        isBoxSelecting,
        boxStartScreen,
        boxCurScreen,
        worldCanvas,
      });
      return;
    }

    const { width, height, terrain, elevation, trees, bushes, explored, circles } = world;

    worldCtx.fillStyle = '#0e0c09';
    worldCtx.fillRect(0, 0, viewW, viewH);

    const startX = Math.max(0, Math.floor(camera.x - viewW / (2 * tilePx)) - 1);
    const endX = Math.min(width - 1, Math.ceil(camera.x + viewW / (2 * tilePx)) + 1);
    const startY = Math.max(0, Math.floor(camera.y - viewH / (2 * tilePx)) - 1);
    const endY = Math.min(height - 1, Math.ceil(camera.y + viewH / (2 * tilePx)) + 1);

    const originX = viewW / 2 - camera.x * tilePx;
    const originY = viewH / 2 - camera.y * tilePx;
    const drawSize = Math.ceil(tilePx) + 0.5;

    // 1. Terrain tiles
    for (let y = startY; y <= endY; y++) {
      const sy = originY + y * tilePx;
      const row = y * width;
      for (let x = startX; x <= endX; x++) {
        const idx = row + x;
        const sx = originX + x * tilePx;

        if (fogEnabled && explored[idx] === 0) {
          worldCtx.fillStyle = '#100e0b';
          worldCtx.fillRect(sx, sy, drawSize, drawSize);
          continue;
        }

        const t = terrain[idx];
        const elev = elevation[idx];
        worldCtx.fillStyle = rgbCss(getTileRgb(t, elev));
        worldCtx.fillRect(sx, sy, drawSize, drawSize);

        if (tilePx >= 11) {
          if (x + 1 < width && elevation[idx + 1] !== elev) {
            worldCtx.fillStyle = elevation[idx + 1] > elev ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.08)';
            worldCtx.fillRect(sx + tilePx - 1.5, sy, 1.5, tilePx);
          }
          if (y + 1 < height && elevation[idx + width] !== elev) {
            worldCtx.fillStyle = elevation[idx + width] > elev ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.08)';
            worldCtx.fillRect(sx, sy + tilePx - 1.5, tilePx, 1.5);
          }
        }

        if ((t === TERRAIN.RIVER || t === TERRAIN.SWAMP_WATER) && tilePx >= 12 && (x * 7 + y * 13) % 5 === 0) {
          worldCtx.fillStyle = t === TERRAIN.RIVER ? 'rgba(180,224,255,0.22)' : 'rgba(155,190,170,0.16)';
          worldCtx.fillRect(sx + tilePx * 0.2, sy + tilePx * 0.45, tilePx * 0.55, Math.max(1.5, tilePx * 0.08));
        }

        if (t === TERRAIN.SWAMP_MARSH && tilePx >= 12 && (x * 11 + y * 5) % 4 === 0) {
          worldCtx.fillStyle = 'rgba(42, 56, 30, 0.45)';
          worldCtx.fillRect(sx + tilePx * 0.35, sy + tilePx * 0.3, Math.max(1.5, tilePx * 0.08), tilePx * 0.36);
          worldCtx.fillRect(sx + tilePx * 0.55, sy + tilePx * 0.36, Math.max(1.5, tilePx * 0.08), tilePx * 0.3);
        }
      }
    }

    // 2. Circular Hill & Mountain contours
    if (circles.length > 0) {
      worldCtx.save();
      for (const c of circles) {
        const cxPx = originX + c.cx * tilePx;
        const cyPx = originY + c.cy * tilePx;
        const rPx = c.r * tilePx;
        if (cxPx + rPx < 0 || cxPx - rPx > viewW || cyPx + rPx < 0 || cyPx - rPx > viewH) continue;

        const cIdx =
          Math.min(height - 1, Math.max(0, Math.floor(c.cy))) * width +
          Math.min(width - 1, Math.max(0, Math.floor(c.cx)));
        if (fogEnabled && explored[cIdx] === 0) continue;

        if (c.kind === 'hill') {
          worldCtx.strokeStyle = 'rgba(26, 44, 15, 0.34)';
          worldCtx.lineWidth = Math.max(1, tilePx * 0.065);
          [1.0, 0.7, 0.36].forEach((ring) => {
            worldCtx.beginPath();
            worldCtx.arc(cxPx, cyPx, rPx * ring, 0, Math.PI * 2);
            worldCtx.stroke();
          });
        } else if (c.kind === 'mountain') {
          worldCtx.strokeStyle = 'rgba(18, 18, 20, 0.52)';
          worldCtx.lineWidth = Math.max(1.2, tilePx * 0.09);
          [1.0, 0.68, 0.34].forEach((ring) => {
            worldCtx.beginPath();
            worldCtx.arc(cxPx, cyPx, rPx * ring, 0, Math.PI * 2);
            worldCtx.stroke();
          });
          worldCtx.strokeStyle = 'rgba(220, 224, 232, 0.2)';
          worldCtx.lineWidth = Math.max(1, tilePx * 0.055);
          worldCtx.beginPath();
          worldCtx.arc(cxPx, cyPx, rPx * 0.22, 0, Math.PI * 2);
          worldCtx.stroke();
        }
      }
      worldCtx.restore();
    }

    // 3. Berry Bushes & Trees
    for (let y = startY; y <= endY; y++) {
      const sy = originY + y * tilePx;
      const row = y * width;
      for (let x = startX; x <= endX; x++) {
        const idx = row + x;
        if (fogEnabled && explored[idx] === 0) continue;

        if (bushes[idx] > 0) {
          const sx = originX + x * tilePx;
          const cx = sx + tilePx * 0.5;
          const cy = sy + tilePx * 0.52;
          const br = tilePx * 0.36;

          worldCtx.fillStyle = 'rgba(0, 0, 0, 0.22)';
          worldCtx.beginPath();
          worldCtx.ellipse(cx + br * 0.14, cy + br * 0.28, br * 0.95, br * 0.62, 0, 0, Math.PI * 2);
          worldCtx.fill();

          worldCtx.fillStyle = '#2d5c2b';
          worldCtx.beginPath();
          worldCtx.arc(cx - br * 0.28, cy + br * 0.05, br * 0.68, 0, Math.PI * 2);
          worldCtx.arc(cx + br * 0.28, cy + br * 0.06, br * 0.66, 0, Math.PI * 2);
          worldCtx.arc(cx, cy - br * 0.16, br * 0.72, 0, Math.PI * 2);
          worldCtx.fill();

          const dotR = Math.max(1.6, tilePx * 0.095);
          worldCtx.fillStyle = '#e53e3e';
          const berryPts = [
            [-0.28, -0.1],
            [0.24, -0.18],
            [0.02, 0.14],
            [-0.36, 0.2],
            [0.34, 0.15],
          ];
          for (const [bx, by] of berryPts) {
            worldCtx.beginPath();
            worldCtx.arc(cx + bx * br, cy + by * br, dotR, 0, Math.PI * 2);
            worldCtx.fill();
          }
          continue;
        }

        const treeVariant = trees[idx];
        if (treeVariant === 0) continue;

        const sx = originX + x * tilePx;
        const elev = elevation[idx];
        const shadeDrop = (elev - 1) * 11;
        const jitterX = (((x * 37 + y * 17) & 7) - 3.5) * (tilePx * 0.04);
        const jitterY = (((x * 19 + y * 41) & 7) - 3.5) * (tilePx * 0.04);
        const cx = sx + tilePx * 0.5 + jitterX;
        const cy = sy + tilePx * 0.5 + jitterY;
        const canopyR = tilePx * (treeVariant === 3 ? 0.42 : treeVariant === 2 ? 0.36 : 0.31);

        worldCtx.fillStyle = 'rgba(0, 0, 0, 0.24)';
        worldCtx.beginPath();
        worldCtx.ellipse(cx + canopyR * 0.18, cy + canopyR * 0.32, canopyR * 0.9, canopyR * 0.62, 0, 0, Math.PI * 2);
        worldCtx.fill();

        if (tilePx >= 14) {
          worldCtx.fillStyle = '#4a3320';
          worldCtx.fillRect(cx - tilePx * 0.06, cy + canopyR * 0.1, tilePx * 0.12, canopyR * 0.65);
        }

        const r = Math.max(16, 42 - shadeDrop);
        const g = Math.max(38, 86 - shadeDrop);
        const b = Math.max(16, 36 - Math.round(shadeDrop * 0.6));
        worldCtx.fillStyle = `rgb(${r},${g},${b})`;
        worldCtx.beginPath();
        worldCtx.arc(cx, cy - canopyR * 0.12, canopyR, 0, Math.PI * 2);
        worldCtx.fill();

        if (tilePx >= 13) {
          worldCtx.fillStyle = 'rgba(148, 194, 98, 0.22)';
          worldCtx.beginPath();
          worldCtx.arc(cx - canopyR * 0.24, cy - canopyR * 0.34, canopyR * 0.48, 0, Math.PI * 2);
          worldCtx.fill();
        }
      }
    }

    // 4. All Buildings
    for (const b of sim.buildings) {
      const gx = Math.min(width - 1, Math.max(0, Math.floor(b.x)));
      const gy = Math.min(height - 1, Math.max(0, Math.floor(b.y)));
      if (fogEnabled && explored[gy * width + gx] === 0) continue;

      const bx = originX + b.x * tilePx;
      const by = originY + b.y * tilePx;
      const half = b.radius * tilePx;
      if (bx + half + 40 < 0 || bx - half - 40 > viewW || by + half + 40 < 0 || by - half - 40 > viewH) continue;

      const owner = SIM.getPlayerBySlot(sim, b.ownerSlot);
      drawBuilding(
        b,
        bx,
        by,
        tilePx,
        owner ? owner.color.hex : '#2b6cb0',
        owner ? owner.name : 'Empire',
        sim.selectedBuildingId === b.id
      );
    }

    // 5. Building Placement Ghost Preview (snapped cleanly to tile grid)
    if (placingBuildingType && hoverWorld.valid) {
      const def = SIM.getBuildingDef(placingBuildingType);
      if (def) {
        const snapped = SIM.snapBuildingPos(placingBuildingType, hoverWorld.x, hoverWorld.y);
        const check = SIM.canPlaceBuilding(sim, mySlot, placingBuildingType, snapped.x, snapped.y);
        const gx = originX + snapped.x * tilePx;
        const gy = originY + snapped.y * tilePx;
        const half = def.radius * tilePx;

        worldCtx.save();
        // Show 5-tile defense range ring when placing an Archer Tower
        if (placingBuildingType === 'archer_tower') {
          const previewRange = (def.range || 5.0) * tilePx;
          worldCtx.strokeStyle = 'rgba(242, 213, 134, 0.55)';
          worldCtx.fillStyle = 'rgba(242, 213, 134, 0.08)';
          worldCtx.lineWidth = 1.5;
          worldCtx.setLineDash([6, 4]);
          worldCtx.beginPath();
          worldCtx.arc(gx, gy, previewRange, 0, Math.PI * 2);
          worldCtx.fill();
          worldCtx.stroke();
        }
        worldCtx.fillStyle = check.ok ? 'rgba(72, 187, 120, 0.32)' : 'rgba(229, 62, 62, 0.35)';
        worldCtx.strokeStyle = check.ok ? '#68d391' : '#fc8181';
        worldCtx.lineWidth = 2;
        worldCtx.setLineDash([5, 4]);
        worldCtx.fillRect(gx - half, gy - half, half * 2, half * 2);
        worldCtx.strokeRect(gx - half, gy - half, half * 2, half * 2);
        if (!check.ok && check.reason) {
          worldCtx.setLineDash([]);
          worldCtx.font = '700 11px Inter, sans-serif';
          worldCtx.textAlign = 'center';
          const tw = worldCtx.measureText(check.reason).width + 12;
          worldCtx.fillStyle = 'rgba(20, 12, 12, 0.88)';
          worldCtx.fillRect(gx - tw / 2, gy + half + 6, tw, 18);
          worldCtx.fillStyle = '#feb2b2';
          worldCtx.fillText(check.reason, gx, gy + half + 18.5);
        }
        worldCtx.restore();
      }
    }

    // 6. All Units (Villagers, Melee, Archers, Cavalry)
    const squadSelectedSet = new Set(sim.selectedSquadUnitIds);
    for (const u of sim.units) {
      const gx = Math.min(width - 1, Math.max(0, Math.floor(u.x)));
      const gy = Math.min(height - 1, Math.max(0, Math.floor(u.y)));
      if (fogEnabled && explored[gy * width + gx] === 0) continue;

      const vx = originX + u.x * tilePx;
      const vy = originY + u.y * tilePx;
      if (vx + 50 < 0 || vx - 50 > viewW || vy + 50 < 0 || vy - 50 > viewH) continue;

      const owner = SIM.getPlayerBySlot(sim, u.ownerSlot);
      const isSelected = sim.selectedUnitId === u.id || squadSelectedSet.has(u.id);
      drawUnit(u, vx, vy, tilePx, owner ? owner.color.hex : '#2b6cb0', isSelected);

      // Tiny squad number badge next to unit if assigned to a squad
      if (u.ownerSlot === mySlot) {
        const sqNum = SIM.getUnitSquadNumber(sim, u.id);
        if (sqNum !== null) {
          const keyLabel = sqNum === 10 ? '0' : String(sqNum);
          worldCtx.font = '700 9px Inter, sans-serif';
          worldCtx.textAlign = 'center';
          const bx = vx + Math.max(8, tilePx * 0.48);
          const by = vy - Math.max(8, tilePx * 0.52);
          worldCtx.fillStyle = 'rgba(18, 15, 11, 0.9)';
          worldCtx.strokeStyle = '#f2d586';
          worldCtx.lineWidth = 1;
          worldCtx.fillRect(bx - 6, by - 6, 12, 12);
          worldCtx.strokeRect(bx - 6, by - 6, 12, 12);
          worldCtx.fillStyle = '#f2d586';
          worldCtx.fillText(keyLabel, bx, by + 3);
        }
      }
    }

    // 7. Flying Arrows / Projectiles (hidden under Fog of War if unexplored)
    for (const proj of sim.projectiles) {
      const pgx = Math.min(width - 1, Math.max(0, Math.floor(proj.x)));
      const pgy = Math.min(height - 1, Math.max(0, Math.floor(proj.y)));
      if (fogEnabled && explored[pgy * width + pgx] === 0) continue;

      const px = originX + proj.x * tilePx;
      const py = originY + proj.y * tilePx;
      worldCtx.save();
      worldCtx.translate(px, py);
      worldCtx.rotate(proj.angle);
      if (proj.attackerType === 'priest') {
        // Persian Priest glowing conversion orb
        worldCtx.fillStyle = 'rgba(192, 132, 252, 0.35)';
        worldCtx.beginPath();
        worldCtx.arc(0, 0, 7.5, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.fillStyle = '#f5d0fe';
        worldCtx.strokeStyle = '#f2d586';
        worldCtx.lineWidth = 1.4;
        worldCtx.beginPath();
        worldCtx.arc(0, 0, 4, 0, Math.PI * 2);
        worldCtx.fill();
        worldCtx.stroke();
      } else {
        worldCtx.strokeStyle = '#f5efe2';
        worldCtx.lineWidth = 2;
        worldCtx.beginPath();
        worldCtx.moveTo(-7, 0);
        worldCtx.lineTo(7, 0);
        worldCtx.stroke();
        worldCtx.fillStyle = '#e2e8f0';
        worldCtx.beginPath();
        worldCtx.moveTo(9, 0);
        worldCtx.lineTo(4, -2.5);
        worldCtx.lineTo(4, 2.5);
        worldCtx.closePath();
        worldCtx.fill();
      }
      worldCtx.restore();
    }

    // 8. Floating status texts (hidden under Fog of War if unexplored)
    for (const ft of sim.floatingTexts) {
      const fgx = Math.min(width - 1, Math.max(0, Math.floor(ft.x)));
      const fgy = Math.min(height - 1, Math.max(0, Math.floor(ft.y)));
      if (fogEnabled && explored[fgy * width + fgx] === 0) continue;

      const progress = ft.age / ft.duration;
      const fx = originX + ft.x * tilePx;
      const fy = originY + ft.y * tilePx - progress * 28;
      worldCtx.save();
      worldCtx.globalAlpha = Math.max(0, 1 - progress);
      worldCtx.font = '700 13px Inter, sans-serif';
      worldCtx.textAlign = 'center';
      worldCtx.fillStyle = 'rgba(12, 10, 8, 0.85)';
      worldCtx.fillText(ft.text, fx + 1, fy + 1);
      worldCtx.fillStyle = ft.color;
      worldCtx.fillText(ft.text, fx, fy);
      worldCtx.restore();
    }

    // 9. World border
    worldCtx.strokeStyle = 'rgba(201, 162, 75, 0.55)';
    worldCtx.lineWidth = 2;
    worldCtx.strokeRect(originX, originY, width * tilePx, height * tilePx);

    // 10. Right-click drag box selection marquee
    if (isBoxSelecting) {
      const rect = worldCanvas.getBoundingClientRect();
      const x1 = boxStartScreen.x - rect.left;
      const y1 = boxStartScreen.y - rect.top;
      const x2 = boxCurScreen.x - rect.left;
      const y2 = boxCurScreen.y - rect.top;
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const w = Math.abs(x2 - x1);
      const h = Math.abs(y2 - y1);
      worldCtx.save();
      worldCtx.fillStyle = 'rgba(242, 213, 134, 0.16)';
      worldCtx.strokeStyle = '#f2d586';
      worldCtx.lineWidth = 1.8;
      worldCtx.setLineDash([6, 3]);
      worldCtx.fillRect(left, top, w, h);
      worldCtx.strokeRect(left, top, w, h);
      worldCtx.restore();
    }
  }

  function drawMinimap() {
    if (!world || !sim || !minimapCtx) return;
    const mw = minimapCanvas.width;
    const mh = minimapCanvas.height;
    const scaleX = mw / world.width;
    const scaleY = mh / world.height;

    minimapCtx.imageSmoothingEnabled = true;
    minimapCtx.clearRect(0, 0, mw, mh);
    minimapCtx.drawImage(minimapBuffer, 0, 0, mw, mh);

    if (!fogEnabled && world.spawnOrigin) {
      const r = (world.initialVisionRadius || 26) * scaleX;
      minimapCtx.save();
      minimapCtx.strokeStyle = 'rgba(242, 213, 134, 0.72)';
      minimapCtx.setLineDash([4, 3]);
      minimapCtx.lineWidth = 1.25;
      minimapCtx.beginPath();
      minimapCtx.arc(world.spawnOrigin.tx * scaleX, world.spawnOrigin.ty * scaleY, r, 0, Math.PI * 2);
      minimapCtx.stroke();
      minimapCtx.restore();
    }

    // Draw buildings on minimap
    for (const b of sim.buildings) {
      const gx = Math.min(world.width - 1, Math.max(0, Math.floor(b.x)));
      const gy = Math.min(world.height - 1, Math.max(0, Math.floor(b.y)));
      if (fogEnabled && world.explored[gy * world.width + gx] === 0) continue;
      const owner = SIM.getPlayerBySlot(sim, b.ownerSlot);
      const mx = b.x * scaleX;
      const my = b.y * scaleY;
      const sz = b.type === 'base' ? 6 : 4;
      minimapCtx.fillStyle = owner ? owner.color.hex : '#ffffff';
      minimapCtx.strokeStyle = b.type === 'base' ? '#ffffff' : 'rgba(0,0,0,0.6)';
      minimapCtx.lineWidth = 1;
      minimapCtx.fillRect(mx - sz / 2, my - sz / 2, sz, sz);
      minimapCtx.strokeRect(mx - sz / 2, my - sz / 2, sz, sz);
    }

    // Draw units on minimap
    for (const u of sim.units) {
      const gx = Math.min(world.width - 1, Math.max(0, Math.floor(u.x)));
      const gy = Math.min(world.height - 1, Math.max(0, Math.floor(u.y)));
      if (fogEnabled && world.explored[gy * world.width + gx] === 0) continue;
      const owner = SIM.getPlayerBySlot(sim, u.ownerSlot);
      minimapCtx.fillStyle = owner ? owner.color.hex : '#ffffff';
      minimapCtx.fillRect(u.x * scaleX - 1.5, u.y * scaleY - 1.5, 3, 3);
    }

    // Viewport box
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    const tilePx = getTilePx();
    const tilesVisibleW = viewW / tilePx;
    const tilesVisibleH = viewH / tilePx;

    const left = ((camera.x - tilesVisibleW / 2) / world.width) * mw;
    const top = ((camera.y - tilesVisibleH / 2) / world.height) * mh;
    const boxW = (tilesVisibleW / world.width) * mw;
    const boxH = (tilesVisibleH / world.height) * mh;

    minimapCtx.strokeStyle = '#ffffff';
    minimapCtx.lineWidth = 1.8;
    minimapCtx.strokeRect(left, top, boxW, boxH);
    minimapCtx.strokeStyle = 'rgba(242, 213, 134, 0.85)';
    minimapCtx.lineWidth = 1;
    minimapCtx.strokeRect(left + 1, top + 1, Math.max(0, boxW - 2), Math.max(0, boxH - 2));
  }

  function loadWorld(config, options) {
    const opts = options || {};
    netMode = opts.mode || 'single';
    mySlot = opts.mySlot || 1;
    roomCode = opts.roomCode || null;
    const seed = typeof opts.seed === 'number' ? opts.seed : undefined;

    currentConfig = Object.assign({}, config, { localSlot: mySlot });
    world = generateWorld(currentConfig, seed, mySlot);
    sim = SIM.createSimulation(world, currentConfig);
    window.AOE_ACTIVE_WORLD = world;
    window.AOE_ACTIVE_SIM = sim;
    if (window.AOE_RENDER_WORLD) window.AOE_RENDER_WORLD.resetForWorld(world);

    hideAllPopups();
    cancelPlacement();
    closeBuildMenu();
    elGameOverModal.classList.add('hidden');
    if (btnNewSeed) btnNewSeed.classList.toggle('hidden', netMode !== 'single');
    lastUpkeepDisplaySec = -1;
    lastSquadBarSig = '';
    lastPopBoardHtml = '';
    lastSnapshotSentAt = 0;
    rightDownOnMap = false;
    isBoxSelecting = false;

    function renderHudMapMeta() {
      if (!sim || !currentConfig || !elHudMapMeta) return;
      const me = SIM.getPlayerBySlot(sim, mySlot);
      const mySocId = me && me.society ? me.society.id : null;
      const mySocName = mySocId && I18N ? I18N.societyName(mySocId) : (me && me.society ? me.society.name : t('empire'));
      const mySocPerk = mySocId && I18N ? I18N.societyPerk(mySocId) : '';
      const mapName = I18N ? I18N.mapTypeLabel(currentConfig.mapType) : currentConfig.mapType;
      const sizeName = I18N ? I18N.worldSizeLabel(currentConfig.worldSize) : currentConfig.worldSize;
      const diffName = I18N ? I18N.difficultyLabel(currentConfig.aiDifficulty) : currentConfig.aiDifficulty;
      const roomPrefix = roomCode ? `${escapeHtml(roomCode)} · ` : '';
      const teamPrefix = sim.teamMode && me && me.team ? `T${me.team} · ` : '';
      elHudMapMeta.innerHTML = `
        <span class="summary-chip" title="${escapeHtml(mySocPerk ? `${mySocName}: ${mySocPerk} · ${diffName}` : diffName)}">${roomPrefix}${teamPrefix}<strong>${escapeHtml(mySocName)}</strong> · ${escapeHtml(mapName)} · ${escapeHtml(sizeName)}</span>
      `;
    }
    renderHudMapMeta();
    window._aoeRefreshHudMeta = renderHudMapMeta;

    // Reveal allied teammates' starting bases when Team Mode is enabled
    if (sim.teamMode) {
      for (const b of sim.buildings) {
        if (b.type === 'base' && b.ownerSlot !== mySlot && SIM.arePlayersAllied(sim, mySlot, b.ownerSlot)) {
          revealCircle(world, Math.floor(b.x), Math.floor(b.y), world.initialVisionRadius || 26);
        }
      }
    }

    elHudTileInfo.innerHTML = `<span class="muted">${escapeHtml(t('hud_default_tip'))}</span>`;

    camera.x = world.spawnOrigin.tx + 0.5;
    camera.y = world.spawnOrigin.ty + 0.5;
    camera.zoom = MIN_ZOOM;

    setupNetListeners();
    updateFogButton();
    updateZoomButtons();
    updateHudCounters();
    rebuildMinimapBuffer(true);
    resizeCanvas();
    clampCamera();
    startLoop();
  }

  function open(config, options) {
    if (!elGameScreen) init();
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    try {
      history.pushState({ aoeInGame: true }, '');
    } catch (_) {}
    isActive = true;
    activePointers.clear();
    primaryPointerId = null;
    isPinching = false;
    boxSelectMode = false;
    multiPlaceMode = false;
    elMenuScreen.classList.add('hidden');
    const elLobbyScreen = document.getElementById('lobby-screen');
    if (elLobbyScreen) elLobbyScreen.classList.add('hidden');
    elGameScreen.classList.remove('hidden');
    if (window.AOE_FULLSCREEN) window.AOE_FULLSCREEN.setGameplayShield(true);
    if (window.AOE_AUDIO) window.AOE_AUDIO.setScene('battle');
    closeExitModal();
    elGameOverModal.classList.add('hidden');
    loadWorld(config, options);
    if (window.AOE_FULLSCREEN) window.AOE_FULLSCREEN.syncButtons();
    if (window.AOE_AUDIO) window.AOE_AUDIO.syncButtons();
  }

  function openExitModal() {
    elExitModal.classList.remove('hidden');
  }

  function closeExitModal() {
    elExitModal.classList.add('hidden');
  }

  function exitToMainMenu() {
    closeExitModal();
    elGameOverModal.classList.add('hidden');
    hideAllPopups();
    cancelPlacement();
    closeBuildMenu();
    stopLoop();
    clearNetListeners();
    if (netMode !== 'single' && window.AOE_NET) {
      window.AOE_NET.leaveLobby();
    }
    netMode = 'single';
    mySlot = 1;
    roomCode = null;
    isActive = false;
    pointerDownOnMap = false;
    isDraggingMap = false;
    isDraggingMinimap = false;
    isPinching = false;
    activePointers.clear();
    primaryPointerId = null;
    minimapPointerId = null;
    boxSelectMode = false;
    multiPlaceMode = false;
    elGameScreen.classList.add('hidden');
    const elLobbyScreen = document.getElementById('lobby-screen');
    if (elLobbyScreen) elLobbyScreen.classList.add('hidden');
    elMenuScreen.classList.remove('hidden');
    if (window.AOE_FULLSCREEN) window.AOE_FULLSCREEN.setGameplayShield(false);
    if (window.AOE_AUDIO) window.AOE_AUDIO.setScene('menu');
  }

  function revealArea(tx, ty, radius) {
    if (!world) return;
    revealCircle(world, tx, ty, radius);
    rebuildMinimapBuffer();
  }

  function markAllChunksDirty() {
    if (window.AOE_RENDER_WORLD) window.AOE_RENDER_WORLD.markAllChunksDirty();
    markMinimapDirty();
  }

  // Live re-render of in-game HUD, Build menu, Popups & Squads when language switches mid-match!
  if (I18N) {
    I18N.subscribe(() => {
      if (!isActive || !sim) return;
      updateFogButton();
      if (window._aoeRefreshHudMeta) window._aoeRefreshHudMeta();
      if (elHudTileInfo && !elHudTileInfo.querySelector('.coords')) {
        elHudTileInfo.innerHTML = `<span class="muted">${escapeHtml(t('hud_default_tip'))}</span>`;
      }
      renderBuildList();
      refreshSquadUI();
      if (elVillagerPopup && !elVillagerPopup.classList.contains('hidden') && sim.selectedUnitId) {
        const v = SIM.getUnitById(sim, sim.selectedUnitId);
        if (v && v.type === 'villager') showVillagerPopup(v);
      }
      if (elBasePopup && !elBasePopup.classList.contains('hidden')) refreshBasePopup();
      if (elTroopPopup && !elTroopPopup.classList.contains('hidden')) refreshTroopPopup();
      if (elGameOverModal && !elGameOverModal.classList.contains('hidden') && sim.gameOver) {
        showGameOverModal(sim.gameOver);
      }
    });
  }

  return {
    open,
    revealArea,
    exitToMainMenu,
    markAllChunksDirty,
    isOpen: () => isActive,
    getCamera: () => ({ ...camera }),
    getWorld: () => world,
    getSim: () => sim,
  };
})();
