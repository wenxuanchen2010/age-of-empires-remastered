/**
 * Interactive Live-Engine Tutorial Controller (v2.16.0).
 * Runs inside the real 2.5D simulation on a deterministic training valley,
 * advances strictly on real gameplay/UI state deltas, protects against soft-locks,
 * provides world-space beacons + off-screen directional arrows + non-blocking HUD spotlights,
 * and guarantees an always-unobstructed top-left Exit Tutorial button at all times.
 */
window.AOE_TUTORIAL = (function () {
  const I18N = () => window.AOE_I18N;
  const t = (k, v) => (I18N() ? I18N().t(k, v) : k);

  const STEPS = [
    { id: 'select_inspect' },
    { id: 'gather_res' },
    { id: 'build_hut' },
    { id: 'build_walls' },
    { id: 'train_troops' },
    { id: 'squad_command' },
    { id: 'destroy_outpost' },
  ];

  let active = false;
  let completed = false;
  let stepIndex = 0;
  let lastDomSyncAt = 0;
  let lastSoftLockCheckAt = 0;
  let lastRenderedSig = '';
  let reinforcementsSpawned = false;
  let squadFormedOnce = false;
  let toastTimer = null;
  let currentSpotlightEls = [];
  let isTouchDevice = false;

  // Cached DOM references
  let btnExitTutorial = null;
  let elCard = null;
  let elStepBadge = null;
  let elStepTitle = null;
  let elStepBody = null;
  let elStepTip = null;
  let elProgressFill = null;
  let btnFocus = null;
  let btnSkip = null;
  let elToast = null;
  let elCompleteModal = null;
  let elCompleteTitle = null;
  let elCompleteBody = null;
  let btnCompletePlay = null;
  let btnCompleteMenu = null;
  let initialized = false;

  function detectTouch() {
    try {
      return (
        'ontouchstart' in window ||
        (navigator && navigator.maxTouchPoints > 0) ||
        window.matchMedia('(pointer: coarse)').matches
      );
    } catch (_) {
      return false;
    }
  }

  function initDom() {
    if (initialized) return;
    initialized = true;
    isTouchDevice = detectTouch();

    btnExitTutorial = document.getElementById('btn-exit-tutorial');
    elCard = document.getElementById('tutorial-card');
    elStepBadge = document.getElementById('tut-step-badge');
    elStepTitle = document.getElementById('tut-step-title');
    elStepBody = document.getElementById('tut-step-body');
    elStepTip = document.getElementById('tut-step-tip');
    elProgressFill = document.getElementById('tut-progress-fill');
    btnFocus = document.getElementById('btn-tut-focus');
    btnSkip = document.getElementById('btn-tut-skip');
    elToast = document.getElementById('tutorial-toast');
    elCompleteModal = document.getElementById('tutorial-complete-modal');
    elCompleteTitle = document.getElementById('tut-complete-title');
    elCompleteBody = document.getElementById('tut-complete-body');
    btnCompletePlay = document.getElementById('btn-tut-play-classic');
    btnCompleteMenu = document.getElementById('btn-tut-return-menu');

    if (btnExitTutorial) {
      btnExitTutorial.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        exit();
      });
    }

    if (btnFocus) {
      btnFocus.addEventListener('click', (e) => {
        e.stopPropagation();
        focusCurrentTarget();
      });
    }

    if (btnSkip) {
      btnSkip.addEventListener('click', (e) => {
        e.stopPropagation();
        advanceStep(true);
      });
    }

    if (btnCompleteMenu) {
      btnCompleteMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        exit();
      });
    }

    if (btnCompletePlay) {
      btnCompletePlay.addEventListener('click', (e) => {
        e.stopPropagation();
        const savedMenuStart = window._aoeStartClassicFromTutorial;
        exit();
        if (typeof savedMenuStart === 'function') {
          savedMenuStart();
        }
      });
    }

    if (window.AOE_I18N) {
      window.AOE_I18N.subscribe(() => {
        if (!active) return;
        lastRenderedSig = '';
        renderTutorialUI(getActiveSim(), getActiveWorld(), getUiStateSnapshot());
      });
    }
  }

  function getActiveSim() {
    return window.AOE_MAP_VIEW && window.AOE_MAP_VIEW.getSim ? window.AOE_MAP_VIEW.getSim() : null;
  }

  function getActiveWorld() {
    return window.AOE_MAP_VIEW && window.AOE_MAP_VIEW.getWorld ? window.AOE_MAP_VIEW.getWorld() : null;
  }

  function getUiStateSnapshot() {
    if (window.AOE_MAP_VIEW && typeof window.AOE_MAP_VIEW.getUiState === 'function') {
      return window.AOE_MAP_VIEW.getUiState();
    }
    return { placingBuildingType: null, buildMenuOpen: false };
  }

  function buildTutorialConfig() {
    const DATA = window.AOE_DATA;
    const blue = DATA.PLAYER_COLORS[0];
    const red = DATA.PLAYER_COLORS[1];
    const china = DATA.SOCIETIES.find((s) => s.id === 'china') || DATA.SOCIETIES[0];
    const rome = DATA.SOCIETIES.find((s) => s.id === 'rome') || DATA.SOCIETIES[1] || china;
    return {
      isTutorial: true,
      gameMode: 'classic',
      playerCount: 2,
      worldSize: 'small',
      aiDifficulty: 'easy',
      mapType: 'plains',
      teamMode: false,
      localSlot: 1,
      players: [
        {
          slot: 1,
          name: t('tut_player_name'),
          control: 'human',
          team: null,
          color: blue,
          society: china,
        },
        {
          slot: 2,
          name: t('tut_enemy_name'),
          control: 'ai',
          team: null,
          color: red,
          society: rome,
        },
      ],
    };
  }

  function clearSpotlights() {
    for (let i = 0; i < currentSpotlightEls.length; i++) {
      const el = currentSpotlightEls[i];
      if (el && el.classList) el.classList.remove('tut-spotlight');
    }
    currentSpotlightEls = [];
  }

  function setSpotlights(selectors) {
    clearSpotlights();
    if (!selectors || selectors.length === 0) return;
    for (let i = 0; i < selectors.length; i++) {
      const el = document.querySelector(selectors[i]);
      if (el && !el.classList.contains('hidden')) {
        el.classList.add('tut-spotlight');
        currentSpotlightEls.push(el);
      }
    }
  }

  function showToast(msg) {
    if (!elToast || !msg) return;
    elToast.textContent = msg;
    elToast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (elToast) elToast.classList.add('hidden');
    }, 3200);
  }

  function start() {
    initDom();
    active = true;
    completed = false;
    stepIndex = 0;
    lastDomSyncAt = 0;
    lastSoftLockCheckAt = 0;
    lastRenderedSig = '';
    reinforcementsSpawned = false;
    squadFormedOnce = false;
    clearSpotlights();

    document.body.classList.add('tutorial-active');
    document.body.classList.remove('tutorial-squad-open', 'tutorial-banner-open');
    [btnExitTutorial, elCard, elToast, elCompleteModal].forEach((el) => {
      if (el) el.removeAttribute('inert');
    });
    if (btnExitTutorial) {
      btnExitTutorial.textContent = t('tut_exit_btn');
      btnExitTutorial.classList.remove('hidden');
    }
    if (elCompleteModal) elCompleteModal.classList.add('hidden');
    if (elCard) elCard.classList.remove('hidden');

    const cfg = buildTutorialConfig();
    if (window.AOE_MAP_VIEW) {
      window.AOE_MAP_VIEW.open(cfg, {
        mode: 'single',
        mySlot: 1,
        seed: 20260216,
      });
    }

    renderTutorialUI(getActiveSim(), getActiveWorld(), getUiStateSnapshot());
  }

  function cleanupDomOnly() {
    active = false;
    completed = false;
    clearSpotlights();
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    document.body.classList.remove('tutorial-active', 'tutorial-squad-open', 'tutorial-banner-open');
    if (btnExitTutorial) btnExitTutorial.classList.add('hidden');
    if (elCard) elCard.classList.add('hidden');
    if (elToast) elToast.classList.add('hidden');
    if (elCompleteModal) elCompleteModal.classList.add('hidden');
  }

  function exit() {
    const wasOpen = window.AOE_MAP_VIEW && typeof window.AOE_MAP_VIEW.isOpen === 'function' && window.AOE_MAP_VIEW.isOpen();
    cleanupDomOnly();
    if (wasOpen && window.AOE_MAP_VIEW && typeof window.AOE_MAP_VIEW.exitToMainMenu === 'function') {
      window.AOE_MAP_VIEW.exitToMainMenu();
    }
  }

  function onMapViewExit() {
    if (active || document.body.classList.contains('tutorial-active')) {
      cleanupDomOnly();
    }
  }

  function getOwnedBuildings(sim, typeId) {
    if (!sim) return [];
    return sim.buildings.filter((b) => b.ownerSlot === 1 && b.hp > 0 && (!typeId || b.type === typeId));
  }

  function getOwnedUnits(sim, filterFn) {
    if (!sim) return [];
    return sim.units.filter((u) => u.ownerSlot === 1 && u.hp > 0 && (!filterFn || filterFn(u)));
  }

  function getPlayer1(sim) {
    if (!sim) return null;
    return sim.players.find((p) => p.slot === 1) || null;
  }

  function advanceStep(skipped) {
    if (!active || completed) return;
    if (window.AOE_AUDIO && !skipped) {
      window.AOE_AUDIO.play('build', { gain: 0.75 });
    }
    if (stepIndex < STEPS.length - 1) {
      stepIndex += 1;
      lastRenderedSig = '';
      const sim = getActiveSim();
      const world = getActiveWorld();
      // If user skips straight past Train Troops without troops, grant starter squad so Squad & Combat steps remain playable
      if (skipped && stepIndex >= 5 && sim) {
        ensureCombatSquad(sim, world, false);
      }
      if (!skipped) {
        showToast(t('tut_step_done_toast'));
      }
      renderTutorialUI(sim, world, getUiStateSnapshot());
    } else {
      finishTutorial();
    }
  }

  function finishTutorial() {
    if (!active || completed) return;
    completed = true;
    clearSpotlights();
    if (elCard) elCard.classList.add('hidden');
    // Hide generic gameover modal if it popped up, show dedicated Tutorial Complete modal while keeping top-left Exit visible!
    const elGameOver = document.getElementById('gameover-modal');
    if (elGameOver) elGameOver.classList.add('hidden');
    if (elCompleteModal) {
      elCompleteModal.removeAttribute('inert');
      if (btnExitTutorial) btnExitTutorial.removeAttribute('inert');
      if (elCompleteTitle) elCompleteTitle.textContent = t('tut_complete_title');
      if (elCompleteBody) elCompleteBody.textContent = t('tut_complete_body');
      if (btnCompletePlay) btnCompletePlay.textContent = t('tut_complete_play');
      if (btnCompleteMenu) btnCompleteMenu.textContent = t('tut_complete_menu');
      elCompleteModal.classList.remove('hidden');
    }
    if (window.AOE_AUDIO) {
      window.AOE_AUDIO.play('victory');
    }
  }

  function ensureCombatSquad(sim, world, showNotice) {
    const SIM = window.AOE_GAME_SIM;
    if (!sim || !SIM || typeof SIM.spawnTutorialUnit !== 'function') return;
    const military = getOwnedUnits(sim, (u) => !SIM.isWorkerType(u.type));
    if (military.length >= 3) return;
    const barracks = getOwnedBuildings(sim, 'training_grounds')[0] || getOwnedBuildings(sim, 'base')[0];
    const ax = barracks ? barracks.x + 2.1 : 50.5;
    const ay = barracks ? barracks.y : 60.5;
    const needed = 3 - military.length;
    for (let i = 0; i < needed; i++) {
      SIM.spawnTutorialUnit(sim, 1, 'melee', ax + (i % 2) * 1.15, ay - 0.9 + Math.floor(i / 2) * 1.45);
    }
    sim.floatingTexts.push({
      x: ax,
      y: ay - 1.6,
      text: t('tut_reinforcements_ft', { n: needed }),
      color: '#9ae6b4',
      age: 0,
      duration: 2.2,
    });
    if (showNotice) showToast(t('tut_reinforcements_toast', { n: needed }));
  }

  function runSoftLockGuard(sim, world) {
    const SIM = window.AOE_GAME_SIM;
    if (!sim || !SIM || completed) return;
    const p1 = getPlayer1(sim);
    if (!p1) return;

    // Always ensure at least 1 villager exists so building/gathering can never stall
    const villagers = getOwnedUnits(sim, (u) => u.type === 'villager');
    if (villagers.length === 0 && typeof SIM.spawnTutorialUnit === 'function') {
      const base = getOwnedBuildings(sim, 'base')[0];
      const bx = base ? base.x : 46.5;
      const by = base ? base.y + 3.0 : 63.5;
      SIM.spawnTutorialUnit(sim, 1, 'villager', bx, by);
      showToast(t('tut_villager_restored'));
    }

    const stepId = STEPS[stepIndex] ? STEPS[stepIndex].id : null;
    let toppedUp = false;
    if (stepId === 'build_hut') {
      const hasHutOrFarm = getOwnedBuildings(sim, 'hut').length > 0 || getOwnedBuildings(sim, 'farm').length > 0;
      if (!hasHutOrFarm && p1.resources.wood < 50) {
        p1.resources.wood = 80;
        toppedUp = true;
      }
    } else if (stepId === 'build_walls') {
      const wallCount = getOwnedBuildings(sim, 'wall').length;
      if (wallCount < 2 && (p1.resources.wood < 15 || p1.resources.iron < 15)) {
        p1.resources.wood = Math.max(p1.resources.wood, 40);
        p1.resources.iron = Math.max(p1.resources.iron, 40);
        toppedUp = true;
      }
    } else if (stepId === 'train_troops') {
      const hasBarracks = getOwnedBuildings(sim, 'training_grounds').length > 0;
      const needW = hasBarracks ? 0 : 100;
      const needI = 60;
      if (p1.resources.wood < needW || p1.resources.iron < needI) {
        p1.resources.wood = Math.max(p1.resources.wood, 120);
        p1.resources.iron = Math.max(p1.resources.iron, 90);
        toppedUp = true;
      }
    } else if (stepId === 'squad_command' || stepId === 'destroy_outpost') {
      const military = getOwnedUnits(sim, (u) => !SIM.isWorkerType(u.type));
      if (military.length === 0) {
        ensureCombatSquad(sim, world, true);
      }
    }

    if (toppedUp) {
      showToast(t('tut_supply_drop'));
      if (window.AOE_MAP_VIEW && typeof window.AOE_MAP_VIEW.refreshHud === 'function') {
        window.AOE_MAP_VIEW.refreshHud();
      }
    }
  }

  function evaluateStepProgress(sim, world, uiState) {
    const SIM = window.AOE_GAME_SIM;
    if (!sim || !SIM || !active || completed) return;

    const stepId = STEPS[stepIndex] ? STEPS[stepIndex].id : null;
    if (!stepId) return;

    // Early victory check: if player already destroyed the Enemy Outpost from any late step, finish cleanly!
    const enemyBases = sim.buildings.filter((b) => b.ownerSlot === 2 && b.type === 'base' && b.hp > 0);
    if ((sim.gameOver && sim.gameOver.result === 'victory') || enemyBases.length === 0) {
      finishTutorial();
      return;
    }

    if (stepId === 'select_inspect') {
      const selU = sim.selectedUnitId ? SIM.getUnitById(sim, sim.selectedUnitId) : null;
      const selB = sim.selectedBuildingId ? SIM.getBuildingById(sim, sim.selectedBuildingId) : null;
      if ((selU && selU.ownerSlot === 1) || (selB && selB.ownerSlot === 1)) {
        advanceStep(false);
      }
    } else if (stepId === 'gather_res') {
      const gathering = getOwnedUnits(
        sim,
        (u) =>
          u.type === 'villager' &&
          (u.assignedTask === 'chop' ||
            u.assignedTask === 'berries' ||
            u.state === 'moving_to_resource' ||
            u.state === 'gathering' ||
            u.state === 'returning')
      );
      const p1 = getPlayer1(sim);
      const gatheredSome = p1 && p1.stats && ((p1.stats.woodGathered || 0) > 0 || (p1.stats.foodGathered || 0) > 0);
      if (gathering.length > 0 || gatheredSome) {
        advanceStep(false);
      }
    } else if (stepId === 'build_hut') {
      const econ = getOwnedBuildings(sim, 'hut').length + getOwnedBuildings(sim, 'farm').length;
      if (econ >= 1) {
        advanceStep(false);
      }
    } else if (stepId === 'build_walls') {
      const walls = getOwnedBuildings(sim, 'wall').length;
      const placingWall = uiState && uiState.placingBuildingType === 'wall';
      if (walls >= 2 && !placingWall) {
        advanceStep(false);
      }
    } else if (stepId === 'train_troops') {
      const military = getOwnedUnits(sim, (u) => !SIM.isWorkerType(u.type));
      if (military.length >= 1) {
        if (!reinforcementsSpawned) {
          reinforcementsSpawned = true;
          ensureCombatSquad(sim, world, true);
        }
        advanceStep(false);
      }
    } else if (stepId === 'squad_command') {
      const military = getOwnedUnits(sim, (u) => !SIM.isWorkerType(u.type));
      if (
        (sim.selectedSquadUnitIds && sim.selectedSquadUnitIds.length >= 2) ||
        Object.keys(sim.squads || {}).length > 0
      ) {
        squadFormedOnce = true;
      }
      const orderedEast = military.some(
        (u) =>
          u.state === 'attacking' ||
          (u.state === 'moving' && u.moveDest && u.moveDest.x > 55) ||
          u.x > 59
      );
      if (orderedEast) {
        advanceStep(false);
      }
    } else if (stepId === 'destroy_outpost') {
      if (enemyBases.length === 0 || (sim.gameOver && sim.gameOver.result === 'victory')) {
        finishTutorial();
      }
    }
  }

  function getStepPresentation(sim, world, uiState) {
    const stepId = STEPS[stepIndex] ? STEPS[stepIndex].id : 'select_inspect';
    const touch = isTouchDevice;
    const wallsCount = getOwnedBuildings(sim, 'wall').length;
    const barracksList = getOwnedBuildings(sim, 'training_grounds');
    const hasBarracks = barracksList.length > 0;
    const barracksReady = barracksList.some((b) => !b.underConstruction);
    const placingWall = Boolean(uiState && uiState.placingBuildingType === 'wall');
    const buildMenuOpen = Boolean(uiState && uiState.buildMenuOpen);
    const hasSquadSel = Boolean(sim && sim.selectedSquadUnitIds && sim.selectedSquadUnitIds.length >= 2);
    const selB = sim && sim.selectedBuildingId ? window.AOE_GAME_SIM.getBuildingById(sim, sim.selectedBuildingId) : null;
    const barracksSelected = Boolean(selB && selB.type === 'training_grounds' && selB.ownerSlot === 1);

    let title = '';
    let body = '';
    let tip = '';
    let spotlights = [];

    switch (stepId) {
      case 'select_inspect':
        title = t('tut_s1_title');
        body = touch ? t('tut_s1_body_touch') : t('tut_s1_body');
        tip = t('tut_s1_tip');
        break;
      case 'gather_res':
        title = t('tut_s2_title');
        body = t('tut_s2_body');
        tip = t('tut_s2_tip');
        spotlights = ['#vpop-chop', '#vpop-berries'];
        break;
      case 'build_hut':
        title = t('tut_s3_title');
        body = touch ? t('tut_s3_body_touch') : t('tut_s3_body');
        tip = t('tut_s3_tip');
        spotlights = buildMenuOpen
          ? ['#build-list .build-item[data-building-id="hut"]', '#build-list .build-item[data-building-id="farm"]']
          : ['#btn-open-build'];
        break;
      case 'build_walls':
        title = t('tut_s4_title');
        if (wallsCount >= 2 && placingWall) {
          body = t('tut_s4_body_cancel');
          tip = t('tut_s4_tip_cancel');
          spotlights = ['#btn-cancel-place'];
        } else {
          body = t('tut_s4_body', { cur: Math.min(2, wallsCount), need: 2 });
          tip = t('tut_s4_tip');
          spotlights = placingWall
            ? []
            : buildMenuOpen
            ? ['#build-list .build-item[data-building-id="wall"]']
            : ['#btn-open-build'];
        }
        break;
      case 'train_troops':
        title = t('tut_s5_title');
        if (!hasBarracks) {
          body = t('tut_s5_body_build');
          tip = t('tut_s5_tip_gold');
          spotlights = buildMenuOpen
            ? ['#build-list .build-item[data-building-id="training_grounds"]']
            : ['#btn-open-build'];
        } else if (!barracksReady) {
          body = t('tut_s5_body_wait');
          tip = t('tut_s5_tip_gold');
        } else {
          body = t('tut_s5_body_train');
          tip = t('tut_s5_tip_gold');
          spotlights = barracksSelected ? ['#bpop-train-1'] : [];
        }
        break;
      case 'squad_command':
        title = t('tut_s6_title');
        if (hasSquadSel || squadFormedOnce) {
          body = t('tut_s6_body_cmd');
          tip = t('tut_s6_tip');
          spotlights = ['#sq-go', '#sq-attack', '#tpop-go', '#tpop-attack'];
        } else {
          body = touch ? t('tut_s6_body_touch') : t('tut_s6_body');
          tip = t('tut_s6_tip');
          spotlights = ['#btn-box-select'];
        }
        break;
      case 'destroy_outpost':
      default:
        title = t('tut_s7_title');
        body = t('tut_s7_body');
        tip = t('tut_s7_tip');
        break;
    }

    return { stepId, title, body, tip, spotlights };
  }

  function renderTutorialUI(sim, world, uiState) {
    if (!active || completed || !elCard) return;
    if (btnExitTutorial) {
      btnExitTutorial.textContent = t('tut_exit_btn');
      btnExitTutorial.classList.remove('hidden');
    }
    const pres = getStepPresentation(sim, world, uiState);
    const sig = `${stepIndex}|${pres.title}|${pres.body}|${pres.tip}|${pres.spotlights.join(',')}`;
    if (sig === lastRenderedSig) return;
    lastRenderedSig = sig;

    if (elStepBadge) {
      elStepBadge.textContent = t('tut_step_counter', { cur: stepIndex + 1, total: STEPS.length });
    }
    if (elStepTitle) elStepTitle.textContent = pres.title;
    if (elStepBody) elStepBody.textContent = pres.body;
    if (elStepTip) elStepTip.textContent = pres.tip;
    if (elProgressFill) {
      elProgressFill.style.width = `${Math.round(((stepIndex + 1) / STEPS.length) * 100)}%`;
    }
    if (btnFocus) btnFocus.textContent = t('tut_focus_btn');
    if (btnSkip) btnSkip.textContent = t('tut_skip_btn');

    setSpotlights(pres.spotlights);
  }

  function getWorldBeacon(sim, world, uiState) {
    if (!active || completed || !sim || !world || !world.tutorialMarkers) return null;
    const m = world.tutorialMarkers;
    const SIM = window.AOE_GAME_SIM;
    const stepId = STEPS[stepIndex] ? STEPS[stepIndex].id : null;

    if (stepId === 'select_inspect' || stepId === 'gather_res') {
      const idleV = getOwnedUnits(sim, (u) => u.type === 'villager' && u.state === 'idle')[0] ||
        getOwnedUnits(sim, (u) => u.type === 'villager')[0];
      if (idleV) {
        return {
          x: idleV.x,
          y: idleV.y,
          radius: 1.5,
          label: stepId === 'select_inspect' ? t('tut_beacon_click_villager') : t('tut_beacon_gather'),
          color: '#facc15',
        };
      }
      return { x: m.playerBase.x, y: m.playerBase.y, radius: 2.6, label: t('tut_beacon_base'), color: '#facc15' };
    }

    if (stepId === 'build_hut') {
      return { x: m.hutSpot.x, y: m.hutSpot.y, radius: 2.0, label: t('tut_beacon_hut'), color: '#4ade80' };
    }

    if (stepId === 'build_walls') {
      const walls = getOwnedBuildings(sim, 'wall').length;
      if (walls >= 2) return null;
      return { x: m.wallSpot.x, y: m.wallSpot.y + walls * 1.0, radius: 1.4, label: t('tut_beacon_wall'), color: '#60a5fa' };
    }

    if (stepId === 'train_troops') {
      const barracks = getOwnedBuildings(sim, 'training_grounds')[0];
      if (barracks) {
        return { x: barracks.x, y: barracks.y, radius: 2.1, label: t('tut_beacon_train'), color: '#60a5fa' };
      }
      return { x: m.barracksSpot.x, y: m.barracksSpot.y, radius: 2.0, label: t('tut_beacon_barracks'), color: '#facc15' };
    }

    if (stepId === 'squad_command') {
      const hasSquadSel = sim.selectedSquadUnitIds && sim.selectedSquadUnitIds.length >= 2;
      if (!hasSquadSel && !squadFormedOnce) {
        const troop = getOwnedUnits(sim, (u) => !SIM.isWorkerType(u.type))[0];
        if (troop) {
          return { x: troop.x, y: troop.y, radius: 2.2, label: t('tut_beacon_squad'), color: '#facc15' };
        }
      }
      return { x: m.enemyBase.x, y: m.enemyBase.y, radius: 3.0, label: t('tut_beacon_enemy'), color: '#f87171' };
    }

    if (stepId === 'destroy_outpost') {
      const enemyBase = sim.buildings.find((b) => b.ownerSlot === 2 && b.type === 'base' && b.hp > 0);
      const tx = enemyBase ? enemyBase.x : m.enemyBase.x;
      const ty = enemyBase ? enemyBase.y : m.enemyBase.y;
      return { x: tx, y: ty, radius: 3.0, label: t('tut_beacon_enemy'), color: '#f87171' };
    }

    return null;
  }

  function focusCurrentTarget() {
    const sim = getActiveSim();
    const world = getActiveWorld();
    const beacon = getWorldBeacon(sim, world, getUiStateSnapshot());
    if (beacon && window.AOE_MAP_VIEW && typeof window.AOE_MAP_VIEW.centerOn === 'function') {
      window.AOE_MAP_VIEW.centerOn(beacon.x, beacon.y);
    }
  }

  function syncLayoutCollisionClasses() {
    const sqPanel = document.getElementById('squad-panel');
    const plBanner = document.getElementById('placement-banner');
    const sqVisible = Boolean(sqPanel && !sqPanel.classList.contains('hidden'));
    const bannerVisible = Boolean(plBanner && !plBanner.classList.contains('hidden'));
    document.body.classList.toggle('tutorial-squad-open', sqVisible);
    document.body.classList.toggle('tutorial-banner-open', bannerVisible);
  }

  function tick(sim, world, uiState) {
    if (!active || !sim || !world) return;
    syncLayoutCollisionClasses();
    evaluateStepProgress(sim, world, uiState);
    if (!active || completed) return;

    const now = performance.now();
    if (now - lastSoftLockCheckAt >= 500) {
      lastSoftLockCheckAt = now;
      runSoftLockGuard(sim, world);
    }
    if (now - lastDomSyncAt >= 120) {
      lastDomSyncAt = now;
      renderTutorialUI(sim, world, uiState);
    }
  }

  function onGameOverIntercept(gameOver) {
    if (!active) return false;
    if (gameOver && gameOver.result === 'victory') {
      finishTutorial();
      return true;
    }
    return false;
  }

  return {
    start,
    exit,
    onMapViewExit,
    tick,
    getWorldBeacon,
    focusCurrentTarget,
    advanceStep,
    onGameOverIntercept,
    isActive: () => active,
    getState: () => ({
      active,
      completed,
      stepIndex,
      totalSteps: STEPS.length,
      stepId: STEPS[stepIndex] ? STEPS[stepIndex].id : null,
    }),
  };
})();
