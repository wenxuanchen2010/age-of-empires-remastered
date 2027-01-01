/**
 * Real-time gameplay simulation:
 * - Buildings (Hut, Farm, Mine, Base, Training Grounds, Archery Academy, Horse Field) with HP & destruction
 * - Units (Villager, Melee, Archer, Cavalry) with distinct stats, pop costs (Cavalry = 2), and combat
 * - Villager tasks: Chop Trees, Collect Berries, Work Farm (5 food/min), Work Mine (1 iron/sec), Train into Troops
 * - Base villager spawning (5s each, capped by Hut population cap, hard max 150)
 * - Periodic tree regeneration every 10s (capped so map never clogs)
 * - 60s Food Upkeep (if food < pop before subtracting, lose half population while pop cap stays unchanged)
 * - Victory & Defeat conditions
 */
window.AOE_GAME_SIM = (function () {
  const { TERRAIN, revealCircle, regenerateTrees, stampGoldMountain, spawnNewGoldMountain } = window.AOE_WORLD_GEN;
  const { BUILDINGS, UNIT_TYPES, TROOP_LEVEL_CONFIG } = window.AOE_DATA;
  const tr = (k, v) => (window.AOE_I18N ? window.AOE_I18N.t(k, v) : k);
  const bName = (id, fb) => (window.AOE_I18N ? window.AOE_I18N.buildingName(id) : fb || id);
  const uName = (id, isMA, fb) => (window.AOE_I18N ? window.AOE_I18N.unitName(id, isMA) : fb || id);

  const GATHER_DURATION = 3.0;
  const YIELD_PER_HARVEST = 5;
  const GOLD_MINE_DURATION = 3.0;
  const GOLD_PER_TRIP = 5;
  const CHINA_GOLD_PER_TRIP = 6;
  const BASE_VILLAGER_SPAWN_TIME = 5.0;
  const BUILDING_CONSTRUCTION_TIME = 10.0;
  const WALL_CONSTRUCTION_TIME = 1.0;
  const BUILDING_RELOCATE_TIME = 5.0;
  const BUILDING_REPAIR_HP_PER_SEC = 10.0;
  const FARM_CYCLE_SECONDS = 20.0;
  const FARM_FOOD_YIELD = 5;
  const MINE_CYCLE_SECONDS = 1.0;
  const MINE_IRON_YIELD = 1;
  const TREE_REGEN_INTERVAL = 4.0;
  const UPKEEP_INTERVAL = 60.0;
  const TROOP_IRON_UPKEEP = 10; // default iron per standard troop every minute
  const BASE_POP_CAP = 5;
  const MAX_POP_CAP = 150;
  const INDIA_MAX_POP_CAP = 170;
  const INDIA_HUT_POP_BONUS = 7;
  const REVOLUTION_BOSS_POP_CAP = 300;
  const REVOLUTION_BOSS_POP_PER_REBEL = 100;
  const REVOLUTION_BOSS_BUILD_TIME = 1.0;
  const REVOLUTION_BOSS_TROOP_HP_BONUS = 20;
  const REVOLUTION_BOSS_START_HUTS = 5;
  const REVOLUTION_BOSS_START_VILLAGERS = 20;
  const SIEGE_ATTACKER_TIME_MULT = 0.7; // 30% time reduction for Siege Attackers (troop training & villager spawning)
  const SIEGE_CASTLE_WALL_HP = 1000;
  const SIEGE_CASTLE_WALL_REBUILD_TIME = 0.5; // 2x faster replacement on starting castle wall tiles
  const SIEGE_CASTLE_WALL_REPAIR_HP_PER_SEC = 60.0; // 6x faster repair on starting castle wall tiles
  const SIEGE_CASTLE_TROOP_HP_MULT = 1.5; // +50% HP for defending troops inside starting castle area
  const SIEGE_REGEN_COMBAT_DELAY = 4.0; // seconds out of combat before castle regen kicks in
  const SIEGE_UNIT_REGEN_PER_SEC = 2.5;
  const SIEGE_BUILDING_REGEN_PER_SEC = 6.0;
  const EGYPT_UNDEAD_DURATION = 2.0;
  const PRIEST_CONVERSION_WINDOW = 30.0;
  const SPARTAN_PHALANX_THRESHOLD = 8;
  const SPARTAN_PHALANX_HP_BONUS = 50;
  const RESOURCE_SEARCH_RADIUS = 44;
  const UNIT_VISION_RADIUS = 11;
  const AUTO_AGGRO_RANGE = 5.0;
  const MAX_SQUAD_SIZE = 10;
  const ARCHER_TOWER_FIRST_BASE_RANGE = 10;
  const ARCHER_TOWER_CHAIN_RANGE = 15;

  const TRAIN_TASK_MAP = {
    train_miner: {
      buildingType: 'gold_mine',
      unitType: 'miner',
      ironCost: UNIT_TYPES.miner.ironCost,
      goldCost: UNIT_TYPES.miner.goldCost || 0,
      trainTime: UNIT_TYPES.miner.trainTime,
      popCost: UNIT_TYPES.miner.popCost,
    },
    train_melee: {
      buildingType: 'training_grounds',
      unitType: 'melee',
      ironCost: UNIT_TYPES.melee.ironCost,
      goldCost: UNIT_TYPES.melee.goldCost || 0,
      trainTime: UNIT_TYPES.melee.trainTime,
      popCost: UNIT_TYPES.melee.popCost,
      forbiddenSocieties: ['mongolia'],
    },
    train_archer: {
      buildingType: 'archery_academy',
      unitType: 'archer',
      ironCost: UNIT_TYPES.archer.ironCost,
      goldCost: UNIT_TYPES.archer.goldCost || 0,
      trainTime: UNIT_TYPES.archer.trainTime,
      popCost: UNIT_TYPES.archer.popCost,
    },
    train_cavalry: {
      buildingType: 'horse_field',
      unitType: 'cavalry',
      ironCost: UNIT_TYPES.cavalry.ironCost,
      goldCost: UNIT_TYPES.cavalry.goldCost || 0,
      trainTime: UNIT_TYPES.cavalry.trainTime,
      popCost: UNIT_TYPES.cavalry.popCost,
    },
    train_knight: {
      buildingType: 'horse_field',
      unitType: 'knight',
      ironCost: UNIT_TYPES.knight.ironCost,
      goldCost: UNIT_TYPES.knight.goldCost || 0,
      trainTime: UNIT_TYPES.knight.trainTime,
      popCost: UNIT_TYPES.knight.popCost,
      societyId: 'france',
    },
    train_chariot: {
      buildingType: 'cart_grounds',
      unitType: 'chariot',
      ironCost: UNIT_TYPES.chariot.ironCost,
      goldCost: UNIT_TYPES.chariot.goldCost || 0,
      trainTime: UNIT_TYPES.chariot.trainTime,
      popCost: UNIT_TYPES.chariot.popCost,
      societyId: 'rome',
    },
    train_spartan: {
      buildingType: 'agoge',
      unitType: 'spartan',
      ironCost: UNIT_TYPES.spartan.ironCost,
      goldCost: UNIT_TYPES.spartan.goldCost || 0,
      trainTime: UNIT_TYPES.spartan.trainTime,
      popCost: UNIT_TYPES.spartan.popCost,
      societyId: 'greece',
    },
    train_elephant: {
      buildingType: 'elephant_training',
      unitType: 'elephant_rider',
      ironCost: UNIT_TYPES.elephant_rider.ironCost,
      goldCost: UNIT_TYPES.elephant_rider.goldCost || 0,
      trainTime: UNIT_TYPES.elephant_rider.trainTime,
      popCost: UNIT_TYPES.elephant_rider.popCost,
      societyId: 'mali',
    },
    train_priest: {
      buildingType: 'mosque',
      unitType: 'priest',
      ironCost: UNIT_TYPES.priest.ironCost,
      goldCost: UNIT_TYPES.priest.goldCost || 0,
      trainTime: UNIT_TYPES.priest.trainTime,
      popCost: UNIT_TYPES.priest.popCost,
      societyId: 'persia',
    },
  };

  function getBuildingDef(typeId) {
    return BUILDINGS.find((b) => b.id === typeId) || null;
  }

  const MILITARY_UNIT_IDS = ['melee', 'archer', 'cavalry', 'knight', 'chariot', 'spartan', 'elephant_rider', 'priest'];

  function createDefaultUnitLevels() {
    return {
      melee: 1,
      archer: 1,
      cavalry: 1,
      knight: 1,
      chariot: 1,
      spartan: 1,
      elephant_rider: 1,
      priest: 1,
    };
  }

  function getUnitLevel(sim, slot, unitType) {
    if (!unitType || isWorkerType(unitType)) return 1;
    const p = sim ? getPlayerBySlot(sim, slot) : null;
    const lv = p && p.unitLevels ? p.unitLevels[unitType] : 1;
    return Math.max(1, Math.min(TROOP_LEVEL_CONFIG ? TROOP_LEVEL_CONFIG.maxLevel : 3, lv || 1));
  }

  function getUnitLevelBonus(unitType, level) {
    const steps = Math.max(0, (level || 1) - 1);
    const cfg = TROOP_LEVEL_CONFIG && TROOP_LEVEL_CONFIG.perUnit ? TROOP_LEVEL_CONFIG.perUnit[unitType] : null;
    if (!cfg || steps === 0) {
      return { hp: 0, attack: 0, speed: 0, range: 0, lv3Perk: null };
    }
    return {
      hp: cfg.hp * steps,
      attack: Number((cfg.attack * steps).toFixed(2)),
      speed: Number((cfg.speed * steps).toFixed(2)),
      range: Number((cfg.range * steps).toFixed(2)),
      lv3Perk: (level || 1) >= 3 ? cfg.lv3Perk : null,
    };
  }

  function getUnitEffectiveBaseMaxHp(sim, slot, unitType, phalanxActive) {
    const def = UNIT_TYPES[unitType];
    if (!def) return 100;
    const lvl = getUnitLevel(sim, slot, unitType);
    const bonus = getUnitLevelBonus(unitType, lvl);
    return (
      def.maxHp +
      getRevolutionTroopHpBonus(sim, slot, unitType) +
      bonus.hp +
      (phalanxActive ? SPARTAN_PHALANX_HP_BONUS : 0)
    );
  }

  function getUnitAttack(sim, u) {
    if (!u) return 0;
    const def = UNIT_TYPES[u.type];
    if (!def) return 0;
    const lvl = u.level || (sim ? getUnitLevel(sim, u.ownerSlot, u.type) : 1);
    const bonus = getUnitLevelBonus(u.type, lvl);
    return Number((def.attack + bonus.attack).toFixed(2));
  }

  function getUpgradeableUnitTypesForPlayer(sim, slot) {
    const soc = getPlayerSocietyId(sim, slot);
    const out = [];
    if (soc !== 'mongolia') out.push('melee');
    out.push('archer');
    out.push('cavalry');
    if (soc === 'france') out.push('knight');
    else if (soc === 'rome') out.push('chariot');
    else if (soc === 'greece') out.push('spartan');
    else if (soc === 'mali') out.push('elephant_rider');
    else if (soc === 'persia') out.push('priest');
    return out;
  }

  function isUnitTypeResearching(sim, slot, unitType) {
    if (!sim || !unitType) return false;
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.ownerSlot === slot && b.hp > 0 && b.type === 'military_school' && b.researchTask === unitType) {
        return true;
      }
    }
    return false;
  }

  function startUnitLevelResearch(sim, slot, buildingId, unitType) {
    if (!sim || !slot || !buildingId || !unitType) return { ok: false, reason: 'Invalid request' };
    const b = getBuildingById(sim, buildingId);
    const player = getPlayerBySlot(sim, slot);
    if (!b || !player || b.ownerSlot !== slot || b.type !== 'military_school') {
      return { ok: false, reason: 'Invalid Military School' };
    }
    if (b.underConstruction || b.relocating || b.hp <= 0) {
      return { ok: false, reason: 'Military School is not ready' };
    }
    if (b.researchTask) {
      return { ok: false, reason: 'Already researching' };
    }
    const allowed = getUpgradeableUnitTypesForPlayer(sim, slot);
    if (!allowed.includes(unitType)) {
      return { ok: false, reason: tr('err_not_avail_soc') };
    }
    if (!player.unitLevels) player.unitLevels = createDefaultUnitLevels();
    const curLvl = getUnitLevel(sim, slot, unitType);
    const maxLvl = TROOP_LEVEL_CONFIG ? TROOP_LEVEL_CONFIG.maxLevel : 3;
    if (curLvl >= maxLvl) {
      return { ok: false, reason: 'Max level reached' };
    }
    if (isUnitTypeResearching(sim, slot, unitType)) {
      return { ok: false, reason: 'Already researching at another school' };
    }
    const nextLvl = curLvl + 1;
    const tierCfg = TROOP_LEVEL_CONFIG && TROOP_LEVEL_CONFIG.tiers ? TROOP_LEVEL_CONFIG.tiers[nextLvl] : null;
    if (!tierCfg) return { ok: false, reason: 'Invalid tier' };
    const goldCost = tierCfg.goldCost || 120;
    if ((player.resources.gold || 0) < goldCost) {
      return { ok: false, reason: tr('err_need_gold', { n: goldCost }) };
    }

    player.resources.gold -= goldCost;
    b.researchTask = unitType;
    b.researchTargetLevel = nextLvl;
    b.researchTimer = 0;
    b.researchDuration = tierCfg.duration || 35;
    b.researchGoldPaid = goldCost;

    const isMA = unitType === 'archer' && getPlayerSocietyId(sim, slot) === 'mongolia';
    sim.floatingTexts.push({
      x: b.x,
      y: b.y - b.radius - 0.6,
      text: `${uName(unitType, isMA, UNIT_TYPES[unitType]?.name || unitType)} Lv.${nextLvl}...`,
      color: '#f6e05e',
      age: 0,
      duration: 1.8,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('research_start', { gain: 0.85 });
    }
    return { ok: true, targetLevel: nextLvl, goldCost, duration: b.researchDuration };
  }

  function completeUnitLevelResearch(sim, b) {
    if (!sim || !b || !b.researchTask) return;
    const slot = b.ownerSlot;
    const unitType = b.researchTask;
    const nextLvl = b.researchTargetLevel || (getUnitLevel(sim, slot, unitType) + 1);
    const player = getPlayerBySlot(sim, slot);

    b.researchTask = null;
    b.researchTargetLevel = 0;
    b.researchTimer = 0;
    b.researchDuration = 0;
    b.researchGoldPaid = 0;

    if (!player) return;
    if (!player.unitLevels) player.unitLevels = createDefaultUnitLevels();
    const prevLvl = getUnitLevel(sim, slot, unitType);
    if (nextLvl <= prevLvl) return;

    player.unitLevels[unitType] = nextLvl;
    const prevBonus = getUnitLevelBonus(unitType, prevLvl);
    const nextBonus = getUnitLevelBonus(unitType, nextLvl);
    const hpGainBase = Math.max(0, nextBonus.hp - prevBonus.hp);

    // Upgrade ALL existing living troops of this class immediately!
    for (let i = 0; i < sim.units.length; i++) {
      const u = sim.units[i];
      if (u.ownerSlot !== slot || u.type !== unitType || u.hp <= 0) continue;
      u.level = nextLvl;
      const mult = u.siegeCastleBuff ? SIEGE_CASTLE_TROOP_HP_MULT : 1;
      const desiredMax = Math.round(getUnitEffectiveBaseMaxHp(sim, slot, unitType, u.phalanxActive) * mult);
      const hpDelta = Math.max(0, Math.round(hpGainBase * mult));
      u.maxHp = desiredMax;
      if (!u.undead) {
        u.hp = Math.min(desiredMax, u.hp + hpDelta);
      }
    }

    if (!Array.isArray(sim.techTimeline)) sim.techTimeline = [];
    sim.techTimeline.push({
      time: Math.round(sim.elapsed || 0),
      slot,
      name: player.name,
      colorHex: player.color ? player.color.hex : '#f2d586',
      unitType,
      level: nextLvl,
    });

    const isMA = unitType === 'archer' && getPlayerSocietyId(sim, slot) === 'mongolia';
    const unitLbl = uName(unitType, isMA, UNIT_TYPES[unitType]?.name || unitType);
    sim.floatingTexts.push({
      x: b.x,
      y: b.y - b.radius - 0.7,
      text: tr('ft_research_done', { unit: unitLbl, lvl: nextLvl }),
      color: '#fde047',
      age: 0,
      duration: 2.5,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('research_done', { gain: 0.92 });
    }
  }

  function createInitialPlayerStats() {
    return {
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      buildingsDestroyed: 0,
      conversions: 0,
      woodGathered: 0,
      ironGathered: 0,
      goldGathered: 0,
      foodGathered: 0,
      tributeSent: 0,
      tributeReceived: 0,
      peakPop: 2,
      unitsTrained: 0,
      buildingsBuilt: 0,
    };
  }

  function recordStat(sim, slot, key, delta) {
    if (!sim || !slot || !delta) return;
    const p = getPlayerBySlot(sim, slot);
    if (!p) return;
    if (!p.stats) p.stats = createInitialPlayerStats();
    p.stats[key] = (p.stats[key] || 0) + delta;
  }

  function updatePeakPop(sim, slot) {
    if (!sim || !slot) return;
    const p = getPlayerBySlot(sim, slot);
    if (!p) return;
    if (!p.stats) p.stats = createInitialPlayerStats();
    const cur = getPlayerPopulation(sim, slot);
    if (cur > (p.stats.peakPop || 0)) p.stats.peakPop = cur;
  }

  function createSimulation(world, config) {
    let nextUnitId = 1;
    let nextBuildingId = 1;
    let nextProjId = 1;

    const isTutorial = Boolean(config.isTutorial);
    const gameMode =
      config.gameMode === 'deathmatch'
        ? 'deathmatch'
        : config.gameMode === 'revolution'
        ? 'revolution'
        : config.gameMode === 'siege'
        ? 'siege'
        : 'classic';
    const isDeathmatch = gameMode === 'deathmatch';
    const isRevolution = gameMode === 'revolution';
    const isSiege = gameMode === 'siege';
    const teamMode = isRevolution || isSiege ? true : Boolean(config.teamMode);
    let revolutionBossSlot = null;
    if (isRevolution && config.players.length > 0) {
      const reqBoss = Number(config.revolutionBossSlot);
      const validBoss = config.players.some((p) => p.slot === reqBoss);
      revolutionBossSlot = validBoss ? reqBoss : config.players[0].slot;
    }
    const revolutionEnemyCount = isRevolution ? Math.max(1, config.players.length - 1) : 1;
    const players = config.players.map((p, pIdx) => {
      const st = createInitialPlayerStats();
      const isKingPlayer = isRevolution && p.slot === revolutionBossSlot;
      st.peakPop = isTutorial
        ? p.slot === 1
          ? 3
          : 2
        : isDeathmatch
        ? 10
        : isKingPlayer
        ? REVOLUTION_BOSS_START_VILLAGERS
        : 2;
      const siegeTeam = p.team === 2 ? 2 : p.team === 1 ? 1 : pIdx < Math.max(1, Math.floor(config.players.length / 2)) ? 1 : 2;
      return {
        slot: p.slot,
        name: p.name,
        control: p.control,
        team: isRevolution
          ? p.slot === revolutionBossSlot
            ? 1
            : 2
          : isSiege
          ? siegeTeam
          : teamMode
          ? p.team || 1
          : null,
        color: p.color,
        society: p.society,
        eliminated: false,
        resources: isTutorial
          ? p.slot === 1
            ? { wood: 160, iron: 140, gold: 40, food: 120 }
            : { wood: 0, iron: 0, gold: 0, food: 50 }
          : isDeathmatch
          ? { wood: 1000, iron: 2000, gold: 500, food: 1000 }
          : { wood: 0, iron: 0, gold: 0, food: 50 },
        unitLevels: createDefaultUnitLevels(),
        stats: st,
      };
    });

    const buildings = [];
    const units = [];

    const clearFootprintTiles = (wx, wy, rad) => {
      const minX = Math.max(0, Math.floor(wx - rad));
      const maxX = Math.min(world.width - 1, Math.floor(wx + rad - 0.01));
      const minY = Math.max(0, Math.floor(wy - rad));
      const maxY = Math.min(world.height - 1, Math.floor(wy + rad - 0.01));
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          const idx = ty * world.width + tx;
          world.trees[idx] = 0;
          world.bushes[idx] = 0;
          if (world.terrain[idx] === TERRAIN.FOREST) world.terrain[idx] = TERRAIN.LAND;
        }
      }
    };

    const canPlaceInitialHut = (hx, hy, hutRadius) => {
      if (hx < 3 || hy < 3 || hx > world.width - 4 || hy > world.height - 4) return false;
      const minX = Math.floor(hx - hutRadius);
      const maxX = Math.floor(hx + hutRadius - 0.01);
      const minY = Math.floor(hy - hutRadius);
      const maxY = Math.floor(hy + hutRadius - 0.01);
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          const idx = ty * world.width + tx;
          const t = world.terrain[idx];
          if (t === TERRAIN.MOUNTAIN || t === TERRAIN.RIVER || t === TERRAIN.SWAMP_WATER) return false;
          if (world.goldTileIndex && world.goldTileIndex[idx] >= 0) return false;
        }
      }
      for (let i = 0; i < buildings.length; i++) {
        const ob = buildings[i];
        if (Math.hypot(ob.x - hx, ob.y - hy) < ob.radius + hutRadius + 0.55) return false;
      }
      return true;
    };

    players.forEach((player, idx) => {
      const spawn = world.playerSpawns[idx] || world.spawnOrigin;
      const baseDef = getBuildingDef('base');
      const bx = spawn.tx + 0.5;
      const by = spawn.ty + 0.5;

      const isTutorialEnemy = isTutorial && player.slot !== 1;
      const baseHp = isTutorialEnemy ? 220 : baseDef.maxHp;
      buildings.push({
        id: `b${nextBuildingId++}`,
        type: 'base',
        ownerSlot: player.slot,
        x: bx,
        y: by,
        radius: baseDef.radius,
        hp: baseHp,
        maxHp: baseHp,
        spawnQueue: 0,
        spawnTimer: 0,
        spawnOrders: [],
      });

      // Deathmatch mode: 10 completed Huts for all; Revolution mode: 5 completed Huts for the King
      const isKingPlayer = isRevolution && player.slot === revolutionBossSlot;
      const startHutCount = isDeathmatch ? 10 : isKingPlayer ? REVOLUTION_BOSS_START_HUTS : 0;
      if (startHutCount > 0) {
        const hutDef = getBuildingDef('hut');
        let hutsPlaced = 0;
        const candidateRings = [
          { r: 4.8, count: 10 },
          { r: 7.4, count: 14 },
          { r: 10.0, count: 18 },
        ];
        for (const ring of candidateRings) {
          for (let k = 0; k < ring.count && hutsPlaced < startHutCount; k++) {
            // Place nicely behind/around the Base (leaving southern front clearing open for villagers)
            const ang = -Math.PI * 0.92 + (k / Math.max(1, ring.count - 1)) * Math.PI * 1.48;
            const hx = Math.round(bx + Math.cos(ang) * ring.r);
            const hy = Math.round(by + Math.sin(ang) * ring.r);
            if (!canPlaceInitialHut(hx, hy, hutDef.radius)) continue;
            clearFootprintTiles(hx, hy, hutDef.radius);
            buildings.push({
              id: `b${nextBuildingId++}`,
              type: 'hut',
              ownerSlot: player.slot,
              x: hx,
              y: hy,
              radius: hutDef.radius,
              hp: hutDef.maxHp,
              maxHp: hutDef.maxHp,
              spawnQueue: 0,
              spawnTimer: 0,
            });
            hutsPlaced++;
          }
          if (hutsPlaced >= startHutCount) break;
        }
        // Fallback guarantee so the empire always gets all starting Huts even on extreme mountain/swamp seeds
        let tries = 0;
        while (hutsPlaced < startHutCount && tries < 240) {
          tries++;
          const ang = (tries * 2.39996) % (Math.PI * 2);
          const dist = 4.6 + (tries % 16) * 0.65;
          const hx = Math.max(4, Math.min(world.width - 5, Math.round(bx + Math.cos(ang) * dist)));
          const hy = Math.max(4, Math.min(world.height - 5, Math.round(by + Math.sin(ang) * dist)));
          if (buildings.some((ob) => Math.hypot(ob.x - hx, ob.y - hy) < ob.radius + hutDef.radius + 0.35)) continue;
          clearFootprintTiles(hx, hy, hutDef.radius);
          buildings.push({
            id: `b${nextBuildingId++}`,
            type: 'hut',
            ownerSlot: player.slot,
            x: hx,
            y: hy,
            radius: hutDef.radius,
            hp: hutDef.maxHp,
            maxHp: hutDef.maxHp,
            spawnQueue: 0,
            spawnTimer: 0,
          });
          hutsPlaced++;
        }
      }

      if (isTutorial && player.slot !== 1) {
        // Passive Training Outpost: 2 lightweight dummy guards stationed west of the outpost
        const mDef = UNIT_TYPES.melee;
        [
          { dx: -4.0, dy: -1.3 },
          { dx: -4.0, dy: 1.3 },
        ].forEach((off, mIdx) => {
          const dummy = createUnit(
            `u${nextUnitId++}`,
            `Dummy Guard ${mIdx + 1}`,
            'melee',
            player.slot,
            bx + off.dx,
            by + off.dy,
            mDef
          );
          dummy.hp = 45;
          dummy.maxHp = 45;
          dummy.facing = -1;
          units.push(dummy);
        });
      } else {
        let offsets;
        if (isTutorial && player.slot === 1) {
          offsets = [
            { dx: -2.2, dy: 2.8 },
            { dx: 0.0, dy: 3.1 },
            { dx: 2.2, dy: 2.8 },
          ];
        } else if (isKingPlayer) {
          // Revolution King starts with 20 Villagers arranged cleanly in 3 rows south of the Base
          offsets = [];
          const rows = [
            { count: 7, dy: 2.6 },
            { count: 7, dy: 3.9 },
            { count: 6, dy: 5.2 },
          ];
          for (const r of rows) {
            const halfSpan = (r.count - 1) * 0.5;
            for (let c = 0; c < r.count; c++) {
              offsets.push({ dx: (c - halfSpan) * 1.45, dy: r.dy });
            }
          }
        } else if (isDeathmatch) {
          offsets = [
            { dx: -3.6, dy: 2.7 },
            { dx: -1.8, dy: 2.7 },
            { dx: 0.0, dy: 2.7 },
            { dx: 1.8, dy: 2.7 },
            { dx: 3.6, dy: 2.7 },
            { dx: -3.6, dy: 4.1 },
            { dx: -1.8, dy: 4.1 },
            { dx: 0.0, dy: 4.1 },
            { dx: 1.8, dy: 4.1 },
            { dx: 3.6, dy: 4.1 },
          ];
        } else {
          offsets = [
            { dx: -2.5, dy: 2.9 },
            { dx: 2.5, dy: 2.9 },
          ];
        }
        const vDef = UNIT_TYPES.villager;
        offsets.forEach((off, vIdx) => {
          const vx = Math.max(2, Math.min(world.width - 3, bx + off.dx));
          const vy = Math.max(2, Math.min(world.height - 3, by + off.dy));
          units.push(createUnit(`u${nextUnitId++}`, `Villager ${vIdx + 1}`, 'villager', player.slot, vx, vy, vDef));
        });
      }
    });

    // Siege Mode: Prebuild the Defending team's 4 Archer Towers + surrounding Wall Box with an open southern Gate!
    if (isSiege && world.siegeFortress) {
      const defenders = players.filter((p) => p.team === 1);
      if (defenders.length > 0) {
        const f = world.siegeFortress;
        const towerDef = getBuildingDef('archer_tower');
        const wallDef = getBuildingDef('wall');
        const defenderBases = buildings.filter((b) => b.type === 'base' && defenders.some((d) => d.slot === b.ownerSlot));
        const nearestDefenderSlot = (x, y, fallbackIdx) => {
          if (defenderBases.length === 0) return defenders[fallbackIdx % defenders.length].slot;
          let best = defenderBases[0].ownerSlot;
          let bestD2 = Infinity;
          for (let i = 0; i < defenderBases.length; i++) {
            const db = defenderBases[i];
            const d2 = (db.x - x) ** 2 + (db.y - y) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = db.ownerSlot;
            }
          }
          return best;
        };

        // 1. Place 4 completed Archer Towers guarding the citadel walls & southern gate
        if (towerDef && Array.isArray(f.towerSpots)) {
          f.towerSpots.forEach((ts, tIdx) => {
            clearFootprintTiles(ts.x, ts.y, towerDef.radius);
            buildings.push({
              id: `b${nextBuildingId++}`,
              type: 'archer_tower',
              ownerSlot: defenders[tIdx % defenders.length].slot,
              x: ts.x,
              y: ts.y,
              radius: towerDef.radius,
              hp: towerDef.maxHp,
              maxHp: towerDef.maxHp,
              attackCooldownTimer: 0,
              facing: 1,
            });
          });
        }

        // 2. Place completed 1-tile Stone Wall perimeter box (1000 HP Castle Walls!), leaving southern Gate open
        if (wallDef) {
          const addWallTile = (tx, ty, idxNum) => {
            const wx = tx + 0.5;
            const wy = ty + 0.5;
            clearFootprintTiles(wx, wy, wallDef.radius);
            buildings.push({
              id: `b${nextBuildingId++}`,
              type: 'wall',
              ownerSlot: nearestDefenderSlot(wx, wy, idxNum),
              x: wx,
              y: wy,
              radius: wallDef.radius,
              hp: SIEGE_CASTLE_WALL_HP,
              maxHp: SIEGE_CASTLE_WALL_HP,
              isSiegeCastleWall: true,
            });
          };
          let wIdx = 0;
          for (let tx = f.left; tx <= f.right; tx++) {
            addWallTile(tx, f.top, wIdx++);
            if (tx < f.gateStart || tx > f.gateEnd) {
              addWallTile(tx, f.bottom, wIdx++);
            }
          }
          for (let ty = f.top + 1; ty <= f.bottom - 1; ty++) {
            addWallTile(f.left, ty, wIdx++);
            addWallTile(f.right, ty, wIdx++);
          }
        }
      }
    }

    const sim = {
      world,
      isTutorial,
      gameMode,
      revolutionBossSlot,
      revolutionEnemyCount,
      revolutionBonusPopCap: 0,
      revolutionDefeatedRebels: [],
      players,
      buildings,
      units,
      projectiles: [],
      floatingTexts: [],
      visualEvents: [],
      tributeLog: [],
      techTimeline: [],
      powerHistory: [],
      powerEvents: [],
      influenceMapHistory: [],
      _powerSampleTimer: 0,
      _influenceMapTimer: 0,
      _lastPowerSampleElapsed: -99,
      _lastInfluenceElapsed: -99,
      _elimRecordedSlots: {},
      nextTributeId: 1,
      dirtyTiles: [],
      dirtyFloraTiles: [],
      localSlot: config.localSlot || 1,
      selectedUnitId: null,
      selectedBuildingId: null,
      selectedSquadUnitIds: [], // Currently boxed or recalled squad unit IDs (max 10)
      activeSquadSlot: null, // null (unsaved box draft) | 1..10 (where key '0' = 10)
      squads: {}, // { [1..10]: string[] }
      nextUnitId,
      nextBuildingId,
      nextProjId,
      elapsed: 0,
      treeRegenTimer: 0,
      upkeepTimer: 0,
      aiDifficulty: config.aiDifficulty || 'medium',
      ai: null,
      teamMode,
      matchWinnerSlot: null,
      matchWinningTeam: null,
      matchWinReason: '',
      gameOver: null, // null | { result: 'victory' | 'defeat', reason: string }
    };

    if (window.AOE_AI) {
      sim.ai = window.AOE_AI.createAiState(sim, sim.aiDifficulty);
    }

    // Record initial t=0 Empire Power & Spatial Influence baseline for Post-Game AoE Timeline/Heatmap
    recordPowerSample(sim, true);
    recordInfluenceMapFrame(sim, true);

    return sim;
  }

  // =========================================================================
  // Post-Game Age of Empires Influence/Power Timeline & Spatial Heatmap Telemetry
  // =========================================================================
  const POWER_SAMPLE_INTERVAL = 5;
  const POWER_HISTORY_MAX = 180;
  const INFLUENCE_GRID_SIZE = 24;
  const INFLUENCE_MAP_INTERVAL = 15;
  const INFLUENCE_MAP_MAX = 60;

  const BUILDING_POWER_WEIGHTS = {
    base: 130,
    military_school: 95,
    cart_grounds: 78,
    agoge: 78,
    elephant_training: 82,
    mosque: 78,
    archer_tower: 56,
    training_grounds: 48,
    archery_academy: 48,
    horse_field: 50,
    mine: 30,
    gold_mine: 32,
    farm: 26,
    hut: 22,
    wall: 8,
  };

  function computePlayerPowerBreakdown(sim, player) {
    const slot = player.slot;
    let bldPower = 0;
    let bldCount = 0;
    let towerMil = 0;
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.ownerSlot !== slot || b.hp <= 0) continue;
      bldCount++;
      const baseW = BUILDING_POWER_WEIGHTS[b.type] || 25;
      const hpRatio = Math.max(0.2, Math.min(1, b.hp / Math.max(1, b.maxHp || 1)));
      const mult = b.underConstruction ? 0.45 : 1;
      const w = baseW * hpRatio * mult;
      bldPower += w;
      if (b.type === 'archer_tower' && !b.underConstruction) towerMil += w * 0.9;
    }

    let pop = 0;
    let milPower = towerMil;
    let unitPower = 0;
    for (let i = 0; i < sim.units.length; i++) {
      const u = sim.units[i];
      if (u.ownerSlot !== slot || u.hp <= 0) continue;
      const pc = u.popCost || 1;
      pop += pc;
      if (u.type === 'villager' || u.type === 'miner') {
        unitPower += 18;
      } else {
        const lv = u.level || 1;
        const hpScore = (u.maxHp || 100) * 0.14;
        const lvBonus = (lv - 1) * 26;
        const mp = 26 * pc + hpScore + lvBonus;
        milPower += mp;
        unitPower += mp;
      }
    }

    const res = player.resources || {};
    const st = player.stats || {};
    const stockpileScore =
      (res.wood || 0) * 0.04 +
      (res.iron || 0) * 0.05 +
      (res.food || 0) * 0.04 +
      (res.gold || 0) * 0.12;
    const totalGathered =
      (st.woodGathered || 0) +
      (st.ironGathered || 0) +
      (st.goldGathered || 0) +
      (st.foodGathered || 0);
    const ecoScore = Math.round(stockpileScore + totalGathered * 0.015);
    const kills = st.kills || 0;

    // Eliminated empires drop cleanly to 0 power on the AoE timeline
    const isAlive = !player.eliminated && (pop > 0 || bldCount > 0);
    const totalPower = isAlive ? Math.max(10, Math.round(bldPower + unitPower + stockpileScore + totalGathered * 0.012)) : 0;

    return {
      power: totalPower,
      mil: isAlive ? Math.round(milPower) : 0,
      pop: isAlive ? pop : 0,
      bld: isAlive ? bldCount : 0,
      eco: isAlive ? Math.max(0, ecoScore) : 0,
      kills,
    };
  }

  function recordPowerSample(sim, force) {
    if (!sim || !Array.isArray(sim.players) || sim.players.length === 0) return;
    if (!Array.isArray(sim.powerHistory)) sim.powerHistory = [];
    if (!Array.isArray(sim.powerEvents)) sim.powerEvents = [];
    if (!sim._elimRecordedSlots) sim._elimRecordedSlots = {};

    const tSec = Math.max(0, Math.round(sim.elapsed || 0));
    if (!force && tSec - (sim._lastPowerSampleElapsed || -99) < POWER_SAMPLE_INTERVAL) return;
    sim._lastPowerSampleElapsed = tSec;

    const pw = [];
    const mil = [];
    const pop = [];
    const bld = [];
    const eco = [];
    const k = [];

    for (let i = 0; i < sim.players.length; i++) {
      const p = sim.players[i];
      const bd = computePlayerPowerBreakdown(sim, p);
      pw.push(bd.power);
      mil.push(bd.mil);
      pop.push(bd.pop);
      bld.push(bd.bld);
      eco.push(bd.eco);
      k.push(bd.kills);

      if ((p.eliminated || bd.power === 0) && tSec > 0 && !sim._elimRecordedSlots[p.slot]) {
        sim._elimRecordedSlots[p.slot] = true;
        sim.powerEvents.push({
          kind: 'elim',
          t: tSec,
          slot: p.slot,
          name: p.name,
          colorHex: p.color ? p.color.hex : '#e2e8f0',
        });
      }
    }

    const sample = { t: tSec, pw, mil, pop, bld, eco, k };
    const last = sim.powerHistory.length > 0 ? sim.powerHistory[sim.powerHistory.length - 1] : null;
    if (last && last.t === tSec) {
      sim.powerHistory[sim.powerHistory.length - 1] = sample;
    } else {
      sim.powerHistory.push(sample);
    }

    // Keep history bounded even for multi-hour matches by thinning older half
    if (sim.powerHistory.length > POWER_HISTORY_MAX) {
      const thinned = [sim.powerHistory[0]];
      const splitIdx = Math.floor(sim.powerHistory.length * 0.65);
      for (let i = 1; i < splitIdx; i += 2) {
        thinned.push(sim.powerHistory[i]);
      }
      for (let i = splitIdx; i < sim.powerHistory.length; i++) {
        thinned.push(sim.powerHistory[i]);
      }
      sim.powerHistory = thinned;
    }
  }

  function recordInfluenceMapFrame(sim, force) {
    if (!sim || !sim.world || !Array.isArray(sim.players) || sim.players.length === 0) return;
    if (!Array.isArray(sim.influenceMapHistory)) sim.influenceMapHistory = [];

    const tSec = Math.max(0, Math.round(sim.elapsed || 0));
    if (!force && tSec - (sim._lastInfluenceElapsed || -99) < INFLUENCE_MAP_INTERVAL) return;
    sim._lastInfluenceElapsed = tSec;

    const G = INFLUENCE_GRID_SIZE;
    const totalCells = G * G;
    const pCount = sim.players.length;
    const slotToIdx = new Map();
    for (let i = 0; i < pCount; i++) slotToIdx.set(sim.players[i].slot, i);

    const grid = new Float32Array(totalCells * pCount);
    const invW = G / Math.max(1, sim.world.width);
    const invH = G / Math.max(1, sim.world.height);

    const stamp = (wx, wy, pIdx, weight, radCells) => {
      const cx = wx * invW;
      const cy = wy * invH;
      const rInt = Math.ceil(radCells);
      const minX = Math.max(0, Math.floor(cx - rInt));
      const maxX = Math.min(G - 1, Math.floor(cx + rInt));
      const minY = Math.max(0, Math.floor(cy - rInt));
      const maxY = Math.min(G - 1, Math.floor(cy + rInt));
      const rSq = radCells * radCells;
      for (let gy = minY; gy <= maxY; gy++) {
        const dy = gy + 0.5 - cy;
        for (let gx = minX; gx <= maxX; gx++) {
          const dx = gx + 0.5 - cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rSq) continue;
          const falloff = 1 - Math.sqrt(d2) / radCells;
          grid[(gy * G + gx) * pCount + pIdx] += weight * falloff * falloff;
        }
      }
    };

    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.hp <= 0) continue;
      const pIdx = slotToIdx.get(b.ownerSlot);
      if (pIdx === undefined) continue;
      const w = (BUILDING_POWER_WEIGHTS[b.type] || 25) * (b.underConstruction ? 0.5 : 1);
      const rad = b.type === 'base' ? 4.2 : b.type === 'archer_tower' ? 3.2 : b.type === 'wall' ? 1.5 : 2.6;
      stamp(b.x, b.y, pIdx, w, rad);
    }

    for (let i = 0; i < sim.units.length; i++) {
      const u = sim.units[i];
      if (u.hp <= 0) continue;
      const pIdx = slotToIdx.get(u.ownerSlot);
      if (pIdx === undefined) continue;
      const isWorker = u.type === 'villager' || u.type === 'miner';
      const lvMult = 1 + ((u.level || 1) - 1) * 0.25;
      const w = isWorker ? 14 : 30 * (u.popCost || 1) * lvMult;
      const rad = isWorker ? 1.6 : 2.4;
      stamp(u.x, u.y, pIdx, w, rad);
    }

    const own = new Int8Array(totalCells);
    const str = new Uint8Array(totalCells);
    let maxVal = 40;
    for (let cell = 0; cell < totalCells; cell++) {
      const base = cell * pCount;
      let bestIdx = -1;
      let bestVal = 0;
      for (let p = 0; p < pCount; p++) {
        const v = grid[base + p];
        if (v > bestVal) {
          bestVal = v;
          bestIdx = p;
        }
      }
      own[cell] = bestVal >= 4 ? bestIdx : -1;
      if (bestVal > maxVal) maxVal = bestVal;
    }

    const logMax = Math.log1p(maxVal);
    for (let cell = 0; cell < totalCells; cell++) {
      const pIdx = own[cell];
      if (pIdx < 0) {
        str[cell] = 0;
      } else {
        const v = grid[cell * pCount + pIdx];
        str[cell] = Math.min(255, Math.max(18, Math.round((Math.log1p(v) / logMax) * 255)));
      }
    }

    const frame = { t: tSec, g: G, own, str };
    const last = sim.influenceMapHistory.length > 0 ? sim.influenceMapHistory[sim.influenceMapHistory.length - 1] : null;
    if (last && last.t === tSec) {
      sim.influenceMapHistory[sim.influenceMapHistory.length - 1] = frame;
    } else {
      sim.influenceMapHistory.push(frame);
    }

    if (sim.influenceMapHistory.length > INFLUENCE_MAP_MAX) {
      const thinned = [sim.influenceMapHistory[0]];
      for (let i = 1; i < sim.influenceMapHistory.length - 1; i += 2) {
        thinned.push(sim.influenceMapHistory[i]);
      }
      thinned.push(sim.influenceMapHistory[sim.influenceMapHistory.length - 1]);
      sim.influenceMapHistory = thinned;
    }
  }

  function createUnit(id, label, type, ownerSlot, x, y, def) {
    return {
      id,
      label,
      type, // 'villager' | 'melee' | 'archer' | 'cavalry'
      ownerSlot,
      x,
      y,
      lastTileX: Math.floor(x),
      lastTileY: Math.floor(y),
      facing: 1,
      hp: def.maxHp,
      maxHp: def.maxHp,
      popCost: def.popCost,
      level: 1,
      _chargeDist: 0,
      _lastChargeTime: -99,
      // Villager task state
      assignedTask: null, // null | 'chop' | 'berries' | 'farm' | 'mine' | 'train_melee' | 'train_archer' | 'train_cavalry'
      state: 'idle', // 'idle' | 'moving_to_resource' | 'gathering' | 'returning' | 'moving_to_building' | 'working_farm' | 'working_mine' | 'training' | 'moving' | 'attacking'
      targetTile: null,
      targetBuildingId: null,
      targetGoldMineId: null,
      workTimer: 0,
      gatherTimer: 0,
      trainTimer: 0,
      trainDuration: 0,
      trainIronPaid: 0,
      trainGoldPaid: 0,
      carrying: null,
      paused: false,
      // Military combat & society perk state
      moveDest: null,
      moveMode: 'go', // 'go' (attack anything seen on the way) | 'attack' (ignore all until destination)
      attackTargetUnitId: null,
      attackTargetBuildingId: null,
      attackCooldownTimer: 0,
      attackAnimTimer: 0,
      hitFlashTimer: 0,
      walkPhase: (Math.abs(x * 13 + y * 7) % 6.28),
      isMountedArcher: false,
      undead: false,
      undeadTimer: 0,
      undeadExpired: false,
      phalanxActive: false,
      priestMarks: {}, // { [persianSlot]: simElapsedTimestamp }
    };
  }

  function pushVisualEvent(sim, ev) {
    if (!sim.visualEvents) sim.visualEvents = [];
    if (sim.visualEvents.length < 96) {
      sim.visualEvents.push(ev);
    }
  }

  function markMinimapTile(world, tx, ty) {
    if (!world) return;
    if (!world._dirtyMinimapRects) world._dirtyMinimapRects = [];
    const gx = Math.max(0, Math.min(world.width - 1, Math.floor(tx)));
    const gy = Math.max(0, Math.min(world.height - 1, Math.floor(ty)));
    world._dirtyMinimapRects.push({ minX: gx, minY: gy, maxX: gx, maxY: gy });
  }

  function markTileDirty(sim, tx, ty) {
    if (!sim.dirtyTiles) sim.dirtyTiles = [];
    sim.dirtyTiles.push({ tx, ty });
    markMinimapTile(sim.world, tx, ty);
  }

  function markFloraTileDirty(sim, tx, ty) {
    if (!sim.dirtyFloraTiles) sim.dirtyFloraTiles = [];
    sim.dirtyFloraTiles.push({ tx, ty });
    markMinimapTile(sim.world, tx, ty);
  }

  function getPlayerBySlot(sim, slot) {
    return sim.players.find((p) => p.slot === slot) || null;
  }

  function arePlayersAllied(sim, slotA, slotB) {
    if (slotA === slotB) return true;
    if (!sim || !sim.teamMode) return false;
    const pA = getPlayerBySlot(sim, slotA);
    const pB = getPlayerBySlot(sim, slotB);
    return Boolean(pA && pB && pA.team != null && pA.team === pB.team);
  }

  function getAlliedTeammates(sim, slot) {
    if (!sim || !sim.teamMode) return [];
    const me = getPlayerBySlot(sim, slot);
    if (!me || me.eliminated || me.team == null) return [];
    return sim.players.filter((p) => p.slot !== slot && !p.eliminated && p.team === me.team);
  }

  function sendResourceTribute(sim, fromSlot, toSlot, resourceType, amount) {
    if (!sim || !sim.teamMode) return { ok: false, reason: 'not_team_mode' };
    if (fromSlot === toSlot) return { ok: false, reason: 'self_transfer' };
    if (!arePlayersAllied(sim, fromSlot, toSlot)) return { ok: false, reason: 'not_allied' };
    const sender = getPlayerBySlot(sim, fromSlot);
    const receiver = getPlayerBySlot(sim, toSlot);
    if (!sender || !receiver || sender.eliminated || receiver.eliminated) {
      return { ok: false, reason: 'player_eliminated' };
    }
    const validRes = resourceType === 'wood' || resourceType === 'iron' || resourceType === 'gold' || resourceType === 'food';
    if (!validRes) return { ok: false, reason: 'invalid_resource' };

    const amt = Math.floor(Number(amount) || 0);
    if (amt <= 0) return { ok: false, reason: 'invalid_amount' };

    const avail = Math.floor(sender.resources[resourceType] || 0);
    if (avail < amt) return { ok: false, reason: 'insufficient_resources', available: avail };

    sender.resources[resourceType] = avail - amt;
    receiver.resources[resourceType] = (receiver.resources[resourceType] || 0) + amt;
    recordStat(sim, fromSlot, 'tributeSent', amt);
    recordStat(sim, toSlot, 'tributeReceived', amt);

    const resLabelMap = { wood: 'Wood', iron: 'Iron', gold: 'Gold', food: 'Food' };
    const resColorMap = { wood: '#e5b869', iron: '#cbd5e1', gold: '#fde047', food: '#fca5a5' };
    const label = resLabelMap[resourceType];
    const color = resColorMap[resourceType];

    const sBase = findNearestOwnedBuilding(sim, fromSlot, 'base', sim.world.width / 2, sim.world.height / 2);
    if (sBase) {
      sim.floatingTexts.push({
        x: sBase.x,
        y: sBase.y - 2.3,
        text: `-${amt} ${label} → ${receiver.name}`,
        color,
        age: 0,
        duration: 2.0,
      });
    }
    const rBase = findNearestOwnedBuilding(sim, toSlot, 'base', sim.world.width / 2, sim.world.height / 2);
    if (rBase) {
      sim.floatingTexts.push({
        x: rBase.x,
        y: rBase.y - 2.3,
        text: `+${amt} ${label} ← ${sender.name}`,
        color,
        age: 0,
        duration: 2.0,
      });
    }

    if (!sim.tributeLog) sim.tributeLog = [];
    const entry = {
      id: sim.nextTributeId ? sim.nextTributeId++ : (sim.nextTributeId = 2, 1),
      fromSlot,
      toSlot,
      fromName: sender.name,
      toName: receiver.name,
      resourceType,
      amount: amt,
      at: sim.elapsed || 0,
    };
    sim.tributeLog.push(entry);
    if (sim.tributeLog.length > 8) sim.tributeLog.shift();

    return { ok: true, entry };
  }

  function arePlayersEnemies(sim, slotA, slotB) {
    return !arePlayersAllied(sim, slotA, slotB);
  }

  function getPlayerSocietyId(sim, slot) {
    const p = getPlayerBySlot(sim, slot);
    return p && p.society ? p.society.id : null;
  }

  function canPlayerBuildType(sim, slot, typeId) {
    const def = getBuildingDef(typeId);
    if (!def) return false;
    const soc = getPlayerSocietyId(sim, slot);
    if (def.societyId && def.societyId !== soc) return false;
    if (def.forbiddenSocieties && def.forbiddenSocieties.includes(soc)) return false;
    return true;
  }

  function getAvailableBuildingsForPlayer(sim, slot) {
    return BUILDINGS.filter((b) => canPlayerBuildType(sim, slot, b.id));
  }

  function hasCompletedBuilding(sim, slot, typeId) {
    if (!sim || !typeId) return false;
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.ownerSlot === slot && b.type === typeId && b.hp > 0 && !b.underConstruction && !b.relocating) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns the prerequisite building ID still missing before `slot` may construct `typeId`, or null if unlocked.
   * Societies that cannot build the prerequisite (e.g. Mongolia has no Training Grounds) are exempt to prevent soft-locks.
   */
  function getMissingBuildingPrerequisite(sim, slot, typeId) {
    const def = getBuildingDef(typeId);
    if (!def || !def.requiresBuilding) return null;
    const soc = getPlayerSocietyId(sim, slot);
    if (soc === 'mongolia' && typeId === 'horse_field') return null;
    if (def.exemptSocieties && def.exemptSocieties.includes(soc)) return null;
    const reqId = def.requiresBuilding;
    if (!canPlayerBuildType(sim, slot, reqId)) return null;
    return hasCompletedBuilding(sim, slot, reqId) ? null : reqId;
  }

  function isRevolutionBoss(sim, slot) {
    return Boolean(sim && sim.gameMode === 'revolution' && sim.revolutionBossSlot === slot);
  }

  function getRevolutionResourceMultiplier(sim, slot) {
    if (!isRevolutionBoss(sim, slot)) return 1;
    return Math.max(1, sim.revolutionEnemyCount || 1);
  }

  function getRevolutionBuildTimeMultiplier(sim, slot) {
    return isRevolutionBoss(sim, slot) ? 0.1 : 1.0;
  }

  function getRevolutionTroopHpBonus(sim, slot, unitType) {
    if (!isRevolutionBoss(sim, slot) || isWorkerType(unitType)) return 0;
    return REVOLUTION_BOSS_TROOP_HP_BONUS;
  }

  function isSiegeDefender(sim, slot) {
    if (!sim || sim.gameMode !== 'siege') return false;
    const p = getPlayerBySlot(sim, slot);
    return Boolean(p && p.team === 1);
  }

  function isSiegeAttacker(sim, slot) {
    if (!sim || sim.gameMode !== 'siege') return false;
    const p = getPlayerBySlot(sim, slot);
    return Boolean(p && p.team === 2);
  }

  function getBaseVillagerSpawnTime(sim, slot) {
    if (sim && sim.isTutorial) return 2.0;
    return isSiegeAttacker(sim, slot)
      ? Number((BASE_VILLAGER_SPAWN_TIME * SIEGE_ATTACKER_TIME_MULT).toFixed(2))
      : BASE_VILLAGER_SPAWN_TIME;
  }

  function getUnitTrainTime(sim, slot, baseTrainTime) {
    const base = Number(baseTrainTime) || 0;
    if (sim && sim.isTutorial) return Math.min(3.0, base);
    return isSiegeAttacker(sim, slot)
      ? Number((base * SIEGE_ATTACKER_TIME_MULT).toFixed(2))
      : base;
  }

  function getUnitTrainGoldCost(sim, slot, unitType) {
    const def = UNIT_TYPES[unitType];
    if (!def) return 0;
    // Mongolia perk: Cavalry requires 0 Gold to train
    if (unitType === 'cavalry' && getPlayerSocietyId(sim, slot) === 'mongolia') {
      return 0;
    }
    return def.goldCost || 0;
  }

  function isSiegeCastleWallTile(sim, x, y) {
    if (!sim || sim.gameMode !== 'siege' || !sim.world || !sim.world.siegeFortress) return false;
    const f = sim.world.siegeFortress;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (ty === f.top && tx >= f.left && tx <= f.right) return true;
    if (ty === f.bottom && tx >= f.left && tx <= f.right && (tx < f.gateStart || tx > f.gateEnd)) return true;
    if ((tx === f.left || tx === f.right) && ty > f.top && ty < f.bottom) return true;
    return false;
  }

  function isInsideSiegeCastle(sim, x, y) {
    if (!sim || sim.gameMode !== 'siege' || !sim.world || !sim.world.siegeFortress) return false;
    const f = sim.world.siegeFortress;
    return x >= f.left && x <= f.right + 1 && y >= f.top && y <= f.bottom + 1;
  }

  function getBuildingRepairRate(sim, b) {
    if (b && b.type === 'wall' && isSiegeCastleWallTile(sim, b.x, b.y)) {
      return SIEGE_CASTLE_WALL_REPAIR_HP_PER_SEC;
    }
    return BUILDING_REPAIR_HP_PER_SEC;
  }

  function getPlayerMaxPopCap(sim, slot) {
    if (isRevolutionBoss(sim, slot)) return REVOLUTION_BOSS_POP_CAP + (sim.revolutionBonusPopCap || 0);
    return getPlayerSocietyId(sim, slot) === 'india' ? INDIA_MAX_POP_CAP : MAX_POP_CAP;
  }

  function isWorkerType(type) {
    return type === 'villager' || type === 'miner';
  }

  function getUnitIronUpkeep(sim, u) {
    if (isWorkerType(u.type)) return 0;
    const def = UNIT_TYPES[u.type];
    let upkeep = def && typeof def.ironUpkeep === 'number' ? def.ironUpkeep : TROOP_IRON_UPKEEP;
    // Mongolia: each Cavalry costs 5 less Iron per minute (10 -> 5)
    if (u.type === 'cavalry' && getPlayerSocietyId(sim, u.ownerSlot) === 'mongolia') {
      upkeep = Math.max(0, upkeep - 5);
    }
    return upkeep;
  }

  function getUnitSpeed(sim, u) {
    const def = UNIT_TYPES[u.type];
    const lvl = u.level || (sim ? getUnitLevel(sim, u.ownerSlot, u.type) : 1);
    const speedBonus = getUnitLevelBonus(u.type, lvl).speed;
    // Mongolia: Archers are mounted on horses, making them faster
    if (u.type === 'archer' && (u.isMountedArcher || getPlayerSocietyId(sim, u.ownerSlot) === 'mongolia')) {
      return Number((5.0 + speedBonus).toFixed(2));
    }
    return Number(((def ? def.speed : 4.0) + speedBonus).toFixed(2));
  }

  function getUnitById(sim, id) {
    if (!id) return null;
    if (sim._unitMap && sim._unitMap.size === sim.units.length) {
      const hit = sim._unitMap.get(id);
      if (hit) return hit;
    }
    return sim.units.find((u) => u.id === id) || null;
  }

  function getBuildingById(sim, id) {
    if (!id) return null;
    if (sim._buildingMap && sim._buildingMap.size === sim.buildings.length) {
      const hit = sim._buildingMap.get(id);
      if (hit) return hit;
    }
    return sim.buildings.find((b) => b.id === id) || null;
  }

  const SPATIAL_CELL = 10;

  function rebuildSpatialIndex(sim) {
    if (!sim._unitMap) sim._unitMap = new Map();
    else sim._unitMap.clear();
    if (!sim._buildingMap) sim._buildingMap = new Map();
    else sim._buildingMap.clear();
    if (!sim._unitGrid) sim._unitGrid = new Map();
    if (!sim._bldgGrid) sim._bldgGrid = new Map();
    if (!sim._gridPool) sim._gridPool = [];

    // Return previous frame's cell arrays to pool (zero per-frame [] allocations!)
    for (const arr of sim._unitGrid.values()) {
      arr.length = 0;
      sim._gridPool.push(arr);
    }
    sim._unitGrid.clear();
    for (const arr of sim._bldgGrid.values()) {
      arr.length = 0;
      sim._gridPool.push(arr);
    }
    sim._bldgGrid.clear();

    const pool = sim._gridPool;
    const units = sim.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      sim._unitMap.set(u.id, u);
      if (u.hp <= 0) continue;
      const cx = (u.x / SPATIAL_CELL) | 0;
      const cy = (u.y / SPATIAL_CELL) | 0;
      const key = (cy << 10) | cx;
      let cell = sim._unitGrid.get(key);
      if (!cell) {
        cell = pool.length > 0 ? pool.pop() : [];
        sim._unitGrid.set(key, cell);
      }
      cell.push(u);
    }

    if (!sim._wallTileMap) sim._wallTileMap = new Map();
    else sim._wallTileMap.clear();
    sim._astarBudget = 36;

    let wallCount = 0;
    let wallSum = 0;
    let wallXor = 0;
    const worldW = sim.world ? sim.world.width : 440;

    const buildings = sim.buildings;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      sim._buildingMap.set(b.id, b);
      if (b.hp <= 0) continue;
      if (b.type === 'wall') {
        const wtx = Math.floor(b.x);
        const wty = Math.floor(b.y);
        const wIdx = wty * worldW + wtx;
        sim._wallTileMap.set(wIdx, b);
        wallCount++;
        wallSum = (wallSum + wIdx) | 0;
        wallXor = (wallXor ^ (wIdx * 2654435761)) | 0;
      }
      const r = b.radius || 1;
      const minCx = Math.max(0, ((b.x - r) / SPATIAL_CELL) | 0);
      const maxCx = ((b.x + r) / SPATIAL_CELL) | 0;
      const minCy = Math.max(0, ((b.y - r) / SPATIAL_CELL) | 0);
      const maxCy = ((b.y + r) / SPATIAL_CELL) | 0;
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = (cy << 10) | cx;
          let cell = sim._bldgGrid.get(key);
          if (!cell) {
            cell = pool.length > 0 ? pool.pop() : [];
            sim._bldgGrid.set(key, cell);
          }
          cell.push(b);
        }
      }
    }

    const wallSig = `${wallCount}:${wallSum}:${wallXor}`;
    if (sim._lastWallSig !== wallSig) {
      sim._lastWallSig = wallSig;
      sim._wallRevision = (sim._wallRevision || 0) + 1;
    }
  }

  function getPlayerPopulation(sim, slot) {
    let pop = 0;
    for (let i = 0; i < sim.units.length; i++) {
      if (sim.units[i].ownerSlot === slot) {
        pop += sim.units[i].popCost;
      }
    }
    return pop;
  }

  function getPlayerPopCap(sim, slot) {
    if (isRevolutionBoss(sim, slot)) return REVOLUTION_BOSS_POP_CAP + (sim.revolutionBonusPopCap || 0);
    let huts = 0;
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.ownerSlot === slot && b.type === 'hut' && !b.underConstruction && !b.relocating) huts++;
    }
    const soc = getPlayerSocietyId(sim, slot);
    const perHut = soc === 'india' ? INDIA_HUT_POP_BONUS : 5;
    const maxCap = soc === 'india' ? INDIA_MAX_POP_CAP : MAX_POP_CAP;
    return Math.min(maxCap, BASE_POP_CAP + huts * perHut);
  }

  function getPendingVillagerSpawns(sim, slot) {
    let pending = 0;
    for (const b of sim.buildings) {
      if (b.ownerSlot === slot && b.type === 'base') {
        if (Array.isArray(b.spawnOrders) && b.spawnOrders.length > 0) {
          for (let i = 0; i < b.spawnOrders.length; i++) {
            const ord = b.spawnOrders[i];
            pending += ord && ord.popCost ? ord.popCost : 1;
          }
          if (b.spawnQueue > b.spawnOrders.length) {
            pending += b.spawnQueue - b.spawnOrders.length;
          }
        } else {
          pending += b.spawnQueue || 0;
        }
      }
    }
    return pending;
  }

  function hasPendingSpawnOrderForBuilding(sim, buildingId) {
    for (const b of sim.buildings) {
      if (b.type !== 'base' || !Array.isArray(b.spawnOrders)) continue;
      for (let i = 0; i < b.spawnOrders.length; i++) {
        const ord = b.spawnOrders[i];
        if (ord && ord.targetBuildingId === buildingId) return { base: b, order: ord };
      }
    }
    return null;
  }

  function refundBaseSpawnOrdersForTarget(sim, targetBuildingId) {
    for (const b of sim.buildings) {
      if (b.type !== 'base' || !Array.isArray(b.spawnOrders)) continue;
      for (let i = 0; i < b.spawnOrders.length; i++) {
        const ord = b.spawnOrders[i];
        if (ord && ord.targetBuildingId === targetBuildingId) {
          const p = getPlayerBySlot(sim, b.ownerSlot);
          if (p) {
            if (ord.ironPaid > 0) p.resources.iron += ord.ironPaid;
            if (ord.goldPaid > 0) p.resources.gold += ord.goldPaid;
          }
          b.spawnOrders[i] = null;
        }
      }
    }
  }

  function refundAllBaseSpawnOrders(sim, baseBuilding) {
    if (!baseBuilding || !Array.isArray(baseBuilding.spawnOrders)) return;
    const p = getPlayerBySlot(sim, baseBuilding.ownerSlot);
    if (p) {
      for (const ord of baseBuilding.spawnOrders) {
        if (!ord) continue;
        if (ord.ironPaid > 0) p.resources.iron += ord.ironPaid;
        if (ord.goldPaid > 0) p.resources.gold += ord.goldPaid;
      }
    }
    baseBuilding.spawnOrders = [];
  }

  function getPendingTrainPopIncrease(sim, slot, excludeUnitId) {
    let extra = 0;
    for (const u of sim.units) {
      if (u.id === excludeUnitId || u.ownerSlot !== slot || u.type !== 'villager') continue;
      const cfg = TRAIN_TASK_MAP[u.assignedTask];
      if (!cfg) continue;
      const def = UNIT_TYPES[cfg.unitType];
      if (def && def.popCost > u.popCost) {
        extra += def.popCost - u.popCost;
      }
    }
    return extra;
  }

  function getPendingCavalryPopIncrease(sim, slot) {
    return getPendingTrainPopIncrease(sim, slot, null);
  }

  function getOwnedBuildings(sim, slot, type) {
    return sim.buildings.filter((b) => b.ownerSlot === slot && (!type || b.type === type));
  }

  function findNearestOwnedBuilding(sim, slot, type, fromX, fromY) {
    let best = null;
    let bestD2 = Infinity;
    for (const b of sim.buildings) {
      if (b.ownerSlot !== slot || b.type !== type || b.underConstruction || b.relocating) continue;
      const d2 = (b.x - fromX) ** 2 + (b.y - fromY) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = b;
      }
    }
    return best;
  }

  function isWorkBuildingOccupied(sim, buildingId, excludeUnitId) {
    for (const u of sim.units) {
      if (u.id === excludeUnitId || u.type !== 'villager' || u.hp <= 0) continue;
      if (
        u.targetBuildingId === buildingId &&
        (u.state === 'moving_to_building' ||
          u.state === 'working_farm' ||
          u.state === 'working_mine' ||
          u.state === 'training') &&
        (u.assignedTask === 'farm' ||
          u.assignedTask === 'mine' ||
          Boolean(TRAIN_TASK_MAP[u.assignedTask]))
      ) {
        return true;
      }
    }
    if (hasPendingSpawnOrderForBuilding(sim, buildingId)) return true;
    return false;
  }

  function findNearestAvailableWorkBuilding(sim, slot, type, fromX, fromY, excludeUnitId) {
    let best = null;
    let bestD2 = Infinity;
    for (const b of sim.buildings) {
      if (b.ownerSlot !== slot || b.type !== type || b.underConstruction || b.relocating) continue;
      if (isWorkBuildingOccupied(sim, b.id, excludeUnitId)) continue;
      const d2 = (b.x - fromX) ** 2 + (b.y - fromY) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = b;
      }
    }
    return best;
  }

  // --- Villager Construction / Repair / Relocate Priority Dispatch ---
  function isVillagerBusyBuilding(u) {
    if (!u || u.type !== 'villager') return false;
    return (
      u.state === 'moving_to_build' ||
      u.state === 'constructing' ||
      u.state === 'moving_to_repair' ||
      u.state === 'repairing' ||
      u.state === 'moving_to_dismantle'
    );
  }

  /**
   * Picks the best available villager for Build / Repair / Move:
   * Priority 0: Idle (nothing to do)
   * Priority 1: Miners
   * Priority 2: Farmers
   * Priority 3: Other (gatherers / moving)
   * Never steals villagers already constructing, repairing, relocating, or training.
   */
  function findAvailableBuilderVillager(sim, slot, targetX, targetY) {
    let best = null;
    let bestTier = 99;
    let bestD2 = Infinity;

    for (const u of sim.units) {
      if (u.ownerSlot !== slot || u.type !== 'villager' || u.hp <= 0) continue;
      if (isVillagerBusyBuilding(u)) continue;
      if (u.state === 'training' || Boolean(TRAIN_TASK_MAP[u.assignedTask])) continue;

      let tier = 3;
      if (!u.assignedTask && u.state === 'idle') {
        tier = 0;
      } else if (u.assignedTask === 'mine' || u.state === 'working_mine') {
        tier = 1;
      } else if (u.assignedTask === 'farm' || u.state === 'working_farm') {
        tier = 2;
      }

      const d2 = (u.x - targetX) ** 2 + (u.y - targetY) ** 2;
      if (tier < bestTier || (tier === bestTier && d2 < bestD2)) {
        bestTier = tier;
        bestD2 = d2;
        best = u;
      }
    }

    return best;
  }

  function countAvailableBuilderVillagers(sim, slot) {
    let count = 0;
    for (const u of sim.units) {
      if (u.ownerSlot !== slot || u.type !== 'villager' || u.hp <= 0) continue;
      if (isVillagerBusyBuilding(u)) continue;
      if (u.state === 'training' || Boolean(TRAIN_TASK_MAP[u.assignedTask])) continue;
      count++;
    }
    return count;
  }

  function saveVillagerPrevTask(v) {
    if (v.prevTask) return;
    if (!v.assignedTask && !v.moveDest && !v.carrying) {
      v.prevTask = null;
      return;
    }
    v.prevTask = {
      assignedTask: v.assignedTask || null,
      targetBuildingId: v.targetBuildingId || null,
      targetTile: v.targetTile ? { tx: v.targetTile.tx, ty: v.targetTile.ty } : null,
      moveDest: v.moveDest ? { x: v.moveDest.x, y: v.moveDest.y } : null,
    };
  }

  function clearVillagerBuilderRole(sim, v) {
    if (!v || !v.buildTargetId) return;
    const b = getBuildingById(sim, v.buildTargetId);
    if (b) {
      if (b.builderUnitId === v.id) {
        b.builderUnitId = null;
        if (b.relocating && !b.underConstruction) {
          b.relocating = false;
          b.relocateTarget = null;
        }
      }
      if (b.repairerUnitId === v.id) {
        b.repairerUnitId = null;
      }
    }
    v.buildTargetId = null;
    v.prevTask = null;
  }

  function resumeVillagerPrevTask(sim, v) {
    const prev = v.prevTask;
    v.prevTask = null;
    v.buildTargetId = null;
    v.workTimer = 0;
    v.gatherTimer = 0;
    v.paused = false;

    if (!prev) {
      v.assignedTask = null;
      v.targetBuildingId = null;
      v.targetTile = null;
      v.moveDest = null;
      v.state = v.carrying ? 'returning' : 'idle';
      return;
    }

    if (prev.assignedTask === 'farm' || prev.assignedTask === 'mine') {
      let targetB = prev.targetBuildingId ? getBuildingById(sim, prev.targetBuildingId) : null;
      if (
        !targetB ||
        targetB.ownerSlot !== v.ownerSlot ||
        targetB.underConstruction ||
        targetB.relocating ||
        isWorkBuildingOccupied(sim, targetB.id, v.id)
      ) {
        targetB = findNearestAvailableWorkBuilding(sim, v.ownerSlot, prev.assignedTask, v.x, v.y, v.id);
      }
      if (targetB) {
        v.assignedTask = prev.assignedTask;
        v.targetBuildingId = targetB.id;
        v.targetTile = null;
        v.moveDest = null;
        v.state = 'moving_to_building';
        return;
      }
    } else if (prev.assignedTask === 'chop' || prev.assignedTask === 'berries') {
      v.assignedTask = prev.assignedTask;
      v.targetBuildingId = null;
      v.moveDest = null;
      if (v.carrying) {
        v.targetTile = null;
        v.state = 'returning';
      } else {
        v.targetTile = prev.targetTile;
        v.state = 'moving_to_resource';
      }
      return;
    } else if (prev.moveDest) {
      v.assignedTask = null;
      v.targetBuildingId = null;
      v.targetTile = null;
      v.moveDest = prev.moveDest;
      v.state = 'moving';
      return;
    }

    v.assignedTask = null;
    v.targetBuildingId = null;
    v.targetTile = null;
    v.moveDest = null;
    v.state = v.carrying ? 'returning' : 'idle';
  }

  function clearBuildingFootprint(sim, wx, wy, r) {
    const world = sim.world;
    const minX = Math.max(0, Math.floor(wx - r));
    const maxX = Math.min(world.width - 1, Math.ceil(wx + r) - 1);
    const minY = Math.max(0, Math.floor(wy - r));
    const maxY = Math.min(world.height - 1, Math.ceil(wy + r) - 1);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = y * world.width + x;
        const hadFlora = world.trees[idx] > 0 || world.bushes[idx] > 0;
        world.trees[idx] = 0;
        world.bushes[idx] = 0;
        if (world.terrain[idx] === TERRAIN.FOREST) world.terrain[idx] = TERRAIN.LAND;
        if (hadFlora) markFloraTileDirty(sim, x, y);
      }
    }
  }

  function checkArcherTowerProximity(sim, slot, wx, wy, ignoreBuildingId) {
    const otherTowers = [];
    const bases = [];
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.ownerSlot !== slot || b.hp <= 0) continue;
      if (ignoreBuildingId && b.id === ignoreBuildingId) continue;
      if (b.type === 'archer_tower') {
        otherTowers.push(b);
      } else if (b.type === 'base') {
        bases.push(b);
      }
    }
    if (otherTowers.length === 0) {
      for (let i = 0; i < bases.length; i++) {
        if (Math.hypot(bases[i].x - wx, bases[i].y - wy) <= ARCHER_TOWER_FIRST_BASE_RANGE + 1e-6) {
          return { ok: true };
        }
      }
      return {
        ok: false,
        reason: tr('err_tower_first_base', { n: ARCHER_TOWER_FIRST_BASE_RANGE }),
      };
    }
    for (let i = 0; i < otherTowers.length; i++) {
      const t = otherTowers[i];
      const tx = t.relocating && t.relocateTarget ? t.relocateTarget.x : t.x;
      const ty = t.relocating && t.relocateTarget ? t.relocateTarget.y : t.y;
      if (Math.hypot(tx - wx, ty - wy) <= ARCHER_TOWER_CHAIN_RANGE + 1e-6) {
        return { ok: true };
      }
    }
    return {
      ok: false,
      reason: tr('err_tower_chain_range', { n: ARCHER_TOWER_CHAIN_RANGE }),
    };
  }

  function snapBuildingPos(typeId, wx, wy) {
    if (typeId === 'base' || typeId === 'wall') {
      return { x: Math.floor(wx) + 0.5, y: Math.floor(wy) + 0.5 };
    }
    // Snap 2x2 (4-tile) buildings to integer tile intersections so they occupy 4 exact map tiles
    return { x: Math.round(wx), y: Math.round(wy) };
  }

  function canPlaceBuilding(sim, slot, typeId, rawX, rawY, options) {
    const opts = options || {};
    const def = getBuildingDef(typeId);
    const player = getPlayerBySlot(sim, slot);
    if (!def || !player) return { ok: false, reason: tr('err_not_avail_soc') };
    if (!opts.skipCostCheck && !canPlayerBuildType(sim, slot, typeId)) {
      return { ok: false, reason: tr('err_not_avail_soc') };
    }
    if (!opts.skipCostCheck) {
      const missingPrereq = getMissingBuildingPrerequisite(sim, slot, typeId);
      if (missingPrereq) {
        const reqDef = getBuildingDef(missingPrereq);
        return {
          ok: false,
          reason: tr('err_need_prereq', { name: bName(missingPrereq, reqDef ? reqDef.name : missingPrereq) }),
        };
      }
      const woodCost = def.woodCost || 0;
      const ironCost = def.ironCost || 0;
      if (player.resources.wood < woodCost && player.resources.iron < ironCost) {
        return { ok: false, reason: `${tr('err_need_wood', { n: woodCost })} · ${tr('err_need_iron', { n: ironCost })}` };
      }
      if (player.resources.wood < woodCost) {
        return { ok: false, reason: tr('err_need_wood', { n: woodCost }) };
      }
      if (player.resources.iron < ironCost) {
        return { ok: false, reason: tr('err_need_iron', { n: ironCost }) };
      }
    }

    const { x: wx, y: wy } = snapBuildingPos(typeId, rawX, rawY);
    const world = sim.world;
    const r = def.radius;
    if (wx - r < 2 || wy - r < 2 || wx + r > world.width - 2 || wy + r > world.height - 2) {
      return { ok: false, reason: tr('err_out_bounds') };
    }

    // Check exact footprint tiles under building (for 2x2 non-base: exactly 4 tiles)
    const minX = Math.floor(wx - r);
    const maxX = Math.ceil(wx + r) - 1;
    const minY = Math.floor(wy - r);
    const maxY = Math.ceil(wy + r) - 1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (x < 0 || y < 0 || x >= world.width || y >= world.height) continue;
        const t = world.terrain[y * world.width + x];
        if (t === TERRAIN.MOUNTAIN || t === TERRAIN.RIVER || t === TERRAIN.SWAMP_WATER) {
          return { ok: false, reason: tr('err_blocked_terrain') };
        }
        if (world.goldTileIndex && world.goldTileIndex[y * world.width + x] >= 0) {
          const gm = world.goldMines[world.goldTileIndex[y * world.width + x]];
          if (gm && gm.goldRemaining > 0) {
            return { ok: false, reason: tr('err_blocked_gold') };
          }
        }
      }
    }

    // Check AABB overlap with existing buildings (and reserved relocate destinations)
    for (const b of sim.buildings) {
      if (opts.ignoreBuildingId && b.id === opts.ignoreBuildingId) continue;
      const overlapX = Math.abs(b.x - wx) < b.radius + r - 0.05;
      const overlapY = Math.abs(b.y - wy) < b.radius + r - 0.05;
      if (overlapX && overlapY) {
        return { ok: false, reason: tr('err_overlap') };
      }
      if (b.relocateTarget) {
        const roX = Math.abs(b.relocateTarget.x - wx) < b.radius + r - 0.05;
        const roY = Math.abs(b.relocateTarget.y - wy) < b.radius + r - 0.05;
        if (roX && roY) {
          return { ok: false, reason: tr('err_overlap') };
        }
      }
    }

    // Archer Tower proximity rule: first tower within 10 tiles of Base, subsequent towers within 15 tiles of another tower
    if (typeId === 'archer_tower') {
      const prox = checkArcherTowerProximity(sim, slot, wx, wy, opts.ignoreBuildingId);
      if (!prox.ok) {
        return { ok: false, reason: prox.reason };
      }
    }

    if (!opts.skipVillagerCheck && !def.noVillagerNeeded && !findAvailableBuilderVillager(sim, slot, wx, wy)) {
      return { ok: false, reason: tr('err_no_villager') };
    }

    return { ok: true, reason: '', x: wx, y: wy };
  }

  function placeBuilding(sim, slot, typeId, rawX, rawY) {
    const check = canPlaceBuilding(sim, slot, typeId, rawX, rawY);
    if (!check.ok) return { ok: false, reason: check.reason };

    const wx = check.x;
    const wy = check.y;
    const def = getBuildingDef(typeId);
    const noVillager = Boolean(def && def.noVillagerNeeded);
    const builder = noVillager ? null : findAvailableBuilderVillager(sim, slot, wx, wy);
    if (!noVillager && !builder) return { ok: false, reason: tr('err_no_villager') };

    const player = getPlayerBySlot(sim, slot);
    const woodCost = def.woodCost || 0;
    const ironCost = def.ironCost || 0;
    player.resources.wood -= woodCost;
    player.resources.iron -= ironCost;

    // Clear trees/bushes only under the exact building footprint
    clearBuildingFootprint(sim, wx, wy, def.radius);

    const isCastleWallSpot =
      def.id === 'wall' && isSiegeDefender(sim, slot) && isSiegeCastleWallTile(sim, wx, wy);
    const effectiveMaxHp = isCastleWallSpot ? SIEGE_CASTLE_WALL_HP : def.maxHp;
    const startHp = noVillager
      ? Math.max(20, Math.round(effectiveMaxHp * (isCastleWallSpot ? 0.25 : 0.2)))
      : Math.max(20, Math.round(effectiveMaxHp * 0.15));
    const baseBuildDur = isCastleWallSpot
      ? SIEGE_CASTLE_WALL_REBUILD_TIME
      : sim.isTutorial && !noVillager
      ? 2.5
      : def.buildDuration || (noVillager ? WALL_CONSTRUCTION_TIME : BUILDING_CONSTRUCTION_TIME);
    const buildDur = isRevolutionBoss(sim, slot) ? REVOLUTION_BOSS_BUILD_TIME : baseBuildDur;
    const building = {
      id: `b${sim.nextBuildingId++}`,
      type: def.id,
      ownerSlot: slot,
      x: wx,
      y: wy,
      radius: def.radius,
      hp: startHp,
      maxHp: effectiveMaxHp,
      targetHp: effectiveMaxHp,
      isSiegeCastleWall: isCastleWallSpot,
      spawnQueue: 0,
      spawnTimer: 0,
      attackCooldownTimer: 0,
      facing: 1,
      underConstruction: true,
      selfConstructing: noVillager,
      buildProgress: 0,
      buildDuration: buildDur,
      builderUnitId: builder ? builder.id : null,
      repairerUnitId: null,
      relocating: false,
      relocateTarget: null,
      wasRelocated: false,
    };
    sim.buildings.push(building);

    if (noVillager) {
      if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
        window.AOE_AUDIO.play('click', { gain: 0.72 });
      }
      return { ok: true, building, builderId: null };
    }

    // Dispatch highest-priority villager (idle -> miner -> farmer -> other) & remember previous task
    saveVillagerPrevTask(builder);
    builder.assignedTask = null;
    builder.targetBuildingId = null;
    builder.targetTile = null;
    builder.moveDest = null;
    builder.buildTargetId = building.id;
    builder.workTimer = 0;
    builder.gatherTimer = 0;
    builder.paused = false;
    builder.state = 'moving_to_build';
    if (sim.selectedUnitId === builder.id) sim.selectedUnitId = null;

    sim.floatingTexts.push({
      x: wx,
      y: wy - def.radius - 0.5,
      text: tr('ft_building_started', { name: bName(def.id, def.name) }),
      color: '#f2d586',
      age: 0,
      duration: 1.5,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('click', { gain: 0.85 });
    }

    return { ok: true, building, builderId: builder.id };
  }

  function commandRepairBuilding(sim, slot, buildingId) {
    const b = getBuildingById(sim, buildingId);
    if (!b || b.ownerSlot !== slot) return { ok: false, reason: 'Invalid building' };
    if (b.relocating && !b.underConstruction) return { ok: false, reason: tr('err_building_busy') };

    // Case A: Resume an abandoned unfinished building
    if (b.underConstruction) {
      if (b.builderUnitId) {
        const cur = getUnitById(sim, b.builderUnitId);
        if (cur && cur.hp > 0 && cur.buildTargetId === b.id) {
          return { ok: true, alreadyActive: true };
        }
        b.builderUnitId = null;
      }
      const builder = findAvailableBuilderVillager(sim, slot, b.x, b.y);
      if (!builder) return { ok: false, reason: tr('err_no_villager') };
      saveVillagerPrevTask(builder);
      builder.assignedTask = null;
      builder.targetBuildingId = null;
      builder.targetTile = null;
      builder.moveDest = null;
      builder.buildTargetId = b.id;
      builder.workTimer = 0;
      builder.paused = false;
      builder.state = 'moving_to_build';
      b.builderUnitId = builder.id;
      if (sim.selectedUnitId === builder.id) sim.selectedUnitId = null;
      return { ok: true, builderId: builder.id };
    }

    // Case B: Repair a damaged completed building (10 HP/sec)
    if (b.hp >= b.maxHp) return { ok: false, reason: tr('err_full_hp') };
    if (b.repairerUnitId) {
      const cur = getUnitById(sim, b.repairerUnitId);
      if (cur && cur.hp > 0 && cur.buildTargetId === b.id && (cur.state === 'moving_to_repair' || cur.state === 'repairing')) {
        return { ok: true, alreadyActive: true };
      }
      b.repairerUnitId = null;
    }

    const repairer = findAvailableBuilderVillager(sim, slot, b.x, b.y);
    if (!repairer) return { ok: false, reason: tr('err_no_villager') };

    saveVillagerPrevTask(repairer);
    repairer.assignedTask = null;
    repairer.targetBuildingId = null;
    repairer.targetTile = null;
    repairer.moveDest = null;
    repairer.buildTargetId = b.id;
    repairer.workTimer = 0;
    repairer.paused = false;
    repairer.state = 'moving_to_repair';
    b.repairerUnitId = repairer.id;
    if (sim.selectedUnitId === repairer.id) sim.selectedUnitId = null;

    sim.floatingTexts.push({
      x: b.x,
      y: b.y - b.radius - 0.45,
      text: tr('ft_repair_dispatched'),
      color: '#9ae6b4',
      age: 0,
      duration: 1.4,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('command', { gain: 0.78 });
    }
    return { ok: true, builderId: repairer.id };
  }

  function commandMoveBuilding(sim, slot, buildingId, rawX, rawY) {
    const b = getBuildingById(sim, buildingId);
    if (!b || b.ownerSlot !== slot) return { ok: false, reason: 'Invalid building' };
    if (b.type === 'base') return { ok: false, reason: tr('err_base_immovable') };
    if (b.underConstruction || b.relocating) return { ok: false, reason: tr('err_building_busy') };

    const check = canPlaceBuilding(sim, slot, b.type, rawX, rawY, {
      ignoreBuildingId: b.id,
      skipCostCheck: true,
      skipVillagerCheck: true,
    });
    if (!check.ok) return { ok: false, reason: check.reason };

    const mover = findAvailableBuilderVillager(sim, slot, b.x, b.y);
    if (!mover) return { ok: false, reason: tr('err_no_villager') };

    // Release any villager currently working/training/repairing this building cleanly
    refundBaseSpawnOrdersForTarget(sim, b.id);
    for (const u of sim.units) {
      if (u.id === mover.id || u.type !== 'villager') continue;
      if (u.targetBuildingId === b.id) {
        refundPendingTraining(sim, u);
        u.targetBuildingId = null;
        u.assignedTask = null;
        u.state = 'idle';
      }
      if (u.buildTargetId === b.id) {
        resumeVillagerPrevTask(sim, u);
      }
    }
    b.repairerUnitId = null;
    b.spawnQueue = 0;
    b.spawnTimer = 0;

    b.relocating = true;
    b.relocateTarget = { x: check.x, y: check.y };
    b.builderUnitId = mover.id;

    saveVillagerPrevTask(mover);
    mover.assignedTask = null;
    mover.targetBuildingId = null;
    mover.targetTile = null;
    mover.moveDest = null;
    mover.buildTargetId = b.id;
    mover.workTimer = 0;
    mover.paused = false;
    mover.state = 'moving_to_dismantle';
    if (sim.selectedUnitId === mover.id) sim.selectedUnitId = null;

    sim.floatingTexts.push({
      x: check.x,
      y: check.y - b.radius - 0.45,
      text: tr('ft_move_dispatched'),
      color: '#90cdf4',
      age: 0,
      duration: 1.5,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('command', { gain: 0.8 });
    }
    return { ok: true, x: check.x, y: check.y, builderId: mover.id };
  }

  function queueVillagerAtBase(sim, baseId) {
    const base = getBuildingById(sim, baseId);
    if (!base || base.type !== 'base') return { ok: false, reason: 'Not a base' };
    if (base.underConstruction || base.relocating) return { ok: false, reason: tr('err_building_busy') };

    const slot = base.ownerSlot;
    const pop = getPlayerPopulation(sim, slot);
    const pending = getPendingVillagerSpawns(sim, slot) + getPendingCavalryPopIncrease(sim, slot);
    const cap = getPlayerPopCap(sim, slot);

    if (pop + pending + 1 > cap) {
      return { ok: false, reason: `Population cap reached (${cap})` };
    }

    base.spawnQueue += 1;
    if (!Array.isArray(base.spawnOrders)) base.spawnOrders = [];
    base.spawnOrders.push(null);
    return { ok: true };
  }

  function getBuildingTrainTasks(sim, building) {
    if (!sim || !building) return [];
    const soc = getPlayerSocietyId(sim, building.ownerSlot);
    const out = [];
    for (const [taskKey, cfg] of Object.entries(TRAIN_TASK_MAP)) {
      if (cfg.buildingType !== building.type) continue;
      if (cfg.societyId && cfg.societyId !== soc) continue;
      if (cfg.forbiddenSocieties && cfg.forbiddenSocieties.includes(soc)) continue;
      out.push({ taskKey, cfg, def: UNIT_TYPES[cfg.unitType] });
    }
    return out;
  }

  /**
   * Direct training from a military/gold_mine building:
   * Summons a new villager from the nearest completed Base and dispatches them
   * automatically to train as the selected troop at this building.
   * No per-unit-type cap exists — limited only by Empire Population Cap & resources.
   */
  function queueBuildingTrain(sim, slot, buildingId, taskKey) {
    const b = getBuildingById(sim, buildingId);
    if (!b || b.ownerSlot !== slot) return { ok: false, reason: 'Invalid building' };
    if (b.underConstruction || b.relocating) return { ok: false, reason: tr('err_building_busy') };

    const cfg = TRAIN_TASK_MAP[taskKey];
    if (!cfg || cfg.buildingType !== b.type) return { ok: false, reason: 'Invalid train task' };

    const soc = getPlayerSocietyId(sim, slot);
    if (cfg.societyId && cfg.societyId !== soc) return { ok: false, reason: 'Not available for your society' };
    if (cfg.forbiddenSocieties && cfg.forbiddenSocieties.includes(soc)) {
      return { ok: false, reason: 'Not available for your society' };
    }

    const base = findNearestOwnedBuilding(sim, slot, 'base', b.x, b.y);
    if (!base) return { ok: false, reason: tr('err_need_base') };

    if (isWorkBuildingOccupied(sim, b.id, null)) {
      return { ok: false, reason: 'Station busy (1 villager at a time)' };
    }

    const targetDef = UNIT_TYPES[cfg.unitType];
    const pop = getPlayerPopulation(sim, slot);
    const pending = getPendingVillagerSpawns(sim, slot) + getPendingTrainPopIncrease(sim, slot, null);
    const cap = getPlayerPopCap(sim, slot);
    if (pop + pending + targetDef.popCost > cap) {
      return { ok: false, reason: `Population cap reached (${cap})` };
    }

    const player = getPlayerBySlot(sim, slot);
    if (!player) return { ok: false, reason: 'Missing player' };
    const reqIron = targetDef.ironCost || 0;
    const reqGold = getUnitTrainGoldCost(sim, slot, cfg.unitType);
    if (player.resources.iron < reqIron) return { ok: false, reason: tr('err_need_iron', { n: reqIron }) };
    if (player.resources.gold < reqGold) return { ok: false, reason: tr('err_need_gold', { n: reqGold }) };

    player.resources.iron -= reqIron;
    player.resources.gold -= reqGold;

    if (!Array.isArray(base.spawnOrders)) base.spawnOrders = [];
    while (base.spawnOrders.length < (base.spawnQueue || 0)) {
      base.spawnOrders.push(null);
    }
    base.spawnQueue = (base.spawnQueue || 0) + 1;
    base.spawnOrders.push({
      task: taskKey,
      targetBuildingId: b.id,
      ironPaid: reqIron,
      goldPaid: reqGold,
      popCost: targetDef.popCost,
    });

    sim.floatingTexts.push({
      x: b.x,
      y: b.y - b.radius - 0.5,
      text: tr('ft_recruit_summoned', { name: uName(cfg.unitType, cfg.unitType === 'archer' && soc === 'mongolia', targetDef.name) }),
      color: '#f2d586',
      age: 0,
      duration: 1.6,
    });
    if (window.AOE_AUDIO && slot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('click', { gain: 0.85 });
    }
    return { ok: true, baseId: base.id };
  }

  function tileHasResource(world, tx, ty, kind) {
    if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return false;
    const idx = ty * world.width + tx;
    return kind === 'chop' ? world.trees[idx] > 0 : world.bushes[idx] > 0;
  }

  function findNearestResource(sim, fromX, fromY, kind, maxRadius, excludeUnitId) {
    const world = sim.world;
    const { width, height } = world;
    const arr = kind === 'chop' ? world.trees : world.bushes;

    const claimed = new Set();
    for (const u of sim.units) {
      if (u.id !== excludeUnitId && u.targetTile && u.assignedTask === kind) {
        claimed.add(u.targetTile.ty * width + u.targetTile.tx);
      }
    }

    const minX = Math.max(0, Math.floor(fromX - maxRadius));
    const maxX = Math.min(width - 1, Math.ceil(fromX + maxRadius));
    const minY = Math.max(0, Math.floor(fromY - maxRadius));
    const maxY = Math.min(height - 1, Math.ceil(fromY + maxRadius));
    const r2 = maxRadius * maxRadius;

    const hasWalls = Boolean(sim._wallTileMap && sim._wallTileMap.size > 0);
    let bestUnclaimed = null;
    let bestUnclaimedScore = Infinity;
    let bestAny = null;
    let bestAnyScore = Infinity;

    for (let y = minY; y <= maxY; y++) {
      const dy = y + 0.5 - fromY;
      const dy2 = dy * dy;
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        const idx = row + x;
        if (arr[idx] === 0) continue;
        const dx = x + 0.5 - fromX;
        const d2 = dx * dx + dy2;
        if (d2 > r2) continue;

        let score = Math.sqrt(d2);
        // If walls exist (e.g. Siege Citadel), prefer trees/berries reachable without detouring all the way around a wall
        if (hasWalls && score < bestUnclaimedScore) {
          if (!hasClearWallLOS(sim, world, fromX, fromY, x + 0.5, y + 0.5, WALL_UNIT_RADIUS)) {
            score += 26;
          }
        }

        if (score < bestAnyScore) {
          bestAnyScore = score;
          bestAny = { tx: x, ty: y };
        }
        if (!claimed.has(idx) && score < bestUnclaimedScore) {
          bestUnclaimedScore = score;
          bestUnclaimed = { tx: x, ty: y };
        }
      }
    }

    return bestUnclaimed || bestAny;
  }

  function hasNearbyResource(sim, unit, kind) {
    if (findNearestResource(sim, unit.x, unit.y, kind, RESOURCE_SEARCH_RADIUS, unit.id)) {
      return true;
    }
    const base = findNearestOwnedBuilding(sim, unit.ownerSlot, 'base', unit.x, unit.y);
    if (base && findNearestResource(sim, base.x, base.y, kind, RESOURCE_SEARCH_RADIUS, unit.id)) {
      return true;
    }
    return false;
  }

  function getGoldMineById(sim, id) {
    if (!sim || !sim.world || !sim.world.goldMines || !id) return null;
    for (let i = 0; i < sim.world.goldMines.length; i++) {
      if (sim.world.goldMines[i].id === id) return sim.world.goldMines[i];
    }
    return null;
  }

  function findNearestGoldMine(sim, fromX, fromY) {
    const mines = sim && sim.world && sim.world.goldMines;
    if (!mines || mines.length === 0) return null;
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < mines.length; i++) {
      const gm = mines[i];
      if (!gm || gm.goldRemaining <= 0) continue;
      const d2 = (gm.x - fromX) ** 2 + (gm.y - fromY) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = gm;
      }
    }
    return best;
  }

  function hasActiveGoldMine(sim) {
    const mines = sim && sim.world && sim.world.goldMines;
    if (!mines) return false;
    for (let i = 0; i < mines.length; i++) {
      if (mines[i] && mines[i].goldRemaining > 0) return true;
    }
    return false;
  }

  function findNearestGoldDropoff(sim, slot, fromX, fromY) {
    let best = null;
    let bestD2 = Infinity;
    for (const b of sim.buildings) {
      if (b.ownerSlot !== slot || b.underConstruction || b.relocating) continue;
      if (b.type !== 'base' && b.type !== 'gold_mine') continue;
      const d2 = (b.x - fromX) ** 2 + (b.y - fromY) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = b;
      }
    }
    return best;
  }

  function clearGoldMineTiles(sim, gm) {
    if (!sim || !sim.world || !gm) return;
    const { width, goldTileIndex } = sim.world;
    if (!goldTileIndex) return;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const tx = gm.tx + dx;
        const ty = gm.ty + dy;
        const idx = ty * width + tx;
        if (goldTileIndex[idx] === gm.index) {
          goldTileIndex[idx] = -1;
          markTileDirty(sim, tx, ty);
        }
      }
    }
  }

  function selectUnit(sim, unitId) {
    if (sim.selectedUnitId && sim.selectedUnitId !== unitId) {
      const prev = getUnitById(sim, sim.selectedUnitId);
      if (prev && isWorkerType(prev.type)) prev.paused = false;
    }
    sim.selectedBuildingId = null;
    sim.selectedSquadUnitIds = [];
    sim.activeSquadSlot = null;

    const u = getUnitById(sim, unitId);
    if (!u) {
      sim.selectedUnitId = null;
      return null;
    }
    sim.selectedUnitId = u.id;
    // Local player's villagers & miners pause what they are doing until the player clicks off
    if (isWorkerType(u.type) && u.ownerSlot === sim.localSlot) {
      u.paused = true;
    }
    return u;
  }

  function selectBuilding(sim, buildingId) {
    deselectAll(sim);
    const b = getBuildingById(sim, buildingId);
    if (!b) return null;
    sim.selectedBuildingId = b.id;
    return b;
  }

  function deselectAll(sim) {
    if (sim.selectedUnitId) {
      const u = getUnitById(sim, sim.selectedUnitId);
      if (u && isWorkerType(u.type)) {
        u.paused = false;
      }
    }
    sim.selectedUnitId = null;
    sim.selectedBuildingId = null;
    sim.selectedSquadUnitIds = [];
    sim.activeSquadSlot = null;
  }

  // --- Squad / Control Group Management (1..10, max 10 units) ---
  function pruneSquads(sim) {
    const localSlot = sim.localSlot || 1;
    const aliveOwned = new Set(
      sim.units.filter((u) => u.hp > 0 && u.ownerSlot === localSlot).map((u) => u.id)
    );
    for (const key of Object.keys(sim.squads)) {
      sim.squads[key] = sim.squads[key].filter((id) => aliveOwned.has(id));
      if (sim.squads[key].length === 0) {
        delete sim.squads[key];
      }
    }
    if (sim.selectedSquadUnitIds.length > 0) {
      sim.selectedSquadUnitIds = sim.selectedSquadUnitIds.filter((id) => aliveOwned.has(id));
      if (sim.selectedSquadUnitIds.length === 0) {
        sim.activeSquadSlot = null;
      }
    }
  }

  function selectUnitsInBox(sim, minX, minY, maxX, maxY, ownerSlot) {
    deselectAll(sim);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const inside = sim.units
      .filter(
        (u) =>
          u.hp > 0 &&
          u.ownerSlot === ownerSlot &&
          u.x >= minX &&
          u.x <= maxX &&
          u.y >= minY &&
          u.y <= maxY
      )
      .sort((a, b) => Math.hypot(a.x - centerX, a.y - centerY) - Math.hypot(b.x - centerX, b.y - centerY))
      .slice(0, MAX_SQUAD_SIZE);

    if (inside.length === 0) return [];
    sim.selectedSquadUnitIds = inside.map((u) => u.id);
    sim.activeSquadSlot = null;
    return inside;
  }

  function selectSameTypeSquad(sim, anchorUnitId, ownerSlot) {
    const anchor = getUnitById(sim, anchorUnitId);
    if (!anchor || anchor.hp <= 0 || anchor.ownerSlot !== ownerSlot) return [];
    const targetType = anchor.type;
    const ax = anchor.x;
    const ay = anchor.y;

    pruneSquads(sim);
    const squadedIds = new Set();
    if (sim.squads) {
      for (const ids of Object.values(sim.squads)) {
        if (Array.isArray(ids)) {
          for (let i = 0; i < ids.length; i++) squadedIds.add(ids[i]);
        }
      }
    }
    const anchorIsUnsquaded = !squadedIds.has(anchorUnitId);

    deselectAll(sim);

    const candidates = sim.units.filter(
      (u) => u.hp > 0 && u.ownerSlot === ownerSlot && u.type === targetType
    );
    const unsquaded = candidates.filter((u) => !squadedIds.has(u.id));
    // If double-clicking an unsquaded unit, group only unsquaded same-type units so existing squads stay intact
    const pool = anchorIsUnsquaded && unsquaded.length > 0 ? unsquaded : candidates;

    const sameType = pool
      .sort((a, b) => {
        if (a.id === anchorUnitId) return -1;
        if (b.id === anchorUnitId) return 1;
        const aIn = squadedIds.has(a.id) ? 1 : 0;
        const bIn = squadedIds.has(b.id) ? 1 : 0;
        if (aIn !== bIn) return aIn - bIn;
        return Math.hypot(a.x - ax, a.y - ay) - Math.hypot(b.x - ax, b.y - ay);
      })
      .slice(0, MAX_SQUAD_SIZE);

    if (sameType.length === 0) return [];
    sim.selectedSquadUnitIds = sameType.map((u) => u.id);
    sim.activeSquadSlot = null;
    return sameType;
  }

  function assignSquad(sim, slotNumber) {
    if (slotNumber < 1 || slotNumber > 10) return false;
    pruneSquads(sim);
    const localSlot = sim.localSlot || 1;
    let ids = sim.selectedSquadUnitIds.slice(0, MAX_SQUAD_SIZE);
    if (ids.length === 0 && sim.selectedUnitId) {
      const u = getUnitById(sim, sim.selectedUnitId);
      if (u && u.ownerSlot === localSlot) {
        if (isWorkerType(u.type)) u.paused = false;
        ids = [u.id];
        sim.selectedUnitId = null;
      }
    }
    if (ids.length === 0) return false;
    sim.squads[slotNumber] = ids;
    sim.selectedSquadUnitIds = ids.slice();
    sim.activeSquadSlot = slotNumber;
    return true;
  }

  function recallSquad(sim, slotNumber) {
    pruneSquads(sim);
    const ids = sim.squads[slotNumber];
    if (!ids || ids.length === 0) return false;
    deselectAll(sim);
    sim.selectedSquadUnitIds = ids.slice();
    sim.activeSquadSlot = slotNumber;
    return true;
  }

  function disbandSquad(sim, slotNumber) {
    const slot = slotNumber || sim.activeSquadSlot;
    if (!slot || !sim.squads[slot]) return false;
    delete sim.squads[slot];
    if (sim.activeSquadSlot === slot) {
      sim.selectedSquadUnitIds = [];
      sim.activeSquadSlot = null;
    }
    return true;
  }

  function getUnitSquadNumber(sim, unitId) {
    for (let n = 1; n <= 10; n++) {
      if (sim.squads[n] && sim.squads[n].includes(unitId)) return n;
    }
    return null;
  }

  function commandUnitsMoveFormation(sim, ownerSlot, ids, wx, wy, mode = 'go') {
    if (!ids || ids.length === 0) return false;
    if (isImpassable(sim.world, wx, wy)) return false;

    const cols = Math.ceil(Math.sqrt(ids.length));
    const rows = Math.ceil(ids.length / cols);
    const spacing = 1.2;

    let movedAny = false;
    ids.forEach((id, i) => {
      const u = getUnitById(sim, id);
      if (!u || u.ownerSlot !== ownerSlot) return;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const offsetX = (col - (cols - 1) / 2) * spacing;
      const offsetY = (row - (rows - 1) / 2) * spacing;
      let destX = Math.max(0.5, Math.min(sim.world.width - 0.5, wx + offsetX));
      let destY = Math.max(0.5, Math.min(sim.world.height - 0.5, wy + offsetY));
      if (isImpassable(sim.world, destX, destY)) {
        destX = wx;
        destY = wy;
      }

      if (u.type === 'villager') {
        if (commandVillagerMove(sim, u.id, destX, destY)) movedAny = true;
      } else if (u.type === 'miner') {
        if (commandMinerMove(sim, u.id, destX, destY)) movedAny = true;
      } else {
        if (commandUnitMove(sim, u.id, destX, destY, mode)) movedAny = true;
      }
    });

    return movedAny;
  }

  function commandSquadMove(sim, wx, wy, mode = 'go') {
    pruneSquads(sim);
    return commandUnitsMoveFormation(sim, sim.localSlot || 1, sim.selectedSquadUnitIds, wx, wy, mode);
  }

  function stopSquad(sim) {
    pruneSquads(sim);
    const localSlot = sim.localSlot || 1;
    for (const id of sim.selectedSquadUnitIds) {
      const u = getUnitById(sim, id);
      if (!u || u.ownerSlot !== localSlot) continue;
      if (u.type === 'villager') {
        assignVillagerTask(sim, u.id, 'stop');
      } else if (u.type === 'miner') {
        assignMinerTask(sim, u.id, 'stop');
      } else {
        stopMilitaryUnit(sim, u.id);
      }
    }
  }

  function refundPendingTraining(sim, unit) {
    const p = getPlayerBySlot(sim, unit.ownerSlot);
    if (unit.trainIronPaid > 0) {
      if (p) p.resources.iron += unit.trainIronPaid;
      unit.trainIronPaid = 0;
    }
    if (unit.trainGoldPaid > 0) {
      if (p) p.resources.gold += unit.trainGoldPaid;
      unit.trainGoldPaid = 0;
    }
  }

  function assignVillagerTask(sim, unitId, task) {
    const v = getUnitById(sim, unitId);
    if (!v || v.type !== 'villager') return { ok: false, reason: 'Invalid villager' };
    const player = getPlayerBySlot(sim, v.ownerSlot);
    if (!player) return { ok: false, reason: 'Missing player' };

    if (task === 'stop') {
      refundPendingTraining(sim, v);
      clearVillagerBuilderRole(sim, v);
      v.assignedTask = null;
      v.targetTile = null;
      v.targetBuildingId = null;
      v.gatherTimer = 0;
      v.workTimer = 0;
      v.trainTimer = 0;
      v.trainDuration = 0;
      v.state = v.carrying ? 'returning' : 'idle';
      v.paused = false;
      if (sim.selectedUnitId === v.id) sim.selectedUnitId = null;
      return { ok: true };
    }

    if (task === 'chop' || task === 'berries') {
      const base = findNearestOwnedBuilding(sim, v.ownerSlot, 'base', v.x, v.y);
      const target =
        findNearestResource(sim, v.x, v.y, task, RESOURCE_SEARCH_RADIUS, v.id) ||
        (base ? findNearestResource(sim, base.x, base.y, task, RESOURCE_SEARCH_RADIUS, v.id) : null);
      if (!target) return { ok: false, reason: 'None nearby' };

      refundPendingTraining(sim, v);
      clearVillagerBuilderRole(sim, v);
      v.assignedTask = task;
      v.targetBuildingId = null;
      v.workTimer = 0;
      v.trainTimer = 0;
      v.paused = false;
      if (sim.selectedUnitId === v.id) sim.selectedUnitId = null;

      if (v.carrying) {
        v.state = 'returning';
        v.targetTile = null;
      } else {
        v.targetTile = target;
        v.gatherTimer = 0;
        v.state = 'moving_to_resource';
      }
      return { ok: true };
    }

    if (task === 'farm' || task === 'mine') {
      const owned = getOwnedBuildings(sim, v.ownerSlot, task);
      if (owned.length === 0) return { ok: false, reason: `Build a ${task} first` };
      // Enforce strictly 1 villager per Farm or Mine
      const building = findNearestAvailableWorkBuilding(sim, v.ownerSlot, task, v.x, v.y, v.id);
      if (!building) {
        return { ok: false, reason: `All ${task}s occupied (1 villager max)` };
      }

      refundPendingTraining(sim, v);
      clearVillagerBuilderRole(sim, v);
      v.assignedTask = task;
      v.targetTile = null;
      v.targetBuildingId = building.id;
      v.workTimer = 0;
      v.gatherTimer = 0;
      v.trainTimer = 0;
      v.paused = false;
      v.state = 'moving_to_building';
      if (sim.selectedUnitId === v.id) sim.selectedUnitId = null;
      return { ok: true };
    }

    // Military training tasks (standard + society-exclusive)
    const cfg = TRAIN_TASK_MAP[task];
    if (cfg) {
      const soc = getPlayerSocietyId(sim, v.ownerSlot);
      if (cfg.societyId && cfg.societyId !== soc) {
        return { ok: false, reason: 'Not available for your society' };
      }
      if (cfg.forbiddenSocieties && cfg.forbiddenSocieties.includes(soc)) {
        return { ok: false, reason: 'Not available for your society' };
      }

      const owned = getOwnedBuildings(sim, v.ownerSlot, cfg.buildingType);
      if (owned.length === 0) return { ok: false, reason: 'Required building not built' };

      // Enforce strictly 1 villager training per military station at a time
      const building = findNearestAvailableWorkBuilding(sim, v.ownerSlot, cfg.buildingType, v.x, v.y, v.id);
      if (!building) {
        return { ok: false, reason: 'Station busy (1 villager at a time)' };
      }

      const targetDef = UNIT_TYPES[cfg.unitType];
      // Check net pop cap for multi-pop units (Cavalry/Knight/Spartan +1, Chariot +2, Elephant +4)
      const netPopGain = targetDef.popCost - v.popCost;
      if (netPopGain > 0) {
        const pop = getPlayerPopulation(sim, v.ownerSlot);
        const pending =
          getPendingVillagerSpawns(sim, v.ownerSlot) +
          getPendingTrainPopIncrease(sim, v.ownerSlot, v.id);
        const cap = getPlayerPopCap(sim, v.ownerSlot);
        if (pop + pending + netPopGain > cap) {
          return { ok: false, reason: `Need ${netPopGain} more pop space (build Hut)` };
        }
      }

      // Refund any previously queued training iron/gold before checking/deducting new cost
      refundPendingTraining(sim, v);
      const reqIron = targetDef.ironCost || 0;
      const reqGold = getUnitTrainGoldCost(sim, v.ownerSlot, cfg.unitType);
      if (player.resources.iron < reqIron) {
        return { ok: false, reason: tr('err_need_iron', { n: reqIron }) };
      }
      if (player.resources.gold < reqGold) {
        return { ok: false, reason: tr('err_need_gold', { n: reqGold }) };
      }

      player.resources.iron -= reqIron;
      player.resources.gold -= reqGold;
      clearVillagerBuilderRole(sim, v);
      v.trainIronPaid = reqIron;
      v.trainGoldPaid = reqGold;
      v.assignedTask = task;
      v.targetTile = null;
      v.targetBuildingId = building.id;
      v.trainTimer = 0;
      v.trainDuration = getUnitTrainTime(sim, v.ownerSlot, targetDef.trainTime);
      v.gatherTimer = 0;
      v.workTimer = 0;
      v.carrying = null;
      v.paused = false;
      v.state = 'moving_to_building';
      if (sim.selectedUnitId === v.id) sim.selectedUnitId = null;
      return { ok: true };
    }

    return { ok: false, reason: 'Unknown task' };
  }

  // Villager explicit Go-to-location command
  function commandVillagerMove(sim, unitId, wx, wy) {
    const v = getUnitById(sim, unitId);
    if (!v || v.type !== 'villager') return false;
    if (isImpassable(sim.world, wx, wy)) return false;

    refundPendingTraining(sim, v);
    clearVillagerBuilderRole(sim, v);
    v.assignedTask = null;
    v.targetTile = null;
    v.targetBuildingId = null;
    v.gatherTimer = 0;
    v.workTimer = 0;
    v.trainTimer = 0;
    v.trainDuration = 0;
    v.moveDest = {
      x: Math.max(0.5, Math.min(sim.world.width - 0.5, wx)),
      y: Math.max(0.5, Math.min(sim.world.height - 0.5, wy)),
    };
    v.state = 'moving';
    v.paused = false;
    if (sim.selectedUnitId === v.id) sim.selectedUnitId = null;
    return true;
  }

  // Miner task & explicit Go-to-location commands
  function assignMinerTask(sim, unitId, task) {
    const m = getUnitById(sim, unitId);
    if (!m || m.type !== 'miner') return { ok: false, reason: 'Invalid miner' };

    if (task === 'stop') {
      m.assignedTask = null;
      m.targetGoldMineId = null;
      m.moveDest = null;
      m.gatherTimer = 0;
      m.state = m.carrying ? 'returning_gold' : 'idle';
      m.paused = false;
      if (sim.selectedUnitId === m.id) sim.selectedUnitId = null;
      return { ok: true };
    }

    if (task === 'mine_gold') {
      const gm = findNearestGoldMine(sim, m.x, m.y);
      if (!gm) return { ok: false, reason: tr('no_gold_left') };
      m.assignedTask = 'mine_gold';
      m.targetGoldMineId = gm.id;
      m.moveDest = null;
      m.gatherTimer = 0;
      m.paused = false;
      m.state = m.carrying ? 'returning_gold' : 'moving_to_gold';
      if (sim.selectedUnitId === m.id) sim.selectedUnitId = null;
      return { ok: true };
    }

    return { ok: false, reason: 'Unknown task' };
  }

  function commandMinerMove(sim, unitId, wx, wy) {
    const m = getUnitById(sim, unitId);
    if (!m || m.type !== 'miner') return false;
    if (isImpassable(sim.world, wx, wy)) return false;

    m.assignedTask = null;
    m.targetGoldMineId = null;
    m.gatherTimer = 0;
    m.moveDest = {
      x: Math.max(0.5, Math.min(sim.world.width - 0.5, wx)),
      y: Math.max(0.5, Math.min(sim.world.height - 0.5, wy)),
    };
    m.state = 'moving';
    m.paused = false;
    if (sim.selectedUnitId === m.id) sim.selectedUnitId = null;
    return true;
  }

  // Military unit orders
  // mode === 'go': Move toward destination, attacking any enemy troop, villager, or building seen along the way
  // mode === 'attack': Ignore all enemies along the way until reaching the destination
  function commandUnitMove(sim, unitId, wx, wy, mode = 'go') {
    const u = getUnitById(sim, unitId);
    if (!u || isWorkerType(u.type)) return false;
    if (isImpassable(sim.world, wx, wy)) return false;
    u.moveDest = {
      x: Math.max(0.5, Math.min(sim.world.width - 0.5, wx)),
      y: Math.max(0.5, Math.min(sim.world.height - 0.5, wy)),
    };
    u.moveMode = mode === 'attack' ? 'attack' : 'go';
    u.attackTargetUnitId = null;
    u.attackTargetBuildingId = null;
    u.state = 'moving';
    return true;
  }

  function commandUnitAttackUnit(sim, unitId, targetUnitId) {
    const u = getUnitById(sim, unitId);
    const t = getUnitById(sim, targetUnitId);
    if (!u || !t || isWorkerType(u.type) || arePlayersAllied(sim, u.ownerSlot, t.ownerSlot)) return false;
    u.attackTargetUnitId = t.id;
    u.attackTargetBuildingId = null;
    u.moveDest = null;
    u.state = 'attacking';
    return true;
  }

  function commandUnitAttackBuilding(sim, unitId, targetBuildingId) {
    const u = getUnitById(sim, unitId);
    const b = getBuildingById(sim, targetBuildingId);
    if (!u || !b || isWorkerType(u.type) || arePlayersAllied(sim, u.ownerSlot, b.ownerSlot)) return false;
    u.attackTargetBuildingId = b.id;
    u.attackTargetUnitId = null;
    u.moveDest = null;
    u.state = 'attacking';
    return true;
  }

  function commandUnitAttackNearestEnemy(sim, unitId) {
    const u = getUnitById(sim, unitId);
    if (!u || isWorkerType(u.type)) return false;
    const nearest = findNearestEnemyTarget(sim, u.ownerSlot, u.x, u.y, Infinity);
    if (!nearest) return false;
    if (nearest.kind === 'unit') {
      return commandUnitAttackUnit(sim, unitId, nearest.target.id);
    }
    return commandUnitAttackBuilding(sim, unitId, nearest.target.id);
  }

  function stopMilitaryUnit(sim, unitId) {
    const u = getUnitById(sim, unitId);
    if (!u || isWorkerType(u.type)) return false;
    u.moveDest = null;
    u.attackTargetUnitId = null;
    u.attackTargetBuildingId = null;
    u.state = 'idle';
    return true;
  }

  function findNearestEnemyTarget(sim, mySlot, x, y, maxRange) {
    let best = null;
    let bestDist = maxRange;

    if (sim._unitGrid && Number.isFinite(maxRange) && maxRange <= 16) {
      const minCx = Math.max(0, ((x - maxRange) / SPATIAL_CELL) | 0);
      const maxCx = ((x + maxRange) / SPATIAL_CELL) | 0;
      const minCy = Math.max(0, ((y - maxRange) / SPATIAL_CELL) | 0);
      const maxCy = ((y + maxRange) / SPATIAL_CELL) | 0;
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const cell = sim._unitGrid.get((cy << 10) | cx);
          if (!cell) continue;
          for (let i = 0; i < cell.length; i++) {
            const u = cell[i];
            if (u.hp <= 0 || arePlayersAllied(sim, mySlot, u.ownerSlot)) continue;
            const d = Math.hypot(u.x - x, u.y - y);
            if (d < bestDist) {
              bestDist = d;
              best = { kind: 'unit', target: u };
            }
          }
        }
      }
    } else {
      for (const u of sim.units) {
        if (u.hp <= 0 || arePlayersAllied(sim, mySlot, u.ownerSlot)) continue;
        const d = Math.hypot(u.x - x, u.y - y);
        if (d < bestDist) {
          bestDist = d;
          best = { kind: 'unit', target: u };
        }
      }
    }

    if (sim._bldgGrid && Number.isFinite(maxRange) && maxRange <= 16) {
      const bPad = maxRange + 2.5;
      const minCx = Math.max(0, ((x - bPad) / SPATIAL_CELL) | 0);
      const maxCx = ((x + bPad) / SPATIAL_CELL) | 0;
      const minCy = Math.max(0, ((y - bPad) / SPATIAL_CELL) | 0);
      const maxCy = ((y + bPad) / SPATIAL_CELL) | 0;
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const cell = sim._bldgGrid.get((cy << 10) | cx);
          if (!cell) continue;
          for (let i = 0; i < cell.length; i++) {
            const b = cell[i];
            if (b.hp <= 0 || arePlayersAllied(sim, mySlot, b.ownerSlot)) continue;
            const d = Math.max(0, Math.hypot(b.x - x, b.y - y) - b.radius);
            if (d < bestDist) {
              bestDist = d;
              best = { kind: 'building', target: b };
            }
          }
        }
      }
    } else {
      for (const b of sim.buildings) {
        if (b.hp <= 0 || arePlayersAllied(sim, mySlot, b.ownerSlot)) continue;
        // Measure from building edge so large Bases/structures within aggro sight are seen immediately
        const d = Math.max(0, Math.hypot(b.x - x, b.y - y) - b.radius);
        if (d < bestDist) {
          bestDist = d;
          best = { kind: 'building', target: b };
        }
      }
    }

    return best;
  }

  function findUnitAtWorldPos(sim, wx, wy, ownerSlot, hitRadius = 1.25) {
    let best = null;
    let bestDist = hitRadius;
    for (const u of sim.units) {
      if (ownerSlot && u.ownerSlot !== ownerSlot) continue;
      const bonus = u.type === 'cavalry' ? 0.35 : 0;
      const d = Math.hypot(u.x - wx, u.y - wy);
      if (d <= bestDist + bonus) {
        bestDist = d;
        best = u;
      }
    }
    return best;
  }

  function findEnemyUnitAtWorldPos(sim, wx, wy, mySlot, hitRadius = 1.35) {
    let best = null;
    let bestDist = hitRadius;
    for (const u of sim.units) {
      if (arePlayersAllied(sim, mySlot, u.ownerSlot)) continue;
      const d = Math.hypot(u.x - wx, u.y - wy);
      if (d <= bestDist) {
        bestDist = d;
        best = u;
      }
    }
    return best;
  }

  function findBuildingAtWorldPos(sim, wx, wy, ownerSlot) {
    for (const b of sim.buildings) {
      if (ownerSlot && b.ownerSlot !== ownerSlot) continue;
      if (Math.hypot(b.x - wx, b.y - wy) <= b.radius + 0.35) {
        return b;
      }
    }
    return null;
  }

  function findEnemyBuildingAtWorldPos(sim, wx, wy, mySlot) {
    for (const b of sim.buildings) {
      if (arePlayersAllied(sim, mySlot, b.ownerSlot)) continue;
      if (Math.hypot(b.x - wx, b.y - wy) <= b.radius + 0.45) {
        return b;
      }
    }
    return null;
  }

  function getSpeedMultiplier(world, tx, ty, nextTx, nextTy, societyId) {
    const gx = Math.max(0, Math.min(world.width - 1, Math.floor(tx)));
    const gy = Math.max(0, Math.min(world.height - 1, Math.floor(ty)));
    const idx = gy * world.width + gx;
    const t = world.terrain[idx];

    let mult = 1.0;
    const ignoreWaterSlow = societyId === 'england';
    switch (t) {
      case TERRAIN.MOUNTAIN:
        return 0;
      case TERRAIN.HILL:
        mult = 0.72;
        break;
      case TERRAIN.RIVER:
        mult = ignoreWaterSlow ? 1.0 : 0.42;
        break;
      case TERRAIN.SWAMP_WATER:
        mult = ignoreWaterSlow ? 1.0 : 0.48;
        break;
      case TERRAIN.SWAMP_MARSH:
        mult = ignoreWaterSlow ? 1.0 : 0.7;
        break;
      default:
        mult = 1.0;
        break;
    }

    // Climbing from a lower altitude to a higher altitude slows movement down
    if (typeof nextTx === 'number' && typeof nextTy === 'number') {
      const ngx = Math.max(0, Math.min(world.width - 1, Math.floor(nextTx)));
      const ngy = Math.max(0, Math.min(world.height - 1, Math.floor(nextTy)));
      const curElev = world.elevation[idx];
      const aheadElev = world.elevation[ngy * world.width + ngx];
      if (aheadElev > curElev) {
        const climb = aheadElev - curElev;
        mult *= climb >= 2 ? 0.45 : 0.58;
      }
    }

    return mult;
  }

  function getTowerEffectiveRange(world, b) {
    const def = getBuildingDef(b.type);
    let r = def && def.range ? def.range : 5.0;
    const gx = Math.max(0, Math.min(world.width - 1, Math.floor(b.x)));
    const gy = Math.max(0, Math.min(world.height - 1, Math.floor(b.y)));
    const idx = gy * world.width + gx;
    if (world.terrain[idx] === TERRAIN.HILL) {
      r += Math.max(1, world.elevation[idx] - 2);
    }
    return r;
  }

  function getEffectiveRange(world, u) {
    const def = UNIT_TYPES[u.type];
    let r = def.range + getUnitLevelBonus(u.type, u.level || 1).range;
    if (u.type === 'archer') {
      const gx = Math.max(0, Math.min(world.width - 1, Math.floor(u.x)));
      const gy = Math.max(0, Math.min(world.height - 1, Math.floor(u.y)));
      const idx = gy * world.width + gx;
      if (world.terrain[idx] === TERRAIN.HILL) {
        r += Math.max(1, world.elevation[idx] - 2);
      }
    }
    return r;
  }

  function isImpassable(world, x, y) {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= world.width || gy >= world.height) return true;
    return world.terrain[gy * world.width + gx] === TERRAIN.MOUNTAIN;
  }

  const WALL_UNIT_RADIUS = 0.21;

  function findBlockingWallAt(sim, x, y, unitRadius = WALL_UNIT_RADIUS) {
    if (!sim) return null;
    if (sim._wallTileMap) {
      if (sim._wallTileMap.size === 0) return null;
      const w = sim.world.width;
      const h = sim.world.height;
      const minX = Math.max(0, Math.floor(x - 0.5 - unitRadius));
      const maxX = Math.min(w - 1, Math.floor(x + 0.5 + unitRadius));
      const minY = Math.max(0, Math.floor(y - 0.5 - unitRadius));
      const maxY = Math.min(h - 1, Math.floor(y + 0.5 + unitRadius));
      for (let ty = minY; ty <= maxY; ty++) {
        const row = ty * w;
        for (let tx = minX; tx <= maxX; tx++) {
          const b = sim._wallTileMap.get(row + tx);
          if (!b || b.hp <= 0) continue;
          if (Math.abs(b.x - x) < b.radius + unitRadius && Math.abs(b.y - y) < b.radius + unitRadius) {
            return b;
          }
        }
      }
      return null;
    }
    for (let i = 0; i < sim.buildings.length; i++) {
      const b = sim.buildings[i];
      if (b.type !== 'wall' || b.hp <= 0) continue;
      if (Math.abs(b.x - x) < b.radius + unitRadius && Math.abs(b.y - y) < b.radius + unitRadius) {
        return b;
      }
    }
    return null;
  }

  function isTileBlockedForPath(sim, world, tx, ty) {
    if (tx < 1 || ty < 1 || tx >= world.width - 1 || ty >= world.height - 1) return true;
    const idx = ty * world.width + tx;
    if (world.terrain[idx] === TERRAIN.MOUNTAIN) return true;
    if (sim._wallTileMap && sim._wallTileMap.has(idx)) return true;
    return false;
  }

  function isMountainNear(world, x, y, r = 0.22) {
    if (isImpassable(world, x, y)) return true;
    if (r <= 0) return false;
    return (
      isImpassable(world, x - r, y - r) ||
      isImpassable(world, x + r, y - r) ||
      isImpassable(world, x - r, y + r) ||
      isImpassable(world, x + r, y + r)
    );
  }

  function hasClearWallLOS(sim, world, x0, y0, x1, y1, clearance = 0.25) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.05) return true;
    const hasWalls = Boolean(sim._wallTileMap && sim._wallTileMap.size > 0);
    const mClear = Math.min(0.22, clearance);
    const steps = Math.max(2, Math.ceil(dist / 0.32));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const sx = x0 + dx * t;
      const sy = y0 + dy * t;
      if (isMountainNear(world, sx, sy, mClear)) return false;
      if (hasWalls && findBlockingWallAt(sim, sx, sy, clearance)) return false;
    }
    return true;
  }

  const ASTAR_DIRS = [
    [1, 0, 1.0],
    [-1, 0, 1.0],
    [0, 1, 1.0],
    [0, -1, 1.0],
    [1, 1, 1.4142],
    [1, -1, 1.4142],
    [-1, 1, 1.4142],
    [-1, -1, 1.4142],
  ];

  function ensureAstarScratch(sim, world) {
    const total = world.width * world.height;
    if (!sim._astar || sim._astar.total !== total) {
      sim._astar = {
        total,
        stamp: new Uint32Array(total),
        closed: new Uint32Array(total),
        gScore: new Float32Array(total),
        cameFrom: new Int32Array(total),
        heapNode: new Int32Array(16384),
        heapF: new Float32Array(16384),
        gen: 1,
      };
    }
    sim._astar.gen = (sim._astar.gen + 1) >>> 0;
    if (sim._astar.gen === 0) {
      sim._astar.stamp.fill(0);
      sim._astar.closed.fill(0);
      sim._astar.gen = 1;
    }
    return sim._astar;
  }

  function ensureCoarseNav(sim, world) {
    const cw = Math.ceil(world.width / 4);
    const ch = Math.ceil(world.height / 4);
    const total = cw * ch;
    if (!sim._coarseNav || sim._coarseNav.worldRef !== world || sim._coarseNav.total !== total) {
      const tileX = new Int16Array(total);
      const tileY = new Int16Array(total);
      tileX.fill(-1);
      tileY.fill(-1);
      const w = world.width;
      const h = world.height;
      const terrain = world.terrain;

      for (let cy = 0; cy < ch; cy++) {
        const y0 = Math.max(1, cy * 4);
        const y1 = Math.min(h - 2, cy * 4 + 3);
        for (let cx = 0; cx < cw; cx++) {
          const x0 = Math.max(1, cx * 4);
          const x1 = Math.min(w - 2, cx * 4 + 3);
          const midX = (x0 + x1) * 0.5;
          const midY = (y0 + y1) * 0.5;
          let passCount = 0;
          let bestX = -1;
          let bestY = -1;
          let bestScore = -1e9;
          for (let ty = y0; ty <= y1; ty++) {
            const row = ty * w;
            for (let tx = x0; tx <= x1; tx++) {
              if (terrain[row + tx] === TERRAIN.MOUNTAIN) continue;
              passCount++;
              // Prefer tiles with open cardinal neighbors (center of mountain corridors)
              let openNbrs = 0;
              if (terrain[row + tx - 1] !== TERRAIN.MOUNTAIN) openNbrs++;
              if (terrain[row + tx + 1] !== TERRAIN.MOUNTAIN) openNbrs++;
              if (terrain[row - w + tx] !== TERRAIN.MOUNTAIN) openNbrs++;
              if (terrain[row + w + tx] !== TERRAIN.MOUNTAIN) openNbrs++;
              const score = openNbrs * 4 - (Math.abs(tx - midX) + Math.abs(ty - midY));
              if (score > bestScore) {
                bestScore = score;
                bestX = tx;
                bestY = ty;
              }
            }
          }
          if (passCount >= 2 && bestX >= 0) {
            const cIdx = cy * cw + cx;
            tileX[cIdx] = bestX;
            tileY[cIdx] = bestY;
          }
        }
      }

      sim._coarseNav = {
        worldRef: world,
        cw,
        ch,
        total,
        tileX,
        tileY,
        stamp: new Uint32Array(total),
        closed: new Uint32Array(total),
        gScore: new Float32Array(total),
        cameFrom: new Int32Array(total),
        heapNode: new Int32Array(8192),
        heapF: new Float32Array(8192),
        gen: 1,
      };
    }
    sim._coarseNav.gen = (sim._coarseNav.gen + 1) >>> 0;
    if (sim._coarseNav.gen === 0) {
      sim._coarseNav.stamp.fill(0);
      sim._coarseNav.closed.fill(0);
      sim._coarseNav.gen = 1;
    }
    return sim._coarseNav;
  }

  /**
   * Global 4x4 coarse-grid A* fallback so villagers & troops effortlessly route around
   * huge mountain peaks and multi-mountain ranges across the entire 440x440 map.
   */
  function findCoarseMountainPath(sim, world, u, destX, destY) {
    const cn = ensureCoarseNav(sim, world);
    const { cw, ch, tileX, tileY, stamp, closed, gScore, cameFrom, heapNode, heapF, gen } = cn;
    const findNearestPassableCell = (wx, wy) => {
      const bcx = Math.max(0, Math.min(cw - 1, Math.floor(wx / 4)));
      const bcy = Math.max(0, Math.min(ch - 1, Math.floor(wy / 4)));
      if (tileX[bcy * cw + bcx] >= 0) return { cx: bcx, cy: bcy };
      let bestCx = -1;
      let bestCy = -1;
      let bestD2 = Infinity;
      for (let rad = 1; rad <= 3 && bestCx < 0; rad++) {
        for (let oy = -rad; oy <= rad; oy++) {
          for (let ox = -rad; ox <= rad; ox++) {
            const nx = bcx + ox;
            const ny = bcy + oy;
            if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
            const cIdx = ny * cw + nx;
            if (tileX[cIdx] < 0) continue;
            const d2 = (tileX[cIdx] + 0.5 - wx) ** 2 + (tileY[cIdx] + 0.5 - wy) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestCx = nx;
              bestCy = ny;
            }
          }
        }
      }
      return bestCx >= 0 ? { cx: bestCx, cy: bestCy } : null;
    };

    const startCell = findNearestPassableCell(u.x, u.y);
    const goalCell = findNearestPassableCell(destX, destY);
    if (!startCell || !goalCell) return { reached: false, waypoints: [] };

    const startIdx = startCell.cy * cw + startCell.cx;
    const goalIdx = goalCell.cy * cw + goalCell.cx;
    if (startIdx === goalIdx) {
      return isImpassable(world, destX, destY)
        ? { reached: false, waypoints: [] }
        : { reached: true, waypoints: [{ x: destX, y: destY }] };
    }

    let heapSize = 0;
    const heapPush = (node, f) => {
      if (heapSize >= heapNode.length) return;
      let i = heapSize++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapNode[i] = heapNode[p];
        heapF[i] = heapF[p];
        i = p;
      }
      heapNode[i] = node;
      heapF[i] = f;
    };
    const heapPop = () => {
      const top = heapNode[0];
      heapSize--;
      if (heapSize > 0) {
        const lastN = heapNode[heapSize];
        const lastF = heapF[heapSize];
        let i = 0;
        const half = heapSize >> 1;
        while (i < half) {
          let c = (i << 1) + 1;
          const r = c + 1;
          if (r < heapSize && heapF[r] < heapF[c]) c = r;
          if (lastF <= heapF[c]) break;
          heapNode[i] = heapNode[c];
          heapF[i] = heapF[c];
          i = c;
        }
        heapNode[i] = lastN;
        heapF[i] = lastF;
      }
      return top;
    };
    const octile = (x, y) => {
      const adx = Math.abs(x - goalCell.cx);
      const ady = Math.abs(y - goalCell.cy);
      return adx > ady ? adx + 0.4142 * ady : ady + 0.4142 * adx;
    };

    stamp[startIdx] = gen;
    gScore[startIdx] = 0;
    cameFrom[startIdx] = -1;
    const startH = octile(startCell.cx, startCell.cy);
    heapPush(startIdx, startH);

    let bestNode = startIdx;
    let bestH = startH;
    let reached = false;
    let expanded = 0;
    const MAX_COARSE = 3600;

    while (heapSize > 0 && expanded < MAX_COARSE) {
      const cur = heapPop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      expanded++;
      if (cur === goalIdx) {
        reached = true;
        bestNode = cur;
        break;
      }
      const cx = cur % cw;
      const cy = (cur / cw) | 0;
      const cg = gScore[cur];
      for (let d = 0; d < 8; d++) {
        const dir = ASTAR_DIRS[d];
        const nx = cx + dir[0];
        const ny = cy + dir[1];
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const nIdx = ny * cw + nx;
        if (closed[nIdx] === gen || tileX[nIdx] < 0) continue;
        if (dir[0] !== 0 && dir[1] !== 0) {
          if (tileX[cy * cw + (cx + dir[0])] < 0 || tileX[(cy + dir[1]) * cw + cx] < 0) continue;
        }
        const ng = cg + dir[2];
        if (stamp[nIdx] !== gen || ng < gScore[nIdx]) {
          stamp[nIdx] = gen;
          gScore[nIdx] = ng;
          cameFrom[nIdx] = cur;
          const nh = octile(nx, ny);
          if (nh < bestH) {
            bestH = nh;
            bestNode = nIdx;
          }
          heapPush(nIdx, ng + nh * 1.15);
        }
      }
    }

    const endNode = reached ? goalIdx : bestNode;
    if (endNode === startIdx) return { reached: false, waypoints: [] };

    const raw = [];
    let curr = endNode;
    let guard = 0;
    while (curr !== -1 && curr !== startIdx && guard++ < 512) {
      raw.push({ x: tileX[curr] + 0.5, y: tileY[curr] + 0.5 });
      curr = cameFrom[curr];
    }
    raw.reverse();
    if (reached && !isImpassable(world, destX, destY) && !findBlockingWallAt(sim, destX, destY, WALL_UNIT_RADIUS)) {
      raw.push({ x: destX, y: destY });
    }

    // String-pull coarse waypoints for smooth arcs around mountains
    const smooth = [];
    let anchorX = u.x;
    let anchorY = u.y;
    let idx = 0;
    while (idx < raw.length) {
      let farthest = idx;
      const limit = Math.min(raw.length - 1, idx + 14);
      for (let j = limit; j > idx; j--) {
        if (hasClearWallLOS(sim, world, anchorX, anchorY, raw[j].x, raw[j].y, 0.24)) {
          farthest = j;
          break;
        }
      }
      smooth.push(raw[farthest]);
      anchorX = raw[farthest].x;
      anchorY = raw[farthest].y;
      idx = farthest + 1;
    }

    return { reached, waypoints: smooth };
  }

  /**
   * Bounded 8-directional Grid A* pathfinder around Walls & Mountains with strict
   * no-corner-cutting and line-of-sight string pulling so villagers & troops never get stuck.
   */
  function findWallDetourPath(sim, world, u, destX, destY) {
    const w = world.width;
    const h = world.height;
    const hasWalls = Boolean(sim._wallTileMap && sim._wallTileMap.size > 0);
    const sx = Math.max(1, Math.min(w - 2, Math.floor(u.x)));
    const sy = Math.max(1, Math.min(h - 2, Math.floor(u.y)));

    // When routing around walls over a long distance (e.g. exiting/entering a Siege citadel toward a far Base),
    // clamp the local A* horizon to ~36 tiles so fine A* ALWAYS reaches the open side of the nearest gate/opening
    // instead of exhausting expansions far away and falling back to a dead-end tile pressed against the wall!
    const fullDist = Math.hypot(destX - u.x, destY - u.y);
    let targetX = destX;
    let targetY = destY;
    let isHorizonClamped = false;
    if (hasWalls && fullDist > 44) {
      const ratio = 36 / fullDist;
      targetX = Math.max(2, Math.min(w - 3, u.x + (destX - u.x) * ratio));
      targetY = Math.max(2, Math.min(h - 3, u.y + (destY - u.y) * ratio));
      isHorizonClamped = true;
    }

    let gx = Math.max(1, Math.min(w - 2, Math.floor(targetX)));
    let gy = Math.max(1, Math.min(h - 2, Math.floor(targetY)));

    // If destination tile itself is inside a wall or mountain, aim for the nearest open tile around it
    let destWasBlocked = false;
    let destEnemyWall = null;
    if (isTileBlockedForPath(sim, world, gx, gy)) {
      destWasBlocked = true;
      if (sim._wallTileMap) {
        const dw = sim._wallTileMap.get(gy * w + gx);
        if (dw && dw.hp > 0 && arePlayersEnemies(sim, u.ownerSlot, dw.ownerSlot)) {
          destEnemyWall = dw;
        }
      }
      let bestGx = -1;
      let bestGy = -1;
      let bestD2 = Infinity;
      const maxSearchRad = isHorizonClamped ? 8 : 3;
      for (let rad = 1; rad <= maxSearchRad && bestGx < 0; rad++) {
        for (let oy = -rad; oy <= rad; oy++) {
          for (let ox = -rad; ox <= rad; ox++) {
            if (Math.abs(ox) !== rad && Math.abs(oy) !== rad) continue;
            const nx = gx + ox;
            const ny = gy + oy;
            if (isTileBlockedForPath(sim, world, nx, ny)) continue;
            const d2 = (nx + 0.5 - destX) ** 2 + (ny + 0.5 - destY) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestGx = nx;
              bestGy = ny;
            }
          }
        }
      }
      if (bestGx < 0) {
        if (isHorizonClamped) {
          // Horizon point landed inside a massive mountain — fall back to full unclamped destination
          isHorizonClamped = false;
          targetX = destX;
          targetY = destY;
          gx = Math.max(1, Math.min(w - 2, Math.floor(destX)));
          gy = Math.max(1, Math.min(h - 2, Math.floor(destY)));
          if (isTileBlockedForPath(sim, world, gx, gy)) {
            return { reached: false, sealed: false, waypoints: [], closestEnemyWall: destEnemyWall };
          }
        } else {
          return { reached: false, sealed: true, waypoints: [], closestEnemyWall: destEnemyWall };
        }
      } else {
        gx = bestGx;
        gy = bestGy;
      }
    }

    const startIdx = sy * w + sx;
    const goalIdx = gy * w + gx;
    if (startIdx === goalIdx) {
      return destWasBlocked
        ? { reached: false, sealed: !isHorizonClamped, waypoints: [], closestEnemyWall: destEnemyWall }
        : { reached: true, sealed: false, waypoints: [{ x: targetX, y: targetY }], closestEnemyWall: null };
    }

    const pad = 62;
    const minX = Math.max(1, Math.min(sx, gx) - pad);
    const maxX = Math.min(w - 2, Math.max(sx, gx) + pad);
    const minY = Math.max(1, Math.min(sy, gy) - pad);
    const maxY = Math.min(h - 2, Math.max(sy, gy) + pad);

    const a = ensureAstarScratch(sim, world);
    const gen = a.gen;
    const stamp = a.stamp;
    const closed = a.closed;
    const gScore = a.gScore;
    const cameFrom = a.cameFrom;
    const heapNode = a.heapNode;
    const heapF = a.heapF;
    let heapSize = 0;

    const heapPush = (node, f) => {
      if (heapSize >= heapNode.length) return;
      let i = heapSize++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapNode[i] = heapNode[p];
        heapF[i] = heapF[p];
        i = p;
      }
      heapNode[i] = node;
      heapF[i] = f;
    };

    const heapPop = () => {
      const top = heapNode[0];
      heapSize--;
      if (heapSize > 0) {
        const lastN = heapNode[heapSize];
        const lastF = heapF[heapSize];
        let i = 0;
        const half = heapSize >> 1;
        while (i < half) {
          let c = (i << 1) + 1;
          const r = c + 1;
          if (r < heapSize && heapF[r] < heapF[c]) c = r;
          if (lastF <= heapF[c]) break;
          heapNode[i] = heapNode[c];
          heapF[i] = heapF[c];
          i = c;
        }
        heapNode[i] = lastN;
        heapF[i] = lastF;
      }
      return top;
    };

    const octile = (x, y) => {
      const adx = Math.abs(x - gx);
      const ady = Math.abs(y - gy);
      return adx > ady ? adx + 0.4142 * ady : ady + 0.4142 * adx;
    };

    stamp[startIdx] = gen;
    gScore[startIdx] = 0;
    cameFrom[startIdx] = -1;
    const startH = octile(sx, sy);
    heapPush(startIdx, startH);

    let bestNode = startIdx;
    let bestH = startH;
    let reached = false;
    let expanded = 0;
    const MAX_EXPAND = hasWalls ? 6500 : 4200;
    let closestEnemyWall = null;
    let closestEnemyWallD2 = Infinity;
    let touchedAnyWall = false;

    while (heapSize > 0 && expanded < MAX_EXPAND) {
      const cur = heapPop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      expanded++;

      if (cur === goalIdx) {
        reached = true;
        bestNode = cur;
        break;
      }

      const cx = cur % w;
      const cy = (cur / w) | 0;
      const cg = gScore[cur];

      for (let d = 0; d < 8; d++) {
        const dir = ASTAR_DIRS[d];
        const nx = cx + dir[0];
        const ny = cy + dir[1];
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        const nIdx = ny * w + nx;
        if (closed[nIdx] === gen) continue;

        if (isTileBlockedForPath(sim, world, nx, ny)) {
          if (sim._wallTileMap) {
            const wb = sim._wallTileMap.get(nIdx);
            if (wb && wb.hp > 0) {
              touchedAnyWall = true;
              if (arePlayersEnemies(sim, u.ownerSlot, wb.ownerSlot)) {
                const wd2 = (wb.x - destX) ** 2 + (wb.y - destY) ** 2;
                if (wd2 < closestEnemyWallD2) {
                  closestEnemyWallD2 = wd2;
                  closestEnemyWall = wb;
                }
              }
            }
          }
          continue;
        }

        // Strict no-corner-cutting on diagonal steps so units never clip wall/mountain corners
        if (dir[0] !== 0 && dir[1] !== 0) {
          if (isTileBlockedForPath(sim, world, cx + dir[0], cy) || isTileBlockedForPath(sim, world, cx, cy + dir[1])) {
            continue;
          }
        }

        const ng = cg + dir[2];
        if (stamp[nIdx] !== gen || ng < gScore[nIdx]) {
          stamp[nIdx] = gen;
          gScore[nIdx] = ng;
          cameFrom[nIdx] = cur;
          const nh = octile(nx, ny);
          if (nh < bestH) {
            bestH = nh;
            bestNode = nIdx;
          }
          heapPush(nIdx, ng + nh * 1.18);
        }
      }
    }

    // Tier 2 Fallback: ONLY for pure-mountain detours (never override a wall-blocked route with wall-blind coarse grid!)
    const budgetLimited = !reached && expanded >= MAX_EXPAND;
    if (!reached && !touchedAnyWall && (budgetLimited || expanded > 60)) {
      const coarseRes = findCoarseMountainPath(sim, world, u, destX, destY);
      if (coarseRes.reached && coarseRes.waypoints.length > 0) {
        return { reached: true, sealed: false, waypoints: coarseRes.waypoints, closestEnemyWall };
      }
    }

    const trulySealed = !reached && !budgetLimited;
    const endNode = reached ? goalIdx : bestNode;
    if (endNode === startIdx) {
      return { reached, sealed: trulySealed, waypoints: [], closestEnemyWall };
    }

    // Reconstruct raw tile-center path
    const raw = [];
    let curr = endNode;
    let guard = 0;
    while (curr !== -1 && curr !== startIdx && guard++ < 1024) {
      const tx = curr % w;
      const ty = (curr / w) | 0;
      raw.push({ x: tx + 0.5, y: ty + 0.5 });
      curr = cameFrom[curr];
    }
    raw.reverse();

    // Replace final center with exact destination if reachable, un-clamped, and clear of both mountains and walls
    if (
      reached &&
      !isHorizonClamped &&
      raw.length > 0 &&
      !isImpassable(world, destX, destY) &&
      !findBlockingWallAt(sim, destX, destY, WALL_UNIT_RADIUS)
    ) {
      raw[raw.length - 1] = { x: destX, y: destY };
    }

    // Line-of-sight string pulling: wider 0.34 clearance keeps waypoints safely away from wall corners & gate posts!
    const smooth = [];
    let anchorX = u.x;
    let anchorY = u.y;
    let idx = 0;
    while (idx < raw.length) {
      let farthest = idx;
      const limit = Math.min(raw.length - 1, idx + 14);
      for (let j = limit; j > idx; j--) {
        if (hasClearWallLOS(sim, world, anchorX, anchorY, raw[j].x, raw[j].y, 0.34)) {
          farthest = j;
          break;
        }
      }
      smooth.push(raw[farthest]);
      anchorX = raw[farthest].x;
      anchorY = raw[farthest].y;
      idx = farthest + 1;
    }

    return { reached, sealed: trulySealed, waypoints: smooth, closestEnemyWall };
  }

  function moveUnitToward(sim, world, u, destX, destY, dt) {
    const dx = destX - u.x;
    const dy = destY - u.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.001) {
      u._wallPath = null;
      u._wallPathSealed = false;
      return true;
    }

    const hasWalls = Boolean(sim._wallTileMap && sim._wallTileMap.size > 0);
    let targetX = destX;
    let targetY = destY;

    // Unified A* obstacle pathfinding around BOTH Mountains AND Walls!
    // Invalidate cached detour if walls changed or destination moved meaningfully
    if (
      u._wallPath &&
      ((hasWalls && u._wallPathRev !== sim._wallRevision) ||
        Math.hypot(destX - u._wallPathDestX, destY - u._wallPathDestY) > 1.5)
    ) {
      u._wallPath = null;
      u._wallPathSealed = false;
    }

    // Advance completed waypoints along the cached obstacle detour
    if (u._wallPath && u._wallPath.length > 0) {
      while (
        u._wallPath.length > 0 &&
        Math.hypot(u._wallPath[0].x - u.x, u._wallPath[0].y - u.y) <= 0.45
      ) {
        u._wallPath.shift();
      }
      // If final destination is now in direct unobstructed line-of-sight (with safe gate clearance), drop remaining detour
      if (
        u._wallPath.length > 0 &&
        !u._wallPathSealed &&
        dist <= 20 &&
        hasClearWallLOS(sim, world, u.x, u.y, destX, destY, 0.32)
      ) {
        u._wallPath = null;
      }
    }

    // Proactively detect walls up to 24 tiles ahead (and mountains up to 3.4 tiles ahead) so units immediately head
    // toward the nearest gate/opening instead of walking straight into a friendly/allied wall first!
    let wallImmediatelyAhead = false;
    if (!u._wallPath || u._wallPath.length === 0) {
      const directAngle = Math.atan2(dy, dx);
      const shortProbeDist = Math.min(dist, 3.2);
      const shortProbeX = u.x + Math.cos(directAngle) * shortProbeDist;
      const shortProbeY = u.y + Math.sin(directAngle) * shortProbeDist;
      let obstacleAhead = !hasClearWallLOS(sim, world, u.x, u.y, shortProbeX, shortProbeY, WALL_UNIT_RADIUS);
      wallImmediatelyAhead = hasWalls && obstacleAhead;

      if (!obstacleAhead && hasWalls && dist > 3.2) {
        const longProbeDist = Math.min(dist, 24);
        const longProbeX = u.x + Math.cos(directAngle) * longProbeDist;
        const longProbeY = u.y + Math.sin(directAngle) * longProbeDist;
        // Fast coarse scan along the segment to catch walls before running into them
        const lSteps = Math.max(4, Math.ceil((longProbeDist - 3.0) / 0.72));
        for (let s = 1; s <= lSteps; s++) {
          const frac = (3.0 + ((longProbeDist - 3.0) * s) / lSteps) / longProbeDist;
          const px = u.x + (longProbeX - u.x) * frac;
          const py = u.y + (longProbeY - u.y) * frac;
          if (findBlockingWallAt(sim, px, py, WALL_UNIT_RADIUS)) {
            obstacleAhead = true;
            break;
          }
        }
      }

      if (obstacleAhead && (u._wallPathCooldown || 0) <= sim.elapsed && (sim._astarBudget || 0) > 0) {
        sim._astarBudget--;
        const pathRes = findWallDetourPath(sim, world, u, destX, destY);
        u._wallPathRev = sim._wallRevision || 0;
        u._wallPathDestX = destX;
        u._wallPathDestY = destY;

        if (pathRes.reached && pathRes.waypoints.length > 0) {
          u._wallPath = pathRes.waypoints;
          u._wallPathSealed = false;
          u._wallPathCooldown = sim.elapsed + 0.14;
        } else {
          u._wallPathSealed = Boolean(pathRes.sealed);
          u._wallPathCooldown = sim.elapsed + 0.45;
          if (pathRes.sealed && !isWorkerType(u.type) && pathRes.closestEnemyWall) {
            // Sealed by enemy wall: if we have a partial approach path, march to it, else breach immediately
            if (pathRes.waypoints.length > 0) {
              u._wallPath = pathRes.waypoints;
            } else {
              u._blockedByWall = pathRes.closestEnemyWall;
              return false;
            }
          } else if (pathRes.waypoints.length > 0) {
            u._wallPath = pathRes.waypoints;
          } else if (u._wallPathSealed && u.state === 'moving') {
            // Completely walled-off friendly/allied enclosure with zero openings: stop cleanly instead of grinding
            u._wallPath = null;
            return true;
          }
        }
      }
    }

    if (u._wallPath && u._wallPath.length > 0) {
      targetX = u._wallPath[0].x;
      targetY = u._wallPath[0].y;
    } else if (u._wallPathSealed && u.state === 'moving') {
      return true;
    } else if (wallImmediatelyAhead && (u._wallPathCooldown || 0) <= sim.elapsed) {
      // Waiting 1 frame for A* budget while right in front of a wall: hold position instead of sliding into wall
      return false;
    }

    const tdx = targetX - u.x;
    const tdy = targetY - u.y;
    const tDist = Math.hypot(tdx, tdy);
    if (tDist < 0.001) return Math.hypot(destX - u.x, destY - u.y) <= 0.25;

    const baseSpeed = getUnitSpeed(sim, u);
    const soc = getPlayerSocietyId(sim, u.ownerSlot);
    const baseAngle = Math.atan2(tdy, tdx);
    // Look ~1 tile ahead along heading to detect climbing from lower to higher altitude
    const lookX = u.x + Math.cos(baseAngle) * Math.min(1.1, tDist);
    const lookY = u.y + Math.sin(baseAngle) * Math.min(1.1, tDist);
    const mult = getSpeedMultiplier(world, u.x, u.y, lookX, lookY, soc) || 0.55;
    const step = Math.min(tDist, baseSpeed * mult * dt);

    const curWall = hasWalls ? findBlockingWallAt(sim, u.x, u.y) : null;
    let hitEnemyWall = null;
    let movedAny = false;
    const steerOffsets = [0, 0.35, -0.35, 0.78, -0.78, 1.25, -1.25];
    for (const offset of steerOffsets) {
      const a = baseAngle + offset;
      const nx = Math.max(0.5, Math.min(world.width - 0.5, u.x + Math.cos(a) * step));
      const ny = Math.max(0.5, Math.min(world.height - 0.5, u.y + Math.sin(a) * step));
      if (isImpassable(world, nx, ny)) continue;
      const wallHit = hasWalls ? findBlockingWallAt(sim, nx, ny) : null;
      if (wallHit) {
        const escaping =
          curWall &&
          wallHit.id === curWall.id &&
          (nx - curWall.x) ** 2 + (ny - curWall.y) ** 2 > (u.x - curWall.x) ** 2 + (u.y - curWall.y) ** 2;
        if (!escaping) {
          if (!hitEnemyWall && arePlayersEnemies(sim, u.ownerSlot, wallHit.ownerSlot)) {
            hitEnemyWall = wallHit;
          }
          continue;
        }
      }
      const moved = Math.hypot(nx - u.x, ny - u.y);
      if (Math.abs(nx - u.x) > 0.002) u.facing = nx >= u.x ? 1 : -1;
      u.x = nx;
      u.y = ny;
      u.walkPhase = ((u.walkPhase || 0) + moved * 3.9) % (Math.PI * 2);
      if ((u.type === 'cavalry' || u.type === 'knight') && (u.level || 1) >= 3) {
        u._chargeDist = Math.min(6, (u._chargeDist || 0) + moved);
      }
      movedAny = true;
      break;
    }

    if (!movedAny) {
      // Force immediate A* replan on next tick if steering hit an unexpected mountain or wall corner
      u._wallPath = null;
      u._wallPathCooldown = 0;
    }

    u._blockedByWall = !movedAny ? hitEnemyWall : null;
    return Math.hypot(destX - u.x, destY - u.y) <= 0.22;
  }

  /**
   * Counter triangle & special unit bonus damage:
   * - Cavalry / Knight / Elephant Rider: +5 extra damage vs Melee Troops & Villagers
   * - Chariot: +6 extra damage vs Melee Troops, +2.5 vs Villagers
   * - Archers: +2.5 extra damage vs Cavalry, Knights, Chariots, and Elephant Riders
   * - Melee Troops & Spartans: +2.5 extra damage vs Archers
   */
  function getCounterBonusDamage(attackerType, targetUnitType) {
    if (attackerType === 'chariot') {
      if (targetUnitType === 'melee' || targetUnitType === 'spartan') return 6;
      if (isWorkerType(targetUnitType)) return 2.5;
    }
    if (
      (attackerType === 'cavalry' || attackerType === 'knight' || attackerType === 'elephant_rider') &&
      (targetUnitType === 'melee' || targetUnitType === 'spartan' || isWorkerType(targetUnitType))
    ) {
      return 2.5;
    }
    if (
      attackerType === 'archer' &&
      (targetUnitType === 'cavalry' ||
        targetUnitType === 'knight' ||
        targetUnitType === 'chariot' ||
        targetUnitType === 'elephant_rider')
    ) {
      return 2.5;
    }
    if (
      (attackerType === 'melee' || attackerType === 'spartan') &&
      targetUnitType === 'archer'
    ) {
      return 2.5;
    }
    return 0;
  }

  function applyDamageToUnit(sim, targetUnit, baseDamage, attacker, attackerTypeOverride, attackerSlotOverride, opts) {
    // Egyptian undead mummies stay alive at 1 HP for their full 2-second undead duration
    if (targetUnit.undead) return;

    const atkType = attackerTypeOverride || (attacker ? attacker.type : null);
    const atkSlot = attackerSlotOverride || (attacker ? attacker.ownerSlot : null);
    // Strict alliance safety: never deal friendly fire to teammates
    if (atkSlot && arePlayersAllied(sim, atkSlot, targetUnit.ownerSlot)) return;

    const bonus = atkType ? getCounterBonusDamage(atkType, targetUnit.type) : 0;
    let totalDmg = baseDamage + bonus;

    // Balanced Lv.3 Elite Doctrines (situational tactical edges, never auto-OP)
    const atkLevel = attacker ? (attacker.level || getUnitLevel(sim, atkSlot, atkType)) : (atkSlot && atkType ? getUnitLevel(sim, atkSlot, atkType) : 1);
    const tgtLevel = targetUnit.level || getUnitLevel(sim, targetUnit.ownerSlot, targetUnit.type);
    const isRangedHit = Boolean(opts && opts.isRanged);
    let isDoctrineCrit = false;

    // Lv.3 Archer Bodkin Volley: +1.0 anti-armor damage vs high-HP targets (maxHp >= 180)
    if (atkType === 'archer' && atkLevel >= 3 && targetUnit.maxHp >= 180) {
      totalDmg += 1.0;
      isDoctrineCrit = true;
    }
    // Lv.3 Cavalry Lance Charge (+3.5) & France Knight Plate Joust (+4.5) after moving >= 3 tiles (6s CD)
    if (
      attacker &&
      (atkType === 'cavalry' || atkType === 'knight') &&
      atkLevel >= 3 &&
      (attacker._chargeDist || 0) >= 3.0 &&
      (sim.elapsed - (attacker._lastChargeTime || -99)) >= 6.0
    ) {
      totalDmg += atkType === 'knight' ? 4.5 : 3.5;
      attacker._chargeDist = 0;
      attacker._lastChargeTime = sim.elapsed;
      isDoctrineCrit = true;
    }
    // Lv.3 Melee Shield Wall: -1.0 flat damage from arrows & archer towers (min 1)
    if (targetUnit.type === 'melee' && tgtLevel >= 3 && isRangedHit) {
      totalDmg = Math.max(1, totalDmg - 1.0);
    }
    // Lv.3 Spartan Hoplite Brace: -12% incoming damage when holding ground / attacking
    if (targetUnit.type === 'spartan' && tgtLevel >= 3 && (targetUnit.state === 'attacking' || targetUnit.state === 'idle')) {
      totalDmg = Math.max(1, Number((totalDmg * 0.88).toFixed(2)));
    }

    const applied = Math.min(Math.max(0, targetUnit.hp), totalDmg);
    targetUnit.hp -= totalDmg;
    targetUnit._lastCombatTime = sim.elapsed;
    if (attacker) attacker._lastCombatTime = sim.elapsed;
    if (atkSlot) {
      targetUnit._lastAttackerSlot = atkSlot;
      recordStat(sim, atkSlot, 'damageDealt', applied);
    }
    targetUnit.hitFlashTimer = 0.16;
    pushVisualEvent(sim, {
      kind: 'hit',
      x: targetUnit.x,
      y: targetUnit.y,
      isCrit: bonus > 0 || isDoctrineCrit,
      isRanged: isRangedHit,
    });

    // Lv.3 Rome Chariot Scythed Wheels: 2.5 minor splash damage to up to 2 adjacent enemy units within 1.6 tiles
    if (attacker && atkType === 'chariot' && atkLevel >= 3 && !opts?.isSplash) {
      let splashed = 0;
      for (let i = 0; i < sim.units.length && splashed < 2; i++) {
        const other = sim.units[i];
        if (other.id === targetUnit.id || other.hp <= 0 || other.undead) continue;
        if (arePlayersAllied(sim, atkSlot, other.ownerSlot)) continue;
        if (Math.hypot(other.x - targetUnit.x, other.y - targetUnit.y) <= 1.6) {
          other.hp -= 2.5;
          other._lastAttackerSlot = atkSlot;
          other._lastCombatTime = sim.elapsed;
          other.hitFlashTimer = 0.12;
          recordStat(sim, atkSlot, 'damageDealt', 2.5);
          splashed++;
        }
      }
    }

    // Persia Priest: mark enemy troop for 30s conversion window if it dies
    if (
      atkType === 'priest' &&
      atkSlot &&
      arePlayersEnemies(sim, atkSlot, targetUnit.ownerSlot) &&
      !isWorkerType(targetUnit.type) &&
      getPlayerSocietyId(sim, atkSlot) === 'persia'
    ) {
      if (!targetUnit.priestMarks) targetUnit.priestMarks = {};
      targetUnit.priestMarks[atkSlot] = sim.elapsed;
    }

    // Idle military units retaliate when struck by an enemy
    if (
      targetUnit.hp > 0 &&
      !isWorkerType(targetUnit.type) &&
      targetUnit.state === 'idle' &&
      attacker &&
      arePlayersEnemies(sim, attacker.ownerSlot, targetUnit.ownerSlot)
    ) {
      targetUnit.attackTargetUnitId = attacker.id;
      targetUnit.state = 'attacking';
    }
  }

  function applyDamageToBuilding(sim, targetBuilding, damage, attackerSlot) {
    const applied = Math.min(Math.max(0, targetBuilding.hp), damage);
    targetBuilding.hp -= damage;
    targetBuilding._lastCombatTime = sim.elapsed;
    if (attackerSlot) {
      targetBuilding._lastAttackerSlot = attackerSlot;
      recordStat(sim, attackerSlot, 'damageDealt', applied);
    }
    pushVisualEvent(sim, {
      kind: 'hit_building',
      x: targetBuilding.x,
      y: targetBuilding.y,
      radius: targetBuilding.radius,
    });
  }

  function performUpkeep(sim) {
    let changed = false;
    for (const p of sim.players) {
      if (p.eliminated) continue;
      const pop = getPlayerPopulation(sim, p.slot);
      if (pop <= 0) continue;

      const base = findNearestOwnedBuilding(sim, p.slot, 'base', sim.world.width / 2, sim.world.height / 2);
      const fx = base ? base.x : sim.world.spawnOrigin.tx;
      const fy = base ? base.y - 2.2 : sim.world.spawnOrigin.ty;

      // 1. Food Upkeep (1 Food per population; if insufficient BEFORE subtracting, lose half population)
      if (p.resources.food < pop) {
        const owned = sim.units.filter((u) => u.ownerSlot === p.slot && u.hp > 0);
        const toLose = Math.max(1, Math.ceil(owned.length / 2));
        for (let i = 0; i < toLose; i++) {
          const victim = owned[owned.length - 1 - i];
          if (victim) victim.hp = 0;
        }
        const remainingPop = owned
          .slice(0, Math.max(0, owned.length - toLose))
          .reduce((sum, u) => sum + u.popCost, 0);
        p.resources.food = Math.max(0, p.resources.food - remainingPop);

        if (p.slot === 1) {
          sim.floatingTexts.push({
            x: fx,
            y: fy,
            text: tr('ft_starvation'),
            color: '#ff6b6b',
            age: 0,
            duration: 2.4,
          });
        }
        changed = true;
      } else {
        p.resources.food -= pop;
        if (p.slot === 1 && base) {
          sim.floatingTexts.push({
            x: fx,
            y: fy,
            text: tr('ft_food_upkeep', { n: pop }),
            color: '#f28b82',
            age: 0,
            duration: 1.8,
          });
        }
        changed = true;
      }

      // 2. Military Troop Iron Upkeep (per-unit upkeep including society bonuses/special troops)
      const troops = sim.units.filter((u) => u.ownerSlot === p.slot && !isWorkerType(u.type) && u.hp > 0);
      if (troops.length > 0) {
        const ironNeeded = troops.reduce((sum, u) => sum + getUnitIronUpkeep(sim, u), 0);
        if (p.resources.iron >= ironNeeded) {
          p.resources.iron -= ironNeeded;
          if (p.slot === 1 && ironNeeded > 0) {
            sim.floatingTexts.push({
              x: fx,
              y: fy - 1.1,
              text: tr('ft_iron_upkeep', { n: ironNeeded }),
              color: '#cbd5e1',
              age: 0,
              duration: 1.8,
            });
          }
        } else {
          // Pay for as many troops as Iron allows (cheapest first); unpaid troops disband
          const sorted = [...troops].sort((a, b) => getUnitIronUpkeep(sim, a) - getUnitIronUpkeep(sim, b));
          let paid = 0;
          let disbanded = 0;
          for (const t of sorted) {
            const cost = getUnitIronUpkeep(sim, t);
            if (p.resources.iron - paid >= cost) {
              paid += cost;
            } else {
              t.undeadExpired = true; // Disbanded troops don't trigger mummy mode
              t.hp = 0;
              disbanded++;
            }
          }
          p.resources.iron = Math.max(0, p.resources.iron - paid);
          if (p.slot === 1 && disbanded > 0) {
            sim.floatingTexts.push({
              x: fx,
              y: fy - 1.1,
              text: tr('ft_low_iron', { n: disbanded }),
              color: '#ff8a7a',
              age: 0,
              duration: 2.3,
            });
          }
        }
        changed = true;
      }
    }
    return changed;
  }

  function syncSpartanPhalanxBonuses(sim) {
    const counts = {};
    for (const u of sim.units) {
      if (u.hp > 0 && u.type === 'spartan' && getPlayerSocietyId(sim, u.ownerSlot) === 'greece') {
        counts[u.ownerSlot] = (counts[u.ownerSlot] || 0) + 1;
      }
    }

    for (const u of sim.units) {
      if (u.hp <= 0 || u.type !== 'spartan') continue;
      const baseSpartanHp = getUnitEffectiveBaseMaxHp(sim, u.ownerSlot, 'spartan', false);
      const qualifies =
        getPlayerSocietyId(sim, u.ownerSlot) === 'greece' &&
        (counts[u.ownerSlot] || 0) >= SPARTAN_PHALANX_THRESHOLD;
      if (qualifies && !u.phalanxActive) {
        u.phalanxActive = true;
        const mult = u.siegeCastleBuff ? SIEGE_CASTLE_TROOP_HP_MULT : 1;
        const delta = Math.round(SPARTAN_PHALANX_HP_BONUS * mult);
        u.maxHp = Math.round((baseSpartanHp + SPARTAN_PHALANX_HP_BONUS) * mult);
        u.hp = Math.min(u.maxHp, u.hp + delta);
      } else if (!qualifies && u.phalanxActive) {
        u.phalanxActive = false;
        const mult = u.siegeCastleBuff ? SIEGE_CASTLE_TROOP_HP_MULT : 1;
        u.maxHp = Math.round(baseSpartanHp * mult);
        u.hp = Math.min(u.maxHp, u.hp);
      }
    }
  }

  /**
   * Siege Mode Castle Area Effects:
   * 1. Defending troops inside the starting walled castle area receive +50% Max HP (proportional scaling).
   * 2. All Defending troops, villagers/miners, and completed buildings inside the starting castle area
   *    slowly recover HP when out of combat (>= 4s since taking/dealing damage or attacking).
   */
  function syncSiegeCastleEffects(sim, dt) {
    if (!sim || sim.gameMode !== 'siege' || !sim.world || !sim.world.siegeFortress) return;
    const now = sim.elapsed || 0;

    for (let i = 0; i < sim.units.length; i++) {
      const u = sim.units[i];
      if (u.hp <= 0) continue;
      const isDef = isSiegeDefender(sim, u.ownerSlot);
      const inCastle = isDef && isInsideSiegeCastle(sim, u.x, u.y);

      if (!isWorkerType(u.type)) {
        const baseMax = getUnitEffectiveBaseMaxHp(sim, u.ownerSlot, u.type, u.phalanxActive);
        const wantBuff = inCastle;
        const desiredMax = wantBuff ? Math.round(baseMax * SIEGE_CASTLE_TROOP_HP_MULT) : baseMax;
        if (Boolean(u.siegeCastleBuff) !== wantBuff || u.maxHp !== desiredMax) {
          const prevMax = Math.max(1, u.maxHp || baseMax);
          u.maxHp = desiredMax;
          u.siegeCastleBuff = wantBuff;
          if (!u.undead) {
            u.hp = Math.max(1, Math.min(desiredMax, u.hp * (desiredMax / prevMax)));
          }
        }
      } else if (u.siegeCastleBuff) {
        u.siegeCastleBuff = false;
      }

      // Slow out-of-combat HP recovery for all Defending troops, villagers & miners inside the castle
      if (
        dt > 0 &&
        inCastle &&
        !u.undead &&
        u.hp < u.maxHp &&
        u.state !== 'attacking' &&
        now - (typeof u._lastCombatTime === 'number' ? u._lastCombatTime : -999) >= SIEGE_REGEN_COMBAT_DELAY
      ) {
        u.hp = Math.min(u.maxHp, u.hp + SIEGE_UNIT_REGEN_PER_SEC * dt);
      }
    }

    // Slow out-of-combat HP recovery for all Defending buildings (Bases, Towers, Siege Walls, etc.) inside the castle
    if (dt > 0) {
      for (let i = 0; i < sim.buildings.length; i++) {
        const b = sim.buildings[i];
        if (b.hp <= 0 || b.hp >= b.maxHp || b.underConstruction || b.relocating) continue;
        if (!isSiegeDefender(sim, b.ownerSlot)) continue;
        if (!isInsideSiegeCastle(sim, b.x, b.y)) continue;
        if (now - (typeof b._lastCombatTime === 'number' ? b._lastCombatTime : -999) < SIEGE_REGEN_COMBAT_DELAY) {
          continue;
        }
        b.hp = Math.min(b.maxHp, b.hp + SIEGE_BUILDING_REGEN_PER_SEC * dt);
      }
    }
  }

  function tryConvertSlainTroop(sim, u) {
    if (isWorkerType(u.type) || !u.priestMarks) return false;
    let bestSlot = null;
    let bestTime = -1;
    for (const [slotStr, markTime] of Object.entries(u.priestMarks)) {
      const pSlot = Number(slotStr);
      if (arePlayersAllied(sim, pSlot, u.ownerSlot)) continue;
      const convWindow = getUnitLevel(sim, pSlot, 'priest') >= 3 ? PRIEST_CONVERSION_WINDOW + 10.0 : PRIEST_CONVERSION_WINDOW;
      if (sim.elapsed - markTime > convWindow) continue;
      const persia = getPlayerBySlot(sim, pSlot);
      if (!persia || persia.eliminated || getPlayerSocietyId(sim, pSlot) !== 'persia') continue;
      // Only works if population is not capped
      const pop = getPlayerPopulation(sim, pSlot);
      const cap = getPlayerPopCap(sim, pSlot);
      if (pop + u.popCost > cap) continue;
      if (markTime > bestTime) {
        bestTime = markTime;
        bestSlot = pSlot;
      }
    }

    if (bestSlot === null) return false;

    u.ownerSlot = bestSlot;
    u.level = getUnitLevel(sim, bestSlot, u.type);
    const convDef = UNIT_TYPES[u.type];
    if (convDef) {
      u.maxHp = getUnitEffectiveBaseMaxHp(sim, bestSlot, u.type, false);
    }
    u.hp = Math.max(1, Math.round(u.maxHp * 0.65));
    u.undead = false;
    u.undeadTimer = 0;
    u.undeadExpired = false;
    u.priestMarks = {};
    u.attackTargetUnitId = null;
    u.attackTargetBuildingId = null;
    u.moveDest = null;
    u.state = 'idle';
    if (sim.selectedUnitId === u.id) sim.selectedUnitId = null;

    sim.floatingTexts.push({
      x: u.x,
      y: u.y - 1.1,
      text: tr('ft_converted'),
      color: '#d6bcfa',
      age: 0,
      duration: 1.8,
    });
    const newOwner = getPlayerBySlot(sim, bestSlot);
    recordStat(sim, bestSlot, 'conversions', 1);
    updatePeakPop(sim, bestSlot);
    pushVisualEvent(sim, {
      kind: 'convert',
      x: u.x,
      y: u.y,
      color: newOwner ? newOwner.color.hex : '#d6bcfa',
    });
    return true;
  }

  function takeOverRebelBaseForKing(sim, b) {
    if (!sim || sim.gameMode !== 'revolution' || !sim.revolutionBossSlot) return false;
    if (!b || b.type !== 'base' || b.ownerSlot === sim.revolutionBossSlot) return false;

    const kingSlot = sim.revolutionBossSlot;
    refundAllBaseSpawnOrders(sim, b);
    for (const u of sim.units) {
      if (u.targetBuildingId === b.id) {
        refundPendingTraining(sim, u);
        u.targetBuildingId = null;
        u.assignedTask = null;
        u.state = 'idle';
      }
      if (u.buildTargetId === b.id) {
        resumeVillagerPrevTask(sim, u);
      }
      if (u.attackTargetBuildingId === b.id && arePlayersAllied(sim, u.ownerSlot, kingSlot)) {
        u.attackTargetBuildingId = null;
      }
    }

    b.ownerSlot = kingSlot;
    b.hp = b.maxHp;
    b.underConstruction = false;
    b.selfConstructing = false;
    b.relocating = false;
    b.relocateTarget = null;
    b.builderUnitId = null;
    b.repairerUnitId = null;
    b.spawnQueue = 0;
    b.spawnTimer = 0;
    b.spawnOrders = [];
    b._lastAttackerSlot = null;

    if (arePlayersAllied(sim, kingSlot, sim.localSlot || 1)) {
      revealCircle(sim.world, Math.floor(b.x), Math.floor(b.y), 14);
    }
    return true;
  }

  function awardKingRebelDefeated(sim, rebelSlot, fx, fy) {
    if (!sim || sim.gameMode !== 'revolution' || !sim.revolutionBossSlot) return false;
    if (!rebelSlot || rebelSlot === sim.revolutionBossSlot) return false;
    if (!Array.isArray(sim.revolutionDefeatedRebels)) sim.revolutionDefeatedRebels = [];
    if (sim.revolutionDefeatedRebels.includes(rebelSlot)) return false;

    sim.revolutionDefeatedRebels.push(rebelSlot);
    sim.revolutionBonusPopCap = (sim.revolutionBonusPopCap || 0) + REVOLUTION_BOSS_POP_PER_REBEL;
    sim.floatingTexts.push({
      x: fx,
      y: fy - 2.0,
      text: tr('ft_king_conquered', { n: REVOLUTION_BOSS_POP_PER_REBEL }),
      color: '#fde047',
      age: 0,
      duration: 2.6,
    });
    if (window.AOE_AUDIO && sim.revolutionBossSlot === (sim.localSlot || 1)) {
      window.AOE_AUDIO.play('train', { gain: 0.95 });
    }
    return true;
  }

  function cleanupDestroyedEntities(sim) {
    let hudDirty = false;
    let worldDirty = false;

    // Handle slain units: Egypt 2s Mummy Mode & Persia Priest 30s Conversion
    for (let i = sim.units.length - 1; i >= 0; i--) {
      const u = sim.units[i];
      if (u.hp <= 0) {
        // Egypt perk: slain troops stay alive 2 extra seconds as Mummies
        if (
          !isWorkerType(u.type) &&
          !u.undead &&
          !u.undeadExpired &&
          getPlayerSocietyId(sim, u.ownerSlot) === 'egypt'
        ) {
          u.undead = true;
          u.undeadTimer = EGYPT_UNDEAD_DURATION;
          u.hp = 1;
          sim.floatingTexts.push({
            x: u.x,
            y: u.y - 1.0,
            text: tr('ft_mummy'),
            color: '#e8c97a',
            age: 0,
            duration: 1.5,
          });
          pushVisualEvent(sim, {
            kind: 'mummy',
            x: u.x,
            y: u.y,
          });
          continue;
        }

        // Persia perk: Priest converts slain enemy troop if damaged within 30s & pop not capped
        if (tryConvertSlainTroop(sim, u)) {
          hudDirty = true;
          continue;
        }

        const ownerPlayer = getPlayerBySlot(sim, u.ownerSlot);
        recordStat(sim, u.ownerSlot, 'deaths', 1);
        if (u._lastAttackerSlot && arePlayersEnemies(sim, u._lastAttackerSlot, u.ownerSlot)) {
          recordStat(sim, u._lastAttackerSlot, 'kills', 1);
        }
        pushVisualEvent(sim, {
          kind: 'death',
          x: u.x,
          y: u.y,
          type: u.type,
          colorHex: ownerPlayer ? ownerPlayer.color.hex : '#888888',
          facing: u.facing || 1,
          isMountedArcher: Boolean(u.isMountedArcher),
          undead: Boolean(u.undead || u.undeadExpired),
        });
        if (u.type === 'villager') clearVillagerBuilderRole(sim, u);
        if (sim.selectedUnitId === u.id) sim.selectedUnitId = null;
        sim.units.splice(i, 1);
        hudDirty = true;
      }
    }

    // Remove destroyed buildings (Revolution mode: King captures defeated Rebel Bases & gains +100 Pop Cap!)
    for (let i = sim.buildings.length - 1; i >= 0; i--) {
      const b = sim.buildings[i];
      if (b.hp <= 0) {
        if (b._lastAttackerSlot && arePlayersEnemies(sim, b._lastAttackerSlot, b.ownerSlot)) {
          recordStat(sim, b._lastAttackerSlot, 'buildingsDestroyed', 1);
        }
        if (sim.selectedBuildingId === b.id) sim.selectedBuildingId = null;

        // Revolution takeover: when a Rebel's Base falls, the King captures it instead of destroying it
        if (
          sim.gameMode === 'revolution' &&
          sim.revolutionBossSlot &&
          b.type === 'base' &&
          b.ownerSlot !== sim.revolutionBossSlot
        ) {
          const defeatedRebelSlot = b.ownerSlot;
          takeOverRebelBaseForKing(sim, b);
          const remainingRebelBases = getOwnedBuildings(sim, defeatedRebelSlot, 'base').length;
          if (remainingRebelBases === 0) {
            awardKingRebelDefeated(sim, defeatedRebelSlot, b.x, b.y);
          } else {
            sim.floatingTexts.push({
              x: b.x,
              y: b.y - 1.6,
              text: tr('ft_king_base_taken'),
              color: '#fde047',
              age: 0,
              duration: 2.0,
            });
          }
          worldDirty = true;
          hudDirty = true;
          continue;
        }

        if (b.type === 'base') {
          refundAllBaseSpawnOrders(sim, b);
        } else {
          refundBaseSpawnOrdersForTarget(sim, b.id);
        }
        // Refund 50% Gold if a Military School is destroyed mid-research
        if (b.type === 'military_school' && b.researchTask && b.researchGoldPaid > 0) {
          const ownP = getPlayerBySlot(sim, b.ownerSlot);
          if (ownP) ownP.resources.gold = (ownP.resources.gold || 0) + Math.floor(b.researchGoldPaid * 0.5);
          b.researchTask = null;
          b.researchGoldPaid = 0;
        }
        // Release any villagers working/training/building/repairing at this destroyed building
        for (const u of sim.units) {
          if (u.targetBuildingId === b.id) {
            refundPendingTraining(sim, u);
            u.targetBuildingId = null;
            u.assignedTask = null;
            u.state = 'idle';
          }
          if (u.buildTargetId === b.id) {
            resumeVillagerPrevTask(sim, u);
          }
        }
        sim.floatingTexts.push({
          x: b.x,
          y: b.y - 1.2,
          text: tr('ft_destroyed', { name: bName(b.type, getBuildingDef(b.type)?.name || 'Building') }),
          color: '#ff8a7a',
          age: 0,
          duration: 1.8,
        });
        pushVisualEvent(sim, {
          kind: 'rubble',
          x: b.x,
          y: b.y,
          radius: b.radius,
        });
        sim.buildings.splice(i, 1);
        hudDirty = true;
      }
    }

    return { hudDirty, worldDirty };
  }

  function evaluateLocalGameOver(sim) {
    const localSlot = sim.localSlot || 1;
    const localPlayer = getPlayerBySlot(sim, localSlot);

    if (sim.teamMode && sim.matchWinningTeam !== null) {
      if (localPlayer && localPlayer.team === sim.matchWinningTeam) {
        sim.gameOver = {
          result: 'victory',
          reason: sim.matchWinReason || tr('go_team_win', { team: sim.matchWinningTeam }),
        };
      } else {
        sim.gameOver = {
          result: 'defeat',
          reason: sim.matchWinReason || tr('go_team_lose', { team: sim.matchWinningTeam }),
        };
      }
      return true;
    }

    if (localPlayer && (localPlayer.eliminated || getPlayerPopulation(sim, localSlot) === 0)) {
      sim.gameOver = {
        result: 'defeat',
        reason: tr('go_pop_lost'),
      };
      return true;
    }

    if (sim.matchWinnerSlot !== null) {
      if (sim.matchWinnerSlot === localSlot) {
        sim.gameOver = {
          result: 'victory',
          reason: sim.matchWinReason || tr('go_empire_win'),
        };
      } else {
        const winner = getPlayerBySlot(sim, sim.matchWinnerSlot);
        sim.gameOver = {
          result: 'defeat',
          reason: tr('go_rival_win', { name: winner ? winner.name : tr('empire') }),
        };
      }
      return true;
    }

    return false;
  }

  function checkVictoryDefeat(sim) {
    if (sim._auditNoGameOver) return false;
    for (const p of sim.players) {
      const pop = getPlayerPopulation(sim, p.slot);
      if (pop === 0) {
        p.eliminated = true;
        // Revolution mode: if a Rebel's entire population is wiped out, King takes over their Base(s) & gains +100 Pop Cap!
        if (sim.gameMode === 'revolution' && sim.revolutionBossSlot && p.slot !== sim.revolutionBossSlot) {
          const rebelBases = getOwnedBuildings(sim, p.slot, 'base');
          let fx = sim.world.width * 0.5;
          let fy = sim.world.height * 0.5;
          for (const rb of rebelBases) {
            fx = rb.x;
            fy = rb.y;
            takeOverRebelBaseForKing(sim, rb);
          }
          awardKingRebelDefeated(sim, p.slot, fx, fy);
        }
      }
    }

    if (sim.teamMode) {
      const allTeams = Array.from(new Set(sim.players.map((p) => p.team).filter((t) => t != null)));
      if (allTeams.length >= 2 && sim.matchWinningTeam === null) {
        if (sim.gameMode === 'siege') {
          // Siege victory condition: destroy all Bases of the opposing team (Defenders vs Attackers)
          const defBases = sim.buildings.filter((b) => {
            if (b.type !== 'base' || b.hp <= 0) return false;
            const owner = getPlayerBySlot(sim, b.ownerSlot);
            return owner && owner.team === 1;
          }).length;
          const atkBases = sim.buildings.filter((b) => {
            if (b.type !== 'base' || b.hp <= 0) return false;
            const owner = getPlayerBySlot(sim, b.ownerSlot);
            return owner && owner.team === 2;
          }).length;
          if (defBases === 0 && atkBases > 0) {
            sim.matchWinningTeam = 2;
            sim.matchWinReason = tr('go_siege_attackers_win');
          } else if (atkBases === 0 && defBases > 0) {
            sim.matchWinningTeam = 1;
            sim.matchWinReason = tr('go_siege_defenders_win');
          } else {
            // Soft-lock fallback if an entire side loses all units and has zero queued villagers
            const aliveTeams = allTeams.filter((t) =>
              sim.players.some(
                (p) =>
                  p.team === t &&
                  (getPlayerPopulation(sim, p.slot) > 0 || getPendingVillagerSpawns(sim, p.slot) > 0)
              )
            );
            if (aliveTeams.length === 1) {
              sim.matchWinningTeam = aliveTeams[0];
              sim.matchWinReason =
                aliveTeams[0] === 1 ? tr('go_siege_defenders_win') : tr('go_siege_attackers_win');
            }
          }
        } else {
          const aliveTeams = allTeams.filter((t) =>
            sim.players.some((p) => p.team === t && !p.eliminated && getPlayerPopulation(sim, p.slot) > 0)
          );
          if (aliveTeams.length === 1) {
            sim.matchWinningTeam = aliveTeams[0];
            sim.matchWinReason = tr('go_all_teams_elim', { team: aliveTeams[0] });
          } else {
            const teamsWithBase = allTeams.filter((t) =>
              sim.players.some(
                (p) => p.team === t && !p.eliminated && getOwnedBuildings(sim, p.slot, 'base').length > 0
              )
            );
            if (teamsWithBase.length === 1) {
              sim.matchWinningTeam = teamsWithBase[0];
              sim.matchWinReason = tr('go_all_team_bases', { team: teamsWithBase[0] });
            }
          }
        }
      }
    } else if (sim.players.length >= 2 && sim.matchWinnerSlot === null) {
      const alivePopPlayers = sim.players.filter((p) => !p.eliminated && getPlayerPopulation(sim, p.slot) > 0);
      if (alivePopPlayers.length === 1) {
        sim.matchWinnerSlot = alivePopPlayers[0].slot;
        sim.matchWinReason = tr('go_all_rivals_elim');
      } else {
        const playersWithBase = sim.players.filter(
          (p) => !p.eliminated && getOwnedBuildings(sim, p.slot, 'base').length > 0
        );
        if (playersWithBase.length === 1) {
          sim.matchWinnerSlot = playersWithBase[0].slot;
          sim.matchWinReason = tr('go_all_bases_destroyed');
        }
      }
    }

    if (sim.gameOver) return false;
    return evaluateLocalGameOver(sim);
  }

  function update(sim, dt, callbacks) {
    if (sim.gameOver) return;

    const clampedDt = Math.min(dt, 0.1);
    sim.elapsed += clampedDt;
    const world = sim.world;
    let worldDirty = false;
    let hudDirty = false;
    rebuildSpatialIndex(sim);

    // 1. Periodic Tree Regeneration (spawns cohesive groups of 10 trees — incremental flora-only invalidation!)
    sim.treeRegenTimer += clampedDt;
    if (sim.treeRegenTimer >= TREE_REGEN_INTERVAL) {
      sim.treeRegenTimer -= TREE_REGEN_INTERVAL;
      const groupCount = world.width >= 400 ? 2 : 1;
      const addedTiles = [];
      const added = regenerateTrees(world, sim.buildings, groupCount, addedTiles);
      if (added > 0) {
        for (let i = 0; i < addedTiles.length; i++) {
          markFloraTileDirty(sim, addedTiles[i].tx, addedTiles[i].ty);
        }
        worldDirty = true;
      }
    }

    // 2. Minute Upkeep (Food per pop + 10 Iron per military troop every 60 seconds — paused in Tutorial so learners never starve)
    sim.upkeepTimer += clampedDt;
    if (sim.upkeepTimer >= UPKEEP_INTERVAL) {
      sim.upkeepTimer -= UPKEEP_INTERVAL;
      if (!sim.isTutorial && performUpkeep(sim)) hudDirty = true;
    }

    // 2b. AI Empire Decision Loop (Easy / Medium / Hard)
    if (window.AOE_AI && sim.ai) {
      const aiRes = window.AOE_AI.update(window.AOE_GAME_SIM, sim, clampedDt);
      if (aiRes.worldDirty) worldDirty = true;
      if (aiRes.hudDirty) hudDirty = true;
    }

    // 3. Self-Constructing Buildings (Walls: 1s, no villager), Base Villager Spawning & Archer Tower Auto-Defense
    for (const b of sim.buildings) {
      if (b.underConstruction && b.selfConstructing) {
        const dur = b.buildDuration || WALL_CONSTRUCTION_TIME;
        b.buildProgress = Math.min(dur, (b.buildProgress || 0) + clampedDt);
        const goalHp = b.targetHp || b.maxHp;
        const startHp = Math.max(20, Math.round(goalHp * 0.2));
        const hpRate = Math.max(0, (goalHp - startHp) / dur);
        b.hp = Math.min(goalHp, b.hp + hpRate * clampedDt);
        if (b.buildProgress >= dur) {
          b.underConstruction = false;
          b.selfConstructing = false;
          b.hp = Math.min(b.maxHp, Math.max(b.hp, Math.round(goalHp)));
          recordStat(sim, b.ownerSlot, 'buildingsBuilt', 1);
          if (arePlayersAllied(sim, b.ownerSlot, sim.localSlot || 1)) {
            revealCircle(world, Math.floor(b.x), Math.floor(b.y), 6);
          }
          pushVisualEvent(sim, { kind: 'chips', x: b.x, y: b.y, color: '#cbd5e1' });
          if (window.AOE_AUDIO && b.ownerSlot === (sim.localSlot || 1)) {
            window.AOE_AUDIO.play('build', { gain: 0.52 });
          }
          worldDirty = true;
          hudDirty = true;
        }
        continue;
      }
      if (b.underConstruction || b.relocating) continue;
      if (b.type === 'military_school' && b.researchTask) {
        b.researchTimer = (b.researchTimer || 0) + clampedDt;
        if (b.researchTimer >= (b.researchDuration || 35)) {
          completeUnitLevelResearch(sim, b);
          hudDirty = true;
        }
        continue;
      }
      if (b.type === 'archer_tower') {
        if (b.attackCooldownTimer > 0) {
          b.attackCooldownTimer = Math.max(0, b.attackCooldownTimer - clampedDt);
        }
        if (b.attackCooldownTimer <= 0) {
          const def = getBuildingDef('archer_tower');
          const effRange = getTowerEffectiveRange(world, b);
          const target = findNearestEnemyTarget(sim, b.ownerSlot, b.x, b.y, effRange);
          if (target) {
            b.attackCooldownTimer = def.attackCooldown;
            b._lastCombatTime = sim.elapsed;
            const destX = target.target.x;
            const destY = target.target.y;
            b.facing = destX >= b.x ? 1 : -1;
            sim.projectiles.push({
              id: sim.nextProjId++,
              attackerId: null,
              attackerType: 'archer',
              ownerSlot: b.ownerSlot,
              startX: b.x,
              startY: b.y - 0.85,
              x: b.x,
              y: b.y - 0.85,
              destX,
              destY,
              targetUnitId: target.kind === 'unit' ? target.target.id : null,
              targetBuildingId: target.kind === 'building' ? target.target.id : null,
              speed: 15,
              damage: def.attack,
              angle: Math.atan2(destY - (b.y - 0.85), destX - b.x),
            });
            pushVisualEvent(sim, { kind: 'arrow_shot', x: b.x, y: b.y - 0.85 });
          }
        }
        continue;
      }

      if (b.type !== 'base' || b.spawnQueue <= 0) continue;
      const pop = getPlayerPopulation(sim, b.ownerSlot);
      const cap = getPlayerPopCap(sim, b.ownerSlot);
      if (pop + 1 > cap) {
        b.spawnTimer = 0;
        continue;
      }

      b.spawnTimer += clampedDt;
      const baseSpawnDuration = getBaseVillagerSpawnTime(sim, b.ownerSlot);
      if (b.spawnTimer >= baseSpawnDuration) {
        b.spawnTimer = 0;
        b.spawnQueue -= 1;
        const order = Array.isArray(b.spawnOrders) && b.spawnOrders.length > 0 ? b.spawnOrders.shift() : null;
        const angle = (sim.nextUnitId * 1.15) % (Math.PI * 2);
        const sx = Math.max(1.5, Math.min(world.width - 1.5, b.x + Math.cos(angle) * (b.radius + 1.15)));
        const sy = Math.max(1.5, Math.min(world.height - 1.5, b.y + Math.sin(angle) * (b.radius + 1.15)));
        const countForOwner = sim.units.filter((u) => u.ownerSlot === b.ownerSlot && u.type === 'villager').length + 1;
        const newV = createUnit(
          `u${sim.nextUnitId++}`,
          `Villager ${countForOwner}`,
          'villager',
          b.ownerSlot,
          sx,
          sy,
          UNIT_TYPES.villager
        );
        sim.units.push(newV);

        // If this villager was summoned directly by a military building, dispatch them immediately to train!
        if (order && order.task && order.targetBuildingId) {
          const tBld = getBuildingById(sim, order.targetBuildingId);
          const cfg = TRAIN_TASK_MAP[order.task];
          const targetDef = cfg ? UNIT_TYPES[cfg.unitType] : null;
          if (
            tBld &&
            tBld.hp > 0 &&
            tBld.ownerSlot === b.ownerSlot &&
            !tBld.underConstruction &&
            !tBld.relocating &&
            cfg &&
            targetDef &&
            !isWorkBuildingOccupied(sim, tBld.id, newV.id)
          ) {
            newV.trainIronPaid = order.ironPaid || 0;
            newV.trainGoldPaid = order.goldPaid || 0;
            newV.assignedTask = order.task;
            newV.targetTile = null;
            newV.targetBuildingId = tBld.id;
            newV.trainTimer = 0;
            newV.trainDuration = getUnitTrainTime(sim, b.ownerSlot, targetDef.trainTime);
            newV.state = 'moving_to_building';
            newV.paused = false;
          } else {
            const p = getPlayerBySlot(sim, b.ownerSlot);
            if (p) {
              if (order.ironPaid > 0) p.resources.iron += order.ironPaid;
              if (order.goldPaid > 0) p.resources.gold += order.goldPaid;
            }
          }
        }

        recordStat(sim, b.ownerSlot, 'unitsTrained', 1);
        updatePeakPop(sim, b.ownerSlot);
        sim.floatingTexts.push({
          x: b.x,
          y: b.y - b.radius - 0.5,
          text: tr('ft_plus_villager'),
          color: '#f2d586',
          age: 0,
          duration: 1.4,
        });
        if (window.AOE_AUDIO && b.ownerSlot === (sim.localSlot || 1)) {
          window.AOE_AUDIO.play('train', { gain: 0.72 });
        }
        hudDirty = true;
      }
    }

    // 4. Units Update (Villagers + Military Troops + Egypt Mummy countdown)
    for (const u of sim.units) {
      if (u.hp <= 0) continue;
      if (u.undead) {
        u.undeadTimer -= clampedDt;
        if (u.undeadTimer <= 0) {
          u.undead = false;
          u.undeadExpired = true;
          u.hp = 0;
          continue;
        }
      }
      if (u.attackCooldownTimer > 0) u.attackCooldownTimer = Math.max(0, u.attackCooldownTimer - clampedDt);
      if (u.attackAnimTimer > 0) u.attackAnimTimer = Math.max(0, u.attackAnimTimer - clampedDt);
      if (u.hitFlashTimer > 0) u.hitFlashTimer = Math.max(0, u.hitFlashTimer - clampedDt);

      // Selected villagers & miners stay paused in place until the player clicks off
      if (isWorkerType(u.type) && u.paused) continue;

      const player = getPlayerBySlot(sim, u.ownerSlot);
      if (!player) continue;

      if (u.type === 'villager') {
        const res = updateVillager(sim, u, player, clampedDt);
        if (res.worldDirty) worldDirty = true;
        if (res.hudDirty) hudDirty = true;
      } else if (u.type === 'miner') {
        const res = updateMiner(sim, u, player, clampedDt);
        if (res.worldDirty) worldDirty = true;
        if (res.hudDirty) hudDirty = true;
      } else {
        updateMilitaryUnit(sim, u, clampedDt);
      }

      // Live map & minimap exploration as local player's (and teammates') units move
      if (arePlayersAllied(sim, u.ownerSlot, sim.localSlot || 1)) {
        const curTileX = Math.floor(u.x);
        const curTileY = Math.floor(u.y);
        if (curTileX !== u.lastTileX || curTileY !== u.lastTileY) {
          u.lastTileX = curTileX;
          u.lastTileY = curTileY;
          if (revealCircle(world, curTileX, curTileY, UNIT_VISION_RADIUS) > 0) {
            worldDirty = true;
          }
        }
      }
    }

    // 5. Arrows / Projectiles Update
    for (let i = sim.projectiles.length - 1; i >= 0; i--) {
      const proj = sim.projectiles[i];
      let destX = proj.destX;
      let destY = proj.destY;
      const tUnit = proj.targetUnitId ? getUnitById(sim, proj.targetUnitId) : null;
      const tBld = proj.targetBuildingId ? getBuildingById(sim, proj.targetBuildingId) : null;
      if (tUnit && tUnit.hp > 0) {
        destX = tUnit.x;
        destY = tUnit.y;
      } else if (tBld && tBld.hp > 0) {
        destX = tBld.x;
        destY = tBld.y;
      }

      const dx = destX - proj.x;
      const dy = destY - proj.y;
      const dist = Math.hypot(dx, dy);
      const step = proj.speed * clampedDt;

      if (dist <= step + 0.25) {
        const attacker = getUnitById(sim, proj.attackerId);
        if (tUnit && tUnit.hp > 0) {
          applyDamageToUnit(sim, tUnit, proj.damage, attacker, proj.attackerType || null, proj.ownerSlot, {
            isRanged: proj.attackerType !== 'priest',
          });
        } else if (tBld && tBld.hp > 0) {
          applyDamageToBuilding(sim, tBld, proj.damage, proj.ownerSlot);
        }
        sim.projectiles.splice(i, 1);
      } else {
        proj.angle = Math.atan2(dy, dx);
        proj.x += (dx / dist) * step;
        proj.y += (dy / dist) * step;
      }
    }

    // 6. Cleanup dead units & destroyed buildings + sync Greece Spartan 8+ Phalanx HP & Siege Castle aura/regen
    const cleaned = cleanupDestroyedEntities(sim);
    syncSpartanPhalanxBonuses(sim);
    syncSiegeCastleEffects(sim, clampedDt);
    if (cleaned.hudDirty) {
      hudDirty = true;
      pruneSquads(sim);
    }
    if (cleaned.worldDirty) worldDirty = true;

    // 7. Floating text popups
    for (let i = sim.floatingTexts.length - 1; i >= 0; i--) {
      sim.floatingTexts[i].age += clampedDt;
      if (sim.floatingTexts[i].age >= sim.floatingTexts[i].duration) {
        sim.floatingTexts.splice(i, 1);
      }
    }

    // 8. Victory / Defeat Check & Periodic Empire Power/Influence Sampling
    const ended = checkVictoryDefeat(sim);
    recordPowerSample(sim, ended);
    recordInfluenceMapFrame(sim, ended);

    if (worldDirty && callbacks && callbacks.onWorldDirty) callbacks.onWorldDirty();
    if ((hudDirty || ended) && callbacks && callbacks.onHudDirty) callbacks.onHudDirty();
    if (ended && callbacks && callbacks.onGameOver) callbacks.onGameOver(sim.gameOver);
  }

  function updateVillager(sim, v, player, dt) {
    const world = sim.world;
    let worldDirty = false;
    let hudDirty = false;

    if (v.state === 'moving' && v.moveDest) {
      const arrived = moveUnitToward(sim, world, v, v.moveDest.x, v.moveDest.y, dt);
      if (arrived) {
        v.moveDest = null;
        v.state = 'idle';
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'moving_to_build') {
      const b = getBuildingById(sim, v.buildTargetId);
      if (!b || !b.underConstruction) {
        resumeVillagerPrevTask(sim, v);
        return { worldDirty, hudDirty };
      }
      if (Math.hypot(b.x - v.x, b.y - v.y) <= b.radius + 1.15) {
        v.state = 'constructing';
        v.workTimer = 0;
        v.facing = b.x >= v.x ? 1 : -1;
      } else {
        moveUnitToward(sim, world, v, b.x, b.y, dt);
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'constructing') {
      const b = getBuildingById(sim, v.buildTargetId);
      if (!b || !b.underConstruction) {
        resumeVillagerPrevTask(sim, v);
        return { worldDirty, hudDirty };
      }
      const dur = b.buildDuration || BUILDING_CONSTRUCTION_TIME;
      b.buildProgress = Math.min(dur, (b.buildProgress || 0) + dt);
      const goalHp = b.targetHp || b.maxHp;
      const startHp = Math.max(20, Math.round(goalHp * (b.wasRelocated ? 0.25 : 0.15)));
      const hpRate = Math.max(0, (goalHp - startHp) / dur);
      b.hp = Math.min(goalHp, b.hp + hpRate * dt);
      v.workTimer = (v.workTimer || 0) + dt;
      v.facing = b.x >= v.x ? 1 : -1;
      if (v.workTimer >= 0.72) {
        v.workTimer = 0;
        pushVisualEvent(sim, { kind: 'chips', x: b.x, y: b.y, color: '#f2d586' });
      }
      if (b.buildProgress >= dur) {
        b.underConstruction = false;
        b.relocating = false;
        b.relocateTarget = null;
        b.builderUnitId = null;
        b.hp = Math.min(b.maxHp, Math.max(b.hp, Math.round(goalHp)));
        const wasMoved = Boolean(b.wasRelocated);
        b.wasRelocated = false;
        if (!wasMoved) recordStat(sim, b.ownerSlot, 'buildingsBuilt', 1);
        if (arePlayersAllied(sim, b.ownerSlot, sim.localSlot || 1)) {
          revealCircle(world, Math.floor(b.x), Math.floor(b.y), 12);
        }
        const def = getBuildingDef(b.type);
        sim.floatingTexts.push({
          x: b.x,
          y: b.y - b.radius - 0.5,
          text: wasMoved
            ? tr('ft_moved', { name: bName(b.type, def ? def.name : b.type) })
            : tr('ft_built', { name: bName(b.type, def ? def.name : b.type) }),
          color: '#f2d586',
          age: 0,
          duration: 1.6,
        });
        if (window.AOE_AUDIO && b.ownerSlot === (sim.localSlot || 1)) {
          window.AOE_AUDIO.play('build');
        }
        resumeVillagerPrevTask(sim, v);
        worldDirty = true;
        hudDirty = true;
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'moving_to_repair') {
      const b = getBuildingById(sim, v.buildTargetId);
      if (!b || b.hp >= b.maxHp || b.underConstruction || b.relocating) {
        if (b && b.repairerUnitId === v.id) b.repairerUnitId = null;
        resumeVillagerPrevTask(sim, v);
        return { worldDirty, hudDirty };
      }
      if (Math.hypot(b.x - v.x, b.y - v.y) <= b.radius + 1.15) {
        v.state = 'repairing';
        v.workTimer = 0;
        v.facing = b.x >= v.x ? 1 : -1;
      } else {
        moveUnitToward(sim, world, v, b.x, b.y, dt);
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'repairing') {
      const b = getBuildingById(sim, v.buildTargetId);
      if (!b || b.underConstruction || b.relocating) {
        if (b && b.repairerUnitId === v.id) b.repairerUnitId = null;
        resumeVillagerPrevTask(sim, v);
        return { worldDirty, hudDirty };
      }
      b.hp = Math.min(b.maxHp, b.hp + getBuildingRepairRate(sim, b) * dt);
      v.workTimer = (v.workTimer || 0) + dt;
      v.facing = b.x >= v.x ? 1 : -1;
      if (v.workTimer >= 0.85) {
        v.workTimer = 0;
        pushVisualEvent(sim, { kind: 'chips', x: b.x, y: b.y, color: '#9ae6b4' });
      }
      if (b.hp >= b.maxHp) {
        b.hp = b.maxHp;
        b.repairerUnitId = null;
        const def = getBuildingDef(b.type);
        sim.floatingTexts.push({
          x: b.x,
          y: b.y - b.radius - 0.5,
          text: tr('ft_repaired', { name: bName(b.type, def ? def.name : b.type) }),
          color: '#9ae6b4',
          age: 0,
          duration: 1.5,
        });
        if (window.AOE_AUDIO && b.ownerSlot === (sim.localSlot || 1)) {
          window.AOE_AUDIO.play('build', { gain: 0.72 });
        }
        resumeVillagerPrevTask(sim, v);
        hudDirty = true;
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'moving_to_dismantle') {
      const b = getBuildingById(sim, v.buildTargetId);
      if (!b || !b.relocating || !b.relocateTarget) {
        if (b && b.builderUnitId === v.id) {
          b.builderUnitId = null;
          b.relocating = false;
          b.relocateTarget = null;
        }
        resumeVillagerPrevTask(sim, v);
        return { worldDirty, hudDirty };
      }
      if (Math.hypot(b.x - v.x, b.y - v.y) <= b.radius + 1.15) {
        const dest = b.relocateTarget;
        const recheck = canPlaceBuilding(sim, b.ownerSlot, b.type, dest.x, dest.y, {
          ignoreBuildingId: b.id,
          skipCostCheck: true,
          skipVillagerCheck: true,
        });
        if (!recheck.ok) {
          b.relocating = false;
          b.relocateTarget = null;
          b.builderUnitId = null;
          resumeVillagerPrevTask(sim, v);
          return { worldDirty, hudDirty };
        }
        clearBuildingFootprint(sim, recheck.x, recheck.y, b.radius);
        const savedHp = Math.max(20, Math.min(b.maxHp, b.hp));
        b.x = recheck.x;
        b.y = recheck.y;
        b.targetHp = savedHp;
        b.hp = Math.max(20, Math.round(savedHp * 0.25));
        b.underConstruction = true;
        b.buildProgress = 0;
        b.buildDuration = isRevolutionBoss(sim, b.ownerSlot) ? REVOLUTION_BOSS_BUILD_TIME : BUILDING_RELOCATE_TIME;
        b.wasRelocated = true;
        b.relocateTarget = null;
        v.state = 'moving_to_build';
        v.workTimer = 0;
        worldDirty = true;
        hudDirty = true;
      } else {
        moveUnitToward(sim, world, v, b.x, b.y, dt);
      }
      return { worldDirty, hudDirty };
    }

    if (v.state === 'moving_to_resource') {
      if (v.assignedTask !== 'chop' && v.assignedTask !== 'berries') {
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }
      if (!v.targetTile || !tileHasResource(world, v.targetTile.tx, v.targetTile.ty, v.assignedTask)) {
        const base = findNearestOwnedBuilding(sim, v.ownerSlot, 'base', v.x, v.y);
        const next =
          findNearestResource(sim, v.x, v.y, v.assignedTask, RESOURCE_SEARCH_RADIUS, v.id) ||
          (base ? findNearestResource(sim, base.x, base.y, v.assignedTask, RESOURCE_SEARCH_RADIUS, v.id) : null);
        if (!next) {
          v.assignedTask = null;
          v.targetTile = null;
          v.state = 'idle';
          return { worldDirty, hudDirty };
        }
        v.targetTile = next;
      }

      const tx = v.targetTile.tx + 0.5;
      const ty = v.targetTile.ty + 0.5;
      if (Math.hypot(tx - v.x, ty - v.y) <= 1.1) {
        v.state = 'gathering';
        v.gatherTimer = 0;
      } else {
        moveUnitToward(sim, world, v, tx, ty, dt);
      }
    } else if (v.state === 'gathering') {
      if (!v.targetTile || !tileHasResource(world, v.targetTile.tx, v.targetTile.ty, v.assignedTask)) {
        v.gatherTimer = 0;
        v.state = v.assignedTask ? 'moving_to_resource' : 'idle';
        return { worldDirty, hudDirty };
      }

      v.gatherTimer += dt;
      if (v.gatherTimer >= GATHER_DURATION) {
        const gtx = v.targetTile.tx;
        const gty = v.targetTile.ty;
        const idx = gty * world.width + gtx;
        const resMult = getRevolutionResourceMultiplier(sim, v.ownerSlot);
        if (v.assignedTask === 'chop') {
          world.trees[idx] = 0;
          if (world.terrain[idx] === TERRAIN.FOREST) world.terrain[idx] = TERRAIN.LAND;
          v.carrying = { type: 'wood', amount: YIELD_PER_HARVEST * resMult };
          pushVisualEvent(sim, { kind: 'chips', x: gtx + 0.5, y: gty + 0.5, color: '#b47c48' });
        } else {
          world.bushes[idx] = 0;
          v.carrying = { type: 'food', amount: YIELD_PER_HARVEST * resMult };
          pushVisualEvent(sim, { kind: 'chips', x: gtx + 0.5, y: gty + 0.5, color: '#e53e3e' });
        }
        markFloraTileDirty(sim, gtx, gty);
        worldDirty = true;
        v.gatherTimer = 0;
        v.targetTile = null;
        v.state = 'returning';
      }
    } else if (v.state === 'returning') {
      const base = findNearestOwnedBuilding(sim, v.ownerSlot, 'base', v.x, v.y);
      if (!base) {
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }
      if (Math.hypot(base.x - v.x, base.y - v.y) <= base.radius + 0.9) {
        if (v.carrying) {
          player.resources[v.carrying.type] += v.carrying.amount;
          recordStat(
            sim,
            v.ownerSlot,
            v.carrying.type === 'wood' ? 'woodGathered' : 'foodGathered',
            v.carrying.amount
          );
          const label =
            v.carrying.type === 'wood'
              ? tr('ft_plus_wood', { n: v.carrying.amount })
              : tr('ft_plus_food', { n: v.carrying.amount });
          const color = v.carrying.type === 'wood' ? '#e5b869' : '#f28b82';
          sim.floatingTexts.push({
            x: base.x,
            y: base.y - 1.6,
            text: label,
            color,
            age: 0,
            duration: 1.4,
          });
          v.carrying = null;
          hudDirty = true;
        }

        if (v.assignedTask === 'chop' || v.assignedTask === 'berries') {
          const next =
            findNearestResource(sim, v.x, v.y, v.assignedTask, RESOURCE_SEARCH_RADIUS, v.id) ||
            findNearestResource(sim, base.x, base.y, v.assignedTask, RESOURCE_SEARCH_RADIUS, v.id);
          if (next) {
            v.targetTile = next;
            v.state = 'moving_to_resource';
          } else {
            v.assignedTask = null;
            v.targetTile = null;
            v.state = 'idle';
          }
        } else {
          v.state = 'idle';
        }
      } else {
        moveUnitToward(sim, world, v, base.x, base.y, dt);
      }
    } else if (v.state === 'moving_to_building') {
      const b = getBuildingById(sim, v.targetBuildingId);
      if (!b) {
        refundPendingTraining(sim, v);
        v.assignedTask = null;
        v.targetBuildingId = null;
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }

      if (Math.hypot(b.x - v.x, b.y - v.y) <= b.radius + 0.85) {
        if (v.assignedTask === 'farm') {
          v.state = 'working_farm';
          v.workTimer = 0;
        } else if (v.assignedTask === 'mine') {
          v.state = 'working_mine';
          v.workTimer = 0;
        } else if (TRAIN_TASK_MAP[v.assignedTask]) {
          v.state = 'training';
          v.trainTimer = 0;
        } else {
          v.state = 'idle';
        }
      } else {
        moveUnitToward(sim, world, v, b.x, b.y, dt);
      }
    } else if (v.state === 'working_farm') {
      const b = getBuildingById(sim, v.targetBuildingId);
      if (!b) {
        v.assignedTask = null;
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }
      v.workTimer += dt;
      if (v.workTimer >= FARM_CYCLE_SECONDS) {
        v.workTimer -= FARM_CYCLE_SECONDS;
        const baseFood =
          getPlayerSocietyId(sim, v.ownerSlot) === 'china' ? FARM_FOOD_YIELD * 2 : FARM_FOOD_YIELD;
        const foodYield = baseFood * getRevolutionResourceMultiplier(sim, v.ownerSlot);
        player.resources.food += foodYield;
        recordStat(sim, v.ownerSlot, 'foodGathered', foodYield);
        sim.floatingTexts.push({
          x: b.x,
          y: b.y - b.radius - 0.3,
          text: tr('ft_plus_food', { n: foodYield }),
          color: '#f28b82',
          age: 0,
          duration: 1.5,
        });
        hudDirty = true;
      }
    } else if (v.state === 'working_mine') {
      const b = getBuildingById(sim, v.targetBuildingId);
      if (!b) {
        v.assignedTask = null;
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }
      v.workTimer += dt;
      if (v.workTimer >= MINE_CYCLE_SECONDS) {
        v.workTimer -= MINE_CYCLE_SECONDS;
        const baseIron =
          getPlayerSocietyId(sim, v.ownerSlot) === 'china' ? MINE_IRON_YIELD * 2 : MINE_IRON_YIELD;
        const ironYield = baseIron * getRevolutionResourceMultiplier(sim, v.ownerSlot);
        player.resources.iron += ironYield;
        recordStat(sim, v.ownerSlot, 'ironGathered', ironYield);
        hudDirty = true;
      }
    } else if (v.state === 'training') {
      const b = getBuildingById(sim, v.targetBuildingId);
      if (!b) {
        refundPendingTraining(sim, v);
        v.assignedTask = null;
        v.state = 'idle';
        return { worldDirty, hudDirty };
      }

      v.trainTimer += dt;
      if (v.trainTimer >= v.trainDuration) {
        const cfg = TRAIN_TASK_MAP[v.assignedTask];
        const newType = cfg ? cfg.unitType : 'melee';
        const def = UNIT_TYPES[newType];
        const soc = getPlayerSocietyId(sim, v.ownerSlot);

        // Transform villager into trained troop or Miner (applying current empire Troop Level!)
        const trainedLevel = getUnitLevel(sim, v.ownerSlot, newType);
        const trainedMaxHp = isWorkerType(newType)
          ? def.maxHp
          : getUnitEffectiveBaseMaxHp(sim, v.ownerSlot, newType, false);
        v.type = newType;
        v.level = trainedLevel;
        v.isMountedArcher = newType === 'archer' && soc === 'mongolia';
        v.label = v.isMountedArcher ? 'Mounted Archer' : def.name;
        v.hp = trainedMaxHp;
        v.maxHp = trainedMaxHp;
        v.popCost = def.popCost;
        v.assignedTask = null;
        v.targetBuildingId = null;
        v.targetGoldMineId = null;
        v.trainTimer = 0;
        v.trainDuration = 0;
        v.trainIronPaid = 0;
        v.trainGoldPaid = 0;
        v.state = 'idle';
        v.paused = false;
        recordStat(sim, v.ownerSlot, 'unitsTrained', 1);
        updatePeakPop(sim, v.ownerSlot);

        // Newly trained Miners immediately seek the nearest active Gold Mountain!
        if (newType === 'miner') {
          const gm = findNearestGoldMine(sim, v.x, v.y);
          if (gm) {
            v.assignedTask = 'mine_gold';
            v.targetGoldMineId = gm.id;
            v.state = 'moving_to_gold';
          }
        }

        sim.floatingTexts.push({
          x: b.x,
          y: b.y - b.radius - 0.5,
          text: tr('ft_unit_ready', { name: uName(v.type, v.isMountedArcher, v.label) }),
          color: '#f2d586',
          age: 0,
          duration: 1.7,
        });
        if (window.AOE_AUDIO && v.ownerSlot === (sim.localSlot || 1)) {
          window.AOE_AUDIO.play('train', { gain: 0.88 });
        }
        hudDirty = true;
      }
    }

    return { worldDirty, hudDirty };
  }

  function updateMiner(sim, m, player, dt) {
    const world = sim.world;
    let worldDirty = false;
    let hudDirty = false;

    if (m.state === 'moving' && m.moveDest) {
      const arrived = moveUnitToward(sim, world, m, m.moveDest.x, m.moveDest.y, dt);
      if (arrived) {
        m.moveDest = null;
        m.state = 'idle';
      }
      return { worldDirty, hudDirty };
    }

    if (m.state === 'moving_to_gold') {
      let gm = getGoldMineById(sim, m.targetGoldMineId);
      if (!gm || gm.goldRemaining <= 0) {
        gm = findNearestGoldMine(sim, m.x, m.y);
        if (!gm) {
          m.assignedTask = null;
          m.targetGoldMineId = null;
          m.state = 'idle';
          return { worldDirty, hudDirty };
        }
        m.targetGoldMineId = gm.id;
      }

      if (Math.hypot(gm.x - m.x, gm.y - m.y) <= gm.radius + 0.85) {
        m.state = 'mining_gold';
        m.gatherTimer = 0;
        m.workTimer = 0;
        m.facing = gm.x >= m.x ? 1 : -1;
      } else {
        moveUnitToward(sim, world, m, gm.x, gm.y, dt);
      }
      return { worldDirty, hudDirty };
    }

    if (m.state === 'mining_gold') {
      const gm = getGoldMineById(sim, m.targetGoldMineId);
      if (!gm || gm.goldRemaining <= 0) {
        m.gatherTimer = 0;
        m.targetGoldMineId = null;
        m.state = m.assignedTask === 'mine_gold' ? 'moving_to_gold' : 'idle';
        return { worldDirty, hudDirty };
      }

      m.facing = gm.x >= m.x ? 1 : -1;
      m.gatherTimer += dt;
      m.workTimer = (m.workTimer || 0) + dt;
      if (m.workTimer >= 0.85) {
        m.workTimer = 0;
        pushVisualEvent(sim, { kind: 'chips', x: gm.x, y: gm.y, color: '#f6e05e' });
      }
      if (m.gatherTimer >= GOLD_MINE_DURATION) {
        const extracted = Math.min(GOLD_PER_TRIP, gm.goldRemaining);
        gm.goldRemaining = Math.max(0, gm.goldRemaining - extracted);
        m.gatherTimer = 0;
        const isChinaMiner = getPlayerSocietyId(sim, m.ownerSlot) === 'china';
        const baseGoldYield = isChinaMiner
          ? extracted >= GOLD_PER_TRIP
            ? CHINA_GOLD_PER_TRIP
            : extracted + 1
          : extracted;
        m.carrying = { type: 'gold', amount: baseGoldYield * getRevolutionResourceMultiplier(sim, m.ownerSlot) };
        pushVisualEvent(sim, { kind: 'chips', x: gm.x, y: gm.y, color: '#fde047' });
        if (gm.goldRemaining <= 0) {
          clearGoldMineTiles(sim, gm);
          // Immediately respawn a fresh 4-tile 500-Gold Mountain elsewhere on the map!
          const respawned = spawnNewGoldMountain(world, sim.buildings, gm.x, gm.y);
          if (respawned) {
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                markTileDirty(sim, respawned.tx + dx, respawned.ty + dy);
              }
            }
            sim.floatingTexts.push({
              x: respawned.x,
              y: respawned.y - 1.2,
              text: tr('ft_gold_spawned'),
              color: '#fde047',
              age: 0,
              duration: 2.2,
            });
          }
          sim.floatingTexts.push({
            x: gm.x,
            y: gm.y - 1.2,
            text: respawned ? tr('ft_gold_depleted_respawn') : tr('ft_gold_depleted'),
            color: '#f6e05e',
            age: 0,
            duration: 2.2,
          });
          worldDirty = true;
        }
        m.state = 'returning_gold';
        hudDirty = true;
      }
      return { worldDirty, hudDirty };
    }

    if (m.state === 'returning_gold') {
      const dropoff = findNearestGoldDropoff(sim, m.ownerSlot, m.x, m.y);
      if (!dropoff) {
        m.state = 'idle';
        return { worldDirty, hudDirty };
      }
      if (Math.hypot(dropoff.x - m.x, dropoff.y - m.y) <= dropoff.radius + 0.95) {
        if (m.carrying && m.carrying.amount > 0) {
          player.resources.gold += m.carrying.amount;
          recordStat(sim, m.ownerSlot, 'goldGathered', m.carrying.amount);
          sim.floatingTexts.push({
            x: dropoff.x,
            y: dropoff.y - dropoff.radius - 0.5,
            text: tr('ft_plus_gold', { n: m.carrying.amount }),
            color: '#f6e05e',
            age: 0,
            duration: 1.5,
          });
          m.carrying = null;
          hudDirty = true;
        }
        if (m.assignedTask === 'mine_gold') {
          let gm = getGoldMineById(sim, m.targetGoldMineId);
          if (!gm || gm.goldRemaining <= 0) {
            gm = findNearestGoldMine(sim, m.x, m.y);
          }
          if (gm) {
            m.targetGoldMineId = gm.id;
            m.state = 'moving_to_gold';
          } else {
            m.assignedTask = null;
            m.targetGoldMineId = null;
            m.state = 'idle';
          }
        } else {
          m.state = 'idle';
        }
      } else {
        moveUnitToward(sim, world, m, dropoff.x, dropoff.y, dt);
      }
      return { worldDirty, hudDirty };
    }

    return { worldDirty, hudDirty };
  }

  function updateMilitaryUnit(sim, u, dt) {
    const world = sim.world;
    const def = UNIT_TYPES[u.type];

    if (u.state === 'moving' && u.moveDest) {
      // On 'go' mode: move to destination AND attack any enemy troop, villager, or building seen along the way
      // On 'attack' mode: ignore everything until reaching the destination
      if (u.moveMode !== 'attack') {
        const seen = findNearestEnemyTarget(sim, u.ownerSlot, u.x, u.y, AUTO_AGGRO_RANGE);
        if (seen) {
          if (seen.kind === 'unit') u.attackTargetUnitId = seen.target.id;
          else u.attackTargetBuildingId = seen.target.id;
          u.state = 'attacking';
          return;
        }
      }

      const arrived = moveUnitToward(sim, world, u, u.moveDest.x, u.moveDest.y, dt);
      if (u._blockedByWall && u._blockedByWall.hp > 0) {
        u.attackTargetUnitId = null;
        u.attackTargetBuildingId = u._blockedByWall.id;
        u._blockedByWall = null;
        u.state = 'attacking';
        return;
      }
      if (arrived) {
        u.moveDest = null;
        u.moveMode = 'go';
        u.state = 'idle';
        const atDest = findNearestEnemyTarget(sim, u.ownerSlot, u.x, u.y, AUTO_AGGRO_RANGE);
        if (atDest) {
          if (atDest.kind === 'unit') u.attackTargetUnitId = atDest.target.id;
          else u.attackTargetBuildingId = atDest.target.id;
          u.state = 'attacking';
        }
      }
      return;
    }

    if (u.state === 'attacking') {
      let targetX = null;
      let targetY = null;
      let targetRadius = 0.5;
      let tUnit = null;
      let tBld = null;

      if (u.attackTargetUnitId) {
        tUnit = getUnitById(sim, u.attackTargetUnitId);
        if (tUnit && tUnit.hp > 0 && arePlayersEnemies(sim, u.ownerSlot, tUnit.ownerSlot)) {
          targetX = tUnit.x;
          targetY = tUnit.y;
          targetRadius = 0.5;
        } else {
          u.attackTargetUnitId = null;
          tUnit = null;
        }
      } else if (u.attackTargetBuildingId) {
        tBld = getBuildingById(sim, u.attackTargetBuildingId);
        if (tBld && tBld.hp > 0 && arePlayersEnemies(sim, u.ownerSlot, tBld.ownerSlot)) {
          targetX = tBld.x;
          targetY = tBld.y;
          targetRadius = tBld.radius;
        } else {
          u.attackTargetBuildingId = null;
          tBld = null;
        }
      }

      if (targetX === null) {
        const next = findNearestEnemyTarget(sim, u.ownerSlot, u.x, u.y, AUTO_AGGRO_RANGE);
        if (next) {
          if (next.kind === 'unit') u.attackTargetUnitId = next.target.id;
          else u.attackTargetBuildingId = next.target.id;
        } else if (u.moveDest) {
          u.state = 'moving';
        } else {
          u.state = 'idle';
        }
        return;
      }

      const dist = Math.hypot(targetX - u.x, targetY - u.y);
      const effRange = getEffectiveRange(world, u) + targetRadius;

      if (dist > effRange) {
        moveUnitToward(sim, world, u, targetX, targetY, dt);
        if (u._blockedByWall && u._blockedByWall.hp > 0 && u._blockedByWall.id !== u.attackTargetBuildingId) {
          u.attackTargetUnitId = null;
          u.attackTargetBuildingId = u._blockedByWall.id;
          u._blockedByWall = null;
        }
      } else {
        u.facing = targetX >= u.x ? 1 : -1;
        if (u.attackCooldownTimer <= 0) {
          u.attackCooldownTimer = def.attackCooldown;
          u.attackAnimTimer = 0.34;
          u._lastCombatTime = sim.elapsed;

          const effAttack = getUnitAttack(sim, u);
          if (u.type === 'archer' || u.type === 'priest') {
            sim.projectiles.push({
              id: sim.nextProjId++,
              attackerId: u.id,
              attackerType: u.type,
              ownerSlot: u.ownerSlot,
              startX: u.x,
              startY: u.y,
              x: u.x,
              y: u.y,
              destX: targetX,
              destY: targetY,
              targetUnitId: tUnit ? tUnit.id : null,
              targetBuildingId: tBld ? tBld.id : null,
              speed: u.type === 'priest' ? 11 : 14,
              damage: effAttack,
              angle: Math.atan2(targetY - u.y, targetX - u.x),
            });
            pushVisualEvent(sim, { kind: 'arrow_shot', x: u.x, y: u.y, attackerType: u.type });
          } else {
            const ownerP = getPlayerBySlot(sim, u.ownerSlot);
            pushVisualEvent(sim, {
              kind: 'slash',
              x: u.x + (targetX - u.x) * 0.45,
              y: u.y + (targetY - u.y) * 0.45,
              angle: Math.atan2(targetY - u.y, targetX - u.x),
              unitType: u.type,
              color: ownerP ? ownerP.color.hex : '#f8fafc',
            });
            if (tUnit) {
              applyDamageToUnit(sim, tUnit, effAttack, u, u.type, u.ownerSlot);
            } else if (tBld) {
              // Lv.3 Mali Elephant Rider Siege Trample: +4.0 bonus damage vs Buildings & Walls
              const bldBonus = u.type === 'elephant_rider' && (u.level || 1) >= 3 ? 4.0 : 0;
              applyDamageToBuilding(sim, tBld, effAttack + bldBonus, u.ownerSlot);
            }
          }
        }
      }
      return;
    }

    // Idle military units auto-engage nearby enemies
    const nearby = findNearestEnemyTarget(sim, u.ownerSlot, u.x, u.y, AUTO_AGGRO_RANGE);
    if (nearby) {
      if (nearby.kind === 'unit') u.attackTargetUnitId = nearby.target.id;
      else u.attackTargetBuildingId = nearby.target.id;
      u.state = 'attacking';
    }
  }

  function getUnitStatusText(u, sim) {
    if (u.type === 'miner') {
      const prefix = u.paused ? tr('st_paused_prefix') : '';
      if (u.state === 'moving') return `${prefix}${tr('st_walking')}`;
      if (u.state === 'moving_to_gold') return `${prefix}${tr('st_to_gold')}`;
      if (u.state === 'mining_gold') {
        const pct = Math.round((u.gatherTimer / GOLD_MINE_DURATION) * 100);
        const isChinaMiner = sim ? getPlayerSocietyId(sim, u.ownerSlot) === 'china' : false;
        const resMult = sim ? getRevolutionResourceMultiplier(sim, u.ownerSlot) : 1;
        const amt = (isChinaMiner ? CHINA_GOLD_PER_TRIP : GOLD_PER_TRIP) * resMult;
        return `${prefix}${tr('st_mining_gold', { amt, pct })}`;
      }
      if (u.state === 'returning_gold') return `${prefix}${tr('st_returning_gold')}`;
      return `${prefix}${tr('idle')}`;
    }

    if (u.type !== 'villager') {
      if (u.undead) return tr('st_mummy', { sec: Math.max(0, u.undeadTimer).toFixed(1) });
      if (u.state === 'attacking') return tr('st_combat');
      if (u.state === 'moving') {
        return u.moveMode === 'attack' ? tr('st_attack_rush') : tr('st_go_engage');
      }
      return tr('st_guard');
    }

    const isChina = sim ? getPlayerSocietyId(sim, u.ownerSlot) === 'china' : false;
    const prefix = u.paused ? tr('st_paused_prefix') : '';
    if (u.state === 'moving') return `${prefix}${tr('st_walking')}`;
    if (u.state === 'gathering') {
      const pct = Math.round((u.gatherTimer / GATHER_DURATION) * 100);
      return `${prefix}${u.assignedTask === 'chop' ? tr('st_chopping', { pct }) : tr('st_berries', { pct })}`;
    }
    if (u.state === 'returning') return `${prefix}${tr('st_returning')}`;
    if (u.state === 'moving_to_resource') {
      return `${prefix}${u.assignedTask === 'chop' ? tr('st_to_trees') : tr('st_to_berries')}`;
    }
    if (u.state === 'moving_to_building') {
      if (vTaskIsTrain(u.assignedTask)) return `${prefix}${tr('st_to_train')}`;
      return `${prefix}${u.assignedTask === 'farm' ? tr('st_to_farm') : tr('st_to_mine')}`;
    }
    if (u.state === 'working_farm') {
      const pct = Math.round((u.workTimer / FARM_CYCLE_SECONDS) * 100);
      const resMult = sim ? getRevolutionResourceMultiplier(sim, u.ownerSlot) : 1;
      const yieldAmt = (isChina ? FARM_FOOD_YIELD * 2 : FARM_FOOD_YIELD) * resMult;
      return `${prefix}${tr('st_farming', { amt: yieldAmt, pct })}`;
    }
    if (u.state === 'working_mine') {
      const resMult = sim ? getRevolutionResourceMultiplier(sim, u.ownerSlot) : 1;
      const rate = (isChina ? 2 : 1) * resMult;
      return `${prefix}${tr('st_mining', { rate })}`;
    }
    if (u.state === 'moving_to_build' || u.state === 'constructing') {
      const b = getBuildingById(sim, u.buildTargetId);
      const bLbl = b ? bName(b.type, getBuildingDef(b.type)?.name || b.type) : '';
      const rem = b ? Math.max(0, (b.buildDuration || BUILDING_CONSTRUCTION_TIME) - (b.buildProgress || 0)).toFixed(1) : '0.0';
      return `${prefix}${u.state === 'constructing' ? tr('st_building', { name: bLbl, rem }) : tr('st_walking_build', { name: bLbl })}`;
    }
    if (u.state === 'moving_to_repair' || u.state === 'repairing') {
      const b = getBuildingById(sim, u.buildTargetId);
      const bLbl = b ? bName(b.type, getBuildingDef(b.type)?.name || b.type) : '';
      return `${prefix}${u.state === 'repairing' ? tr('st_repairing', { name: bLbl }) : tr('st_walking_repair', { name: bLbl })}`;
    }
    if (u.state === 'moving_to_dismantle') {
      const b = getBuildingById(sim, u.buildTargetId);
      const bLbl = b ? bName(b.type, getBuildingDef(b.type)?.name || b.type) : '';
      return `${prefix}${tr('st_moving_building', { name: bLbl })}`;
    }
    if (u.state === 'training') {
      const rem = Math.max(0, u.trainDuration - u.trainTimer).toFixed(1);
      const spec = TRAIN_TASK_MAP[u.assignedTask];
      const uLbl = spec ? uName(spec.unitType, false, UNIT_TYPES[spec.unitType]?.name || 'Troop') : 'Troop';
      return `${prefix}${tr('st_training', { unit: uLbl, rem })}`;
    }
    return `${prefix}${tr('idle')}`;
  }

  function vTaskIsTrain(task) {
    return Boolean(TRAIN_TASK_MAP[task]);
  }

  // --- Multiplayer Authoritative Host Command Execution & Snapshot Sync ---

  function executeRemoteCommand(sim, senderSlot, action, payload) {
    if (!sim || !senderSlot || sim.matchWinnerSlot !== null) return { ok: false };
    const p = getPlayerBySlot(sim, senderSlot);
    if (!p || p.eliminated) return { ok: false };
    const data = payload || {};

    switch (action) {
      case 'place_building':
        return placeBuilding(sim, senderSlot, data.typeId, Number(data.x), Number(data.y));

      case 'repair_building':
        return commandRepairBuilding(sim, senderSlot, data.buildingId);

      case 'move_building':
        return commandMoveBuilding(sim, senderSlot, data.buildingId, Number(data.x), Number(data.y));

      case 'queue_villager': {
        const b = getBuildingById(sim, data.buildingId);
        if (!b || b.ownerSlot !== senderSlot) return { ok: false };
        return queueVillagerAtBase(sim, b.id);
      }

      case 'queue_building_train':
        return queueBuildingTrain(sim, senderSlot, data.buildingId, data.task);

      case 'research_unit_upgrade':
        return startUnitLevelResearch(sim, senderSlot, data.buildingId, data.unitType);

      case 'assign_villager': {
        const v = getUnitById(sim, data.unitId);
        if (!v || v.ownerSlot !== senderSlot || v.type !== 'villager') return { ok: false };
        return assignVillagerTask(sim, v.id, data.task);
      }

      case 'assign_miner': {
        const m = getUnitById(sim, data.unitId);
        if (!m || m.ownerSlot !== senderSlot || m.type !== 'miner') return { ok: false };
        return assignMinerTask(sim, m.id, data.task);
      }

      case 'pause_villager': {
        const v = getUnitById(sim, data.unitId);
        if (!v || v.ownerSlot !== senderSlot || !isWorkerType(v.type)) return { ok: false };
        v.paused = Boolean(data.paused);
        return { ok: true };
      }

      case 'move_villager': {
        const v = getUnitById(sim, data.unitId);
        if (!v || v.ownerSlot !== senderSlot || v.type !== 'villager') return { ok: false };
        return { ok: commandVillagerMove(sim, v.id, Number(data.x), Number(data.y)) };
      }

      case 'move_miner': {
        const m = getUnitById(sim, data.unitId);
        if (!m || m.ownerSlot !== senderSlot || m.type !== 'miner') return { ok: false };
        return { ok: commandMinerMove(sim, m.id, Number(data.x), Number(data.y)) };
      }

      case 'move_unit': {
        const u = getUnitById(sim, data.unitId);
        if (!u || u.ownerSlot !== senderSlot || isWorkerType(u.type)) return { ok: false };
        return { ok: commandUnitMove(sim, u.id, Number(data.x), Number(data.y), data.mode || 'go') };
      }

      case 'attack_unit': {
        const u = getUnitById(sim, data.unitId);
        if (!u || u.ownerSlot !== senderSlot || isWorkerType(u.type)) return { ok: false };
        return { ok: commandUnitAttackUnit(sim, u.id, data.targetUnitId) };
      }

      case 'attack_building': {
        const u = getUnitById(sim, data.unitId);
        if (!u || u.ownerSlot !== senderSlot || isWorkerType(u.type)) return { ok: false };
        return { ok: commandUnitAttackBuilding(sim, u.id, data.targetBuildingId) };
      }

      case 'stop_unit': {
        const u = getUnitById(sim, data.unitId);
        if (!u || u.ownerSlot !== senderSlot || isWorkerType(u.type)) return { ok: false };
        return { ok: stopMilitaryUnit(sim, u.id) };
      }

      case 'send_tribute':
        return sendResourceTribute(sim, senderSlot, Number(data.toSlot), data.resourceType, Number(data.amount));

      case 'command_squad_move': {
        const ids = Array.isArray(data.unitIds) ? data.unitIds.slice(0, MAX_SQUAD_SIZE) : [];
        return {
          ok: commandUnitsMoveFormation(sim, senderSlot, ids, Number(data.x), Number(data.y), data.mode || 'go'),
        };
      }

      case 'stop_squad': {
        const ids = Array.isArray(data.unitIds) ? data.unitIds.slice(0, MAX_SQUAD_SIZE) : [];
        for (const id of ids) {
          const u = getUnitById(sim, id);
          if (!u || u.ownerSlot !== senderSlot) continue;
          if (u.type === 'villager') assignVillagerTask(sim, u.id, 'stop');
          else if (u.type === 'miner') assignMinerTask(sim, u.id, 'stop');
          else stopMilitaryUnit(sim, u.id);
        }
        return { ok: true };
      }

      default:
        return { ok: false };
    }
  }

  function convertPlayerToAi(sim, slot) {
    const p = getPlayerBySlot(sim, slot);
    if (!p || p.control === 'ai') return;
    p.control = 'ai';
    if (sim.ai && sim.ai.perPlayer && !sim.ai.perPlayer[slot]) {
      sim.ai.perPlayer[slot] = {
        decisionTimer: 1.0,
        buildCooldown: 2.0,
        spawnCooldown: 2.0,
        trainCooldown: 2.0,
        raidCooldown: 30.0,
        raidWaveIndex: 0,
        buildAngleCursor: (slot * 1.7) % (Math.PI * 2),
      };
    }
  }

  function restorePlayerToHuman(sim, slot) {
    const p = getPlayerBySlot(sim, slot);
    if (!p) return false;
    p.control = 'human';
    if (sim.ai && sim.ai.perPlayer) {
      delete sim.ai.perPlayer[slot];
    }
    return true;
  }

  function createSnapshot(sim, opts) {
    const world = sim.world;
    const fullWorld = Boolean(opts && opts.fullWorld);
    if (!sim._initialTrees || sim._initialTrees.length !== world.trees.length) {
      sim._initialTrees = new Uint8Array(world.trees);
      sim._initialBushes = new Uint8Array(world.bushes);
    }
    if (!sim._lastSentTrees || sim._lastSentTrees.length !== world.trees.length) {
      sim._lastSentTrees = new Uint8Array(world.trees);
      sim._lastSentBushes = new Uint8Array(world.bushes);
    }

    const treeDiffs = [];
    const bushDiffs = [];
    const trees = world.trees;
    const bushes = world.bushes;
    if (fullWorld) {
      // Full delta relative to deterministic initial seed terrain (used on guest rejoin!)
      const initT = sim._initialTrees;
      const initB = sim._initialBushes;
      for (let i = 0; i < trees.length; i++) {
        if (trees[i] !== initT[i]) treeDiffs.push(i, trees[i]);
        if (bushes[i] !== initB[i]) bushDiffs.push(i, bushes[i]);
      }
    } else {
      const lastT = sim._lastSentTrees;
      const lastB = sim._lastSentBushes;
      for (let i = 0; i < trees.length; i++) {
        if (trees[i] !== lastT[i]) {
          lastT[i] = trees[i];
          treeDiffs.push(i, trees[i]);
        }
        if (bushes[i] !== lastB[i]) {
          lastB[i] = bushes[i];
          bushDiffs.push(i, bushes[i]);
        }
      }
    }

    const goldMines = world.goldMines || [];
    if (typeof sim._initialGoldMineCount !== 'number') {
      sim._initialGoldMineCount = goldMines.length;
    }
    if (!sim._lastSentGold) {
      sim._lastSentGold = goldMines.map((g) => g.goldRemaining);
    }
    const newGoldMines = [];
    const goldDiffs = [];
    const newStartIdx = fullWorld ? sim._initialGoldMineCount : sim._lastSentGold.length;
    for (let i = newStartIdx; i < goldMines.length; i++) {
      const gm = goldMines[i];
      if (!gm) continue;
      newGoldMines.push({ i: gm.index, tx: gm.tx, ty: gm.ty, r: gm.goldRemaining, m: gm.maxGold });
    }
    while (sim._lastSentGold.length < goldMines.length) {
      sim._lastSentGold.push(goldMines[sim._lastSentGold.length].goldRemaining);
    }
    for (let i = 0; i < goldMines.length; i++) {
      const cur = goldMines[i].goldRemaining;
      if (fullWorld) {
        if (i < sim._initialGoldMineCount && cur !== goldMines[i].maxGold) goldDiffs.push(i, cur);
      } else if (cur !== sim._lastSentGold[i]) {
        sim._lastSentGold[i] = cur;
        goldDiffs.push(i, cur);
      }
    }

    sim._snapshotSeq = (sim._snapshotSeq || 0) + 1;
    const r2 = (n) => Math.round(n * 100) / 100;
    const snap = {
      seq: sim._snapshotSeq,
      e: r2(sim.elapsed),
      ut: r2(sim.upkeepTimer),
      mw: sim.matchWinnerSlot,
      mwt: sim.matchWinningTeam,
      mr: sim.matchWinReason || '',
      tn: (sim.tributeLog || []).slice(-4),
      tl: Array.isArray(sim.techTimeline) ? sim.techTimeline : [],
      p: sim.players.map((pl) => {
        const st = pl.stats || createInitialPlayerStats();
        return {
          s: pl.slot,
          w: pl.resources.wood,
          i: pl.resources.iron,
          g: pl.resources.gold || 0,
          f: pl.resources.food,
          el: pl.eliminated ? 1 : 0,
          ul: pl.unitLevels || createDefaultUnitLevels(),
          st: [
            st.kills || 0,
            st.deaths || 0,
            Math.round(st.damageDealt || 0),
            st.buildingsDestroyed || 0,
            st.conversions || 0,
            Math.round(st.woodGathered || 0),
            Math.round(st.ironGathered || 0),
            Math.round(st.goldGathered || 0),
            Math.round(st.foodGathered || 0),
            Math.round(st.tributeSent || 0),
            Math.round(st.tributeReceived || 0),
            st.peakPop || 2,
            st.unitsTrained || 0,
            st.buildingsBuilt || 0,
          ],
        };
      }),
      b: sim.buildings.map((b) => {
        const o = {
          id: b.id,
          t: b.type,
          o: b.ownerSlot,
          x: r2(b.x),
          y: r2(b.y),
          r: b.radius,
          hp: Math.ceil(b.hp),
          mhp: b.maxHp,
        };
        if (b.spawnQueue) o.sq = b.spawnQueue;
        if (b.spawnTimer) o.st = r2(b.spawnTimer);
        if (Array.isArray(b.spawnOrders) && b.spawnOrders.length > 0) {
          o.so = b.spawnOrders.map((ord) => (ord ? { tb: ord.targetBuildingId, tk: ord.task, pc: ord.popCost || 1 } : null));
        }
        if (b.facing === -1) o.fa = -1;
        if (b.underConstruction) {
          o.uc = 1;
          o.bp = r2(b.buildProgress || 0);
          o.bd = b.buildDuration || BUILDING_CONSTRUCTION_TIME;
          if (b.selfConstructing) o.sc = 1;
        }
        if (b.relocating) o.rl = 1;
        if (b.repairerUnitId) o.rp = 1;
        if (b.builderUnitId) o.bi = 1;
        if (b.researchTask) {
          o.rt = b.researchTask;
          o.rlv = b.researchTargetLevel || 2;
          o.rtm = r2(b.researchTimer || 0);
          o.rdu = r2(b.researchDuration || 35);
        }
        return o;
      }),
      u: sim.units.map((u) => {
        const o = {
          id: u.id,
          l: u.label,
          t: u.type,
          o: u.ownerSlot,
          x: r2(u.x),
          y: r2(u.y),
          hp: Math.ceil(u.hp),
          mhp: u.maxHp,
          pc: u.popCost,
          st: u.state,
        };
        if (u.facing === -1) o.fa = -1;
        if (u.assignedTask) o.at = u.assignedTask;
        if (u.targetBuildingId) o.tb = u.targetBuildingId;
        if (u.carrying) o.c = u.carrying.type;
        if ((u.state === 'gathering' || u.state === 'mining_gold') && u.gatherTimer) o.gt = r2(u.gatherTimer);
        if (u.state === 'working_farm' && u.workTimer) o.wt = r2(u.workTimer);
        if (u.state === 'training' && u.trainTimer) {
          o.tt = r2(u.trainTimer);
          o.td = r2(u.trainDuration);
        }
        if (u.attackAnimTimer > 0) o.aa = r2(u.attackAnimTimer);
        if (u.hitFlashTimer > 0) o.hf = 1;
        if (u.paused) o.pa = 1;
        if (u.isMountedArcher) o.ma = 1;
        if (u.undead) {
          o.un = 1;
          o.ut = r2(u.undeadTimer);
        }
        if (u.phalanxActive) o.ph = 1;
        if (u.siegeCastleBuff) o.scb = 1;
        if ((u.level || 1) > 1) o.lv = u.level;
        if (u.moveMode && u.moveMode !== 'go') o.mm = u.moveMode;
        return o;
      }),
      pr: sim.projectiles.map((pr) => ({
        x: r2(pr.x),
        y: r2(pr.y),
        a: r2(pr.angle),
        t: pr.attackerType || 'archer',
      })),
    };
    if (treeDiffs.length > 0) snap.td = treeDiffs;
    if (bushDiffs.length > 0) snap.bd = bushDiffs;
    if (newGoldMines.length > 0) snap.gmn = newGoldMines;
    if (goldDiffs.length > 0) snap.gm = goldDiffs;
    if (sim.revolutionBonusPopCap > 0) snap.rbc = sim.revolutionBonusPopCap;
    if (sim.matchWinnerSlot !== null || sim.matchWinningTeam !== null) {
      if (Array.isArray(sim.powerHistory) && sim.powerHistory.length > 0) snap.ph = sim.powerHistory;
      if (Array.isArray(sim.powerEvents) && sim.powerEvents.length > 0) snap.pe = sim.powerEvents;
    }
    return snap;
  }

  function applySnapshot(sim, snap) {
    if (!sim || !snap) return { worldDirty: false, hudDirty: false, ended: false };
    const world = sim.world;
    const localSlot = sim.localSlot || 1;
    let worldDirty = false;

    sim.elapsed = snap.e || 0;
    sim.upkeepTimer = snap.ut || 0;
    sim.matchWinnerSlot = snap.mw !== undefined ? snap.mw : null;
    sim.matchWinningTeam = snap.mwt !== undefined ? snap.mwt : null;
    sim.matchWinReason = snap.mr || '';
    if (snap.rbc !== undefined) sim.revolutionBonusPopCap = snap.rbc || 0;
    if (Array.isArray(snap.tn)) {
      sim.tributeLog = snap.tn;
    }

    // Apply player resources, troop levels & elimination state
    if (Array.isArray(snap.tl)) {
      sim.techTimeline = snap.tl;
    }
    if (Array.isArray(snap.p)) {
      for (const ps of snap.p) {
        const pl = getPlayerBySlot(sim, ps.s);
        if (!pl) continue;
        pl.resources.wood = ps.w;
        pl.resources.iron = ps.i;
        pl.resources.gold = ps.g || 0;
        pl.resources.food = ps.f;
        pl.eliminated = Boolean(ps.el);
        if (ps.ul && typeof ps.ul === 'object') {
          pl.unitLevels = Object.assign(createDefaultUnitLevels(), ps.ul);
        }
        if (Array.isArray(ps.st) && ps.st.length >= 14) {
          pl.stats = {
            kills: ps.st[0],
            deaths: ps.st[1],
            damageDealt: ps.st[2],
            buildingsDestroyed: ps.st[3],
            conversions: ps.st[4],
            woodGathered: ps.st[5],
            ironGathered: ps.st[6],
            goldGathered: ps.st[7],
            foodGathered: ps.st[8],
            tributeSent: ps.st[9],
            tributeReceived: ps.st[10],
            peakPop: ps.st[11],
            unitsTrained: ps.st[12],
            buildingsBuilt: ps.st[13],
          };
        }
      }
    }

    // Apply tree/bush diffs (flora-only invalidation — zero terrain chunk rebuild!)
    if (Array.isArray(snap.td) && snap.td.length > 0) {
      for (let i = 0; i < snap.td.length; i += 2) {
        const idx = snap.td[i];
        const val = snap.td[i + 1];
        world.trees[idx] = val;
        if (val === 0 && world.terrain[idx] === TERRAIN.FOREST) world.terrain[idx] = TERRAIN.LAND;
        markFloraTileDirty(sim, idx % world.width, Math.floor(idx / world.width));
      }
      worldDirty = true;
    }
    if (Array.isArray(snap.bd) && snap.bd.length > 0) {
      for (let i = 0; i < snap.bd.length; i += 2) {
        const idx = snap.bd[i];
        world.bushes[idx] = snap.bd[i + 1];
        markFloraTileDirty(sim, idx % world.width, Math.floor(idx / world.width));
      }
      worldDirty = true;
    }
    if (Array.isArray(snap.gmn) && snap.gmn.length > 0 && world.goldMines) {
      for (let k = 0; k < snap.gmn.length; k++) {
        const g = snap.gmn[k];
        if (!world.goldMines[g.i]) {
          stampGoldMountain(world, g.tx, g.ty, g.i, g.r, g.m);
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
              markTileDirty(sim, g.tx + dx, g.ty + dy);
            }
          }
        }
      }
      worldDirty = true;
    }
    if (Array.isArray(snap.gm) && snap.gm.length > 0 && world.goldMines) {
      for (let i = 0; i < snap.gm.length; i += 2) {
        const gmIdx = snap.gm[i];
        const rem = snap.gm[i + 1];
        const gm = world.goldMines[gmIdx];
        if (gm) {
          gm.goldRemaining = rem;
          if (rem <= 0) clearGoldMineTiles(sim, gm);
        }
      }
      worldDirty = true;
    }

    // Rebuild buildings & reveal local Fog of War for new local buildings
    const prevBuildingIds = new Set(sim.buildings.map((b) => b.id));
    if (Array.isArray(snap.b)) {
      if (snap.b.length !== sim.buildings.length) worldDirty = true;
      sim.buildings = snap.b.map((bs) => {
        if (arePlayersAllied(sim, bs.o, localSlot) && !prevBuildingIds.has(bs.id)) {
          revealCircle(world, Math.floor(bs.x), Math.floor(bs.y), 12);
          worldDirty = true;
        }
        return {
          id: bs.id,
          type: bs.t,
          ownerSlot: bs.o,
          x: bs.x,
          y: bs.y,
          radius: bs.r,
          hp: bs.hp,
          maxHp: bs.mhp,
          spawnQueue: bs.sq || 0,
          spawnTimer: bs.st || 0,
          spawnOrders: Array.isArray(bs.so)
            ? bs.so.map((o) => (o ? { targetBuildingId: o.tb, task: o.tk, popCost: o.pc || 1 } : null))
            : [],
          facing: bs.fa || 1,
          underConstruction: Boolean(bs.uc),
          selfConstructing: Boolean(bs.sc),
          buildProgress: bs.bp || 0,
          buildDuration: bs.bd || BUILDING_CONSTRUCTION_TIME,
          relocating: Boolean(bs.rl),
          repairerUnitId: bs.rp ? 'remote' : null,
          builderUnitId: bs.bi ? 'remote' : null,
          researchTask: bs.rt || null,
          researchTargetLevel: bs.rlv || 0,
          researchTimer: bs.rtm || 0,
          researchDuration: bs.rdu || 0,
        };
      });
    }

    // Merge units preserving smooth interpolation targets (_netX, _netY)
    const prevUnits = new Map(sim.units.map((u) => [u.id, u]));
    const nextUnitIds = new Set();
    if (Array.isArray(snap.u)) {
      sim.units = snap.u.map((us) => {
        nextUnitIds.add(us.id);
        const old = prevUnits.get(us.id);
        const curX = old ? old.x : us.x;
        const curY = old ? old.y : us.y;
        const jump = Math.hypot(us.x - curX, us.y - curY) > 4.5;
        const nextX = jump ? us.x : curX;
        const nextY = jump ? us.y : curY;
        // Infer melee strike FX & SFX on Guests when a unit starts an attack swing
        if (
          old &&
          (us.aa || 0) > 0.2 &&
          (old.attackAnimTimer || 0) <= 0.14 &&
          !isWorkerType(us.t) &&
          us.t !== 'archer' &&
          us.t !== 'priest'
        ) {
          const ownerP = getPlayerBySlot(sim, us.o);
          pushVisualEvent(sim, {
            kind: 'slash',
            x: us.x + (us.fa || 1) * 0.45,
            y: us.y,
            angle: (us.fa || 1) >= 0 ? 0 : Math.PI,
            unitType: us.t,
            color: ownerP ? ownerP.color.hex : '#f8fafc',
          });
        }
        const uObj = {
          id: us.id,
          label: us.l,
          type: us.t,
          ownerSlot: us.o,
          x: nextX,
          y: nextY,
          _netX: us.x,
          _netY: us.y,
          lastTileX: old ? old.lastTileX : Math.floor(us.x),
          lastTileY: old ? old.lastTileY : Math.floor(us.y),
          facing: us.fa || 1,
          hp: us.hp,
          maxHp: us.mhp,
          popCost: us.pc,
          state: us.st,
          assignedTask: us.at || null,
          targetBuildingId: us.tb || null,
          carrying: us.c ? { type: us.c, amount: YIELD_PER_HARVEST } : null,
          gatherTimer: us.gt || 0,
          workTimer: us.wt || 0,
          trainTimer: us.tt || 0,
          trainDuration: us.td || 0,
          attackAnimTimer: us.aa || 0,
          hitFlashTimer: us.hf ? 0.14 : (old && old.hitFlashTimer > 0 ? Math.max(0, old.hitFlashTimer - 0.06) : 0),
          walkPhase: old ? old.walkPhase || 0 : 0,
          paused: Boolean(us.pa),
          isMountedArcher: Boolean(us.ma),
          undead: Boolean(us.un),
          undeadTimer: us.ut || 0,
          phalanxActive: Boolean(us.ph),
          siegeCastleBuff: Boolean(us.scb),
          level: us.lv || 1,
          moveMode: us.mm || 'go',
        };
        if (arePlayersAllied(sim, uObj.ownerSlot, localSlot)) {
          const tx = Math.floor(us.x);
          const ty = Math.floor(us.y);
          if (tx !== uObj.lastTileX || ty !== uObj.lastTileY) {
            uObj.lastTileX = tx;
            uObj.lastTileY = ty;
            revealCircle(world, tx, ty, UNIT_VISION_RADIUS);
            worldDirty = true;
          }
        }
        return uObj;
      });

      // Multiplayer Guest Parity: infer fallen corpses & dying SFX for disappeared combat/damaged units
      prevUnits.forEach((oldU, oldId) => {
        if (nextUnitIds.has(oldId)) return;
        // Skip villagers that were completing training into a military unit
        if (oldU.type === 'villager' && oldU.state === 'training') return;
        const ownerP = getPlayerBySlot(sim, oldU.ownerSlot);
        pushVisualEvent(sim, {
          kind: 'death',
          x: oldU.x,
          y: oldU.y,
          type: oldU.type,
          colorHex: ownerP ? ownerP.color.hex : '#888888',
          facing: oldU.facing || 1,
          isMountedArcher: Boolean(oldU.isMountedArcher),
          undead: Boolean(oldU.undead),
        });
      });
    }

    // Apply projectiles
    if (Array.isArray(snap.pr)) {
      sim.projectiles = snap.pr.map((pr, idx) => ({
        id: idx + 1,
        x: pr.x,
        y: pr.y,
        angle: pr.a,
        attackerType: pr.t,
      }));
    }

    // Prune invalid selections / squads
    if (sim.selectedUnitId && !getUnitById(sim, sim.selectedUnitId)) sim.selectedUnitId = null;
    if (sim.selectedBuildingId && !getBuildingById(sim, sim.selectedBuildingId)) sim.selectedBuildingId = null;
    pruneSquads(sim);

    if (Array.isArray(snap.ph) && snap.ph.length > 0) {
      sim.powerHistory = snap.ph;
    }
    if (Array.isArray(snap.pe) && snap.pe.length > 0) {
      sim.powerEvents = snap.pe;
    }
    const ended = !sim.gameOver && evaluateLocalGameOver(sim);
    if (!Array.isArray(snap.ph)) {
      recordPowerSample(sim, ended);
    }
    recordInfluenceMapFrame(sim, ended);
    return { worldDirty, hudDirty: true, ended };
  }

  function spawnTutorialUnit(sim, slot, unitType, x, y) {
    if (!sim || !sim.isTutorial || !sim.world) return null;
    const def = UNIT_TYPES[unitType] || UNIT_TYPES.melee;
    const ux = Math.max(3, Math.min(sim.world.width - 3, x));
    const uy = Math.max(3, Math.min(sim.world.height - 3, y));
    const label = unitType === 'villager' ? 'Villager' : def.name || 'Melee Troop';
    const u = createUnit(`u${sim.nextUnitId++}`, label, unitType, slot, ux, uy, def);
    sim.units.push(u);
    updatePeakPop(sim, slot);
    return u;
  }

  return {
    spawnTutorialUnit,
    GATHER_DURATION,
    YIELD_PER_HARVEST,
    GOLD_MINE_DURATION,
    GOLD_PER_TRIP,
    CHINA_GOLD_PER_TRIP,
    BASE_VILLAGER_SPAWN_TIME,
    BUILDING_CONSTRUCTION_TIME,
    BUILDING_RELOCATE_TIME,
    BUILDING_REPAIR_HP_PER_SEC,
    FARM_CYCLE_SECONDS,
    UPKEEP_INTERVAL,
    MAX_POP_CAP,
    MAX_SQUAD_SIZE,
    EGYPT_UNDEAD_DURATION,
    TRAIN_TASK_MAP,
    getBuildingDef,
    createSimulation,
    getPlayerBySlot,
    arePlayersAllied,
    arePlayersEnemies,
    getAlliedTeammates,
    sendResourceTribute,
    getPlayerSocietyId,
    canPlayerBuildType,
    getAvailableBuildingsForPlayer,
    hasCompletedBuilding,
    getMissingBuildingPrerequisite,
    isRevolutionBoss,
    getRevolutionResourceMultiplier,
    getRevolutionBuildTimeMultiplier,
    getRevolutionTroopHpBonus,
    isSiegeDefender,
    isSiegeAttacker,
    getBaseVillagerSpawnTime,
    getUnitTrainTime,
    getUnitTrainGoldCost,
    isSiegeCastleWallTile,
    isInsideSiegeCastle,
    getBuildingRepairRate,
    SIEGE_ATTACKER_TIME_MULT,
    SIEGE_CASTLE_WALL_HP,
    SIEGE_CASTLE_WALL_REBUILD_TIME,
    SIEGE_CASTLE_WALL_REPAIR_HP_PER_SEC,
    SIEGE_CASTLE_TROOP_HP_MULT,
    getPlayerMaxPopCap,
    getUnitIronUpkeep,
    getUnitSpeed,
    getUnitLevel,
    getUnitLevelBonus,
    getUnitEffectiveBaseMaxHp,
    getUnitAttack,
    getUpgradeableUnitTypesForPlayer,
    isUnitTypeResearching,
    startUnitLevelResearch,
    getUnitById,
    getBuildingById,
    getPlayerPopulation,
    getPlayerPopCap,
    getPendingVillagerSpawns,
    getPendingTrainPopIncrease,
    getPendingCavalryPopIncrease,
    getOwnedBuildings,
    findNearestOwnedBuilding,
    isWorkBuildingOccupied,
    findNearestAvailableWorkBuilding,
    snapBuildingPos,
    checkArcherTowerProximity,
    ARCHER_TOWER_FIRST_BASE_RANGE,
    ARCHER_TOWER_CHAIN_RANGE,
    canPlaceBuilding,
    placeBuilding,
    commandRepairBuilding,
    commandMoveBuilding,
    findAvailableBuilderVillager,
    countAvailableBuilderVillagers,
    queueVillagerAtBase,
    queueBuildingTrain,
    getBuildingTrainTasks,
    hasPendingSpawnOrderForBuilding,
    hasNearbyResource,
    findNearestGoldMine,
    hasActiveGoldMine,
    isWorkerType,
    selectUnit,
    selectBuilding,
    deselectAll,
    selectUnitsInBox,
    selectSameTypeSquad,
    assignSquad,
    recallSquad,
    disbandSquad,
    getUnitSquadNumber,
    commandSquadMove,
    stopSquad,
    pruneSquads,
    getTowerEffectiveRange,
    assignVillagerTask,
    commandVillagerMove,
    assignMinerTask,
    commandMinerMove,
    commandUnitMove,
    commandUnitAttackUnit,
    commandUnitAttackBuilding,
    commandUnitAttackNearestEnemy,
    stopMilitaryUnit,
    findUnitAtWorldPos,
    findEnemyUnitAtWorldPos,
    findBuildingAtWorldPos,
    findEnemyBuildingAtWorldPos,
    getEffectiveRange,
    getCounterBonusDamage,
    update,
    getUnitStatusText,
    executeRemoteCommand,
    convertPlayerToAi,
    restorePlayerToHuman,
    createSnapshot,
    applySnapshot,
    computePlayerPowerBreakdown,
    recordPowerSample,
    recordInfluenceMapFrame,
  };
})();
