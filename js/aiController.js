/**
 * Realistic AI Empire Controller (Easy, Medium, Hard).
 * Every AI shares the exact same 150 population cap and rules as the human player —
 * difficulty controls progression pace, decision tempo, and counter-picking intelligence
 * without artificially capping population or army/attack size.
 */
window.AOE_AI = (function () {
  const PROFILES = {
    easy: {
      decisionInterval: 4.5,   // Slower macro & build tempo
      buildCooldown: 14.0,     // Gradual construction progression
      spawnCooldown: 10.0,     // Slower villager queue cadence
      trainCooldown: 15.0,     // Slower military ramp
      minRaidTime: 180,        // Patient early game before first raid
      minRaidWave: 3,          // Wave 1 starts at 3, stacks up gradually (3 -> 5 -> 6 -> 8 -> 10+)
      waveStep: 1.5,
      waveTimeRampSec: 180,
      raidCooldown: 68,
      counterIntelligence: 0.1,
      defenseRadius: 10,
    },
    medium: {
      decisionInterval: 2.1,
      buildCooldown: 6.0,
      spawnCooldown: 5.0,
      trainCooldown: 6.5,
      minRaidTime: 120,
      minRaidWave: 3,          // Wave 1 starts at 3, stacks steadily (3 -> 6 -> 8 -> 11 -> 13+)
      waveStep: 2.5,
      waveTimeRampSec: 120,
      raidCooldown: 46,
      counterIntelligence: 0.5,
      defenseRadius: 13,
    },
    hard: {
      decisionInterval: 0.9,
      buildCooldown: 1.5,
      spawnCooldown: 0.0,
      trainCooldown: 1.0,
      minRaidTime: 75,
      minRaidWave: 4,          // Wave 1 starts at 4, ramps aggressively (4 -> 8 -> 11 -> 15 -> 18+)
      waveStep: 3.5,
      waveTimeRampSec: 90,
      raidCooldown: 30,
      counterIntelligence: 0.9,
      defenseRadius: 16,
    },
  };

  // Dedicated boss-tier AI profiles for the Revolution King AI — always stronger than Rebel AIs at every difficulty
  const KING_PROFILES = {
    easy: {
      decisionInterval: 1.1,
      buildCooldown: 2.0,
      spawnCooldown: 1.2,
      trainCooldown: 1.8,
      maxBuildsPerTick: 1,
      maxTrainsPerTick: 2,
      minRaidTime: 105,
      minRaidWave: 8,
      waveStep: 3.0,
      waveTimeRampSec: 95,
      raidCooldown: 36,
      counterIntelligence: 0.65,
      defenseRadius: 24,
    },
    medium: {
      decisionInterval: 0.65,
      buildCooldown: 1.0,
      spawnCooldown: 0.4,
      trainCooldown: 0.8,
      maxBuildsPerTick: 2,
      maxTrainsPerTick: 3,
      minRaidTime: 80,
      minRaidWave: 10,
      waveStep: 4.0,
      waveTimeRampSec: 75,
      raidCooldown: 28,
      counterIntelligence: 0.85,
      defenseRadius: 26,
    },
    hard: {
      decisionInterval: 0.45,
      buildCooldown: 0.5,
      spawnCooldown: 0.0,
      trainCooldown: 0.35,
      maxBuildsPerTick: 2,
      maxTrainsPerTick: 5,
      minRaidTime: 65,
      minRaidWave: 12,
      waveStep: 5.0,
      waveTimeRampSec: 60,
      raidCooldown: 22,
      counterIntelligence: 0.95,
      defenseRadius: 28,
    },
  };

  function getProfile(difficultyId) {
    return PROFILES[difficultyId] || PROFILES.medium;
  }

  function getKingProfile(difficultyId) {
    return KING_PROFILES[difficultyId] || KING_PROFILES.medium;
  }

  function createAiState(sim, difficultyId) {
    const profile = getProfile(difficultyId);
    const kingProfile = getKingProfile(difficultyId);
    const perPlayer = {};
    sim.players.forEach((p, idx) => {
      if (p.control === 'ai') {
        const isKing = Boolean(SIM_IS_KING_INIT(sim, p.slot));
        perPlayer[p.slot] = {
          decisionTimer: isKing ? 0.25 : 0.5 + idx * 0.28,
          buildCooldown: 0,
          spawnCooldown: 0,
          trainCooldown: 0,
          raidCooldown: 0,
          raidWaveIndex: 0,
          underAttackTimer: 0,
          buildAngleCursor: (idx * 1.7) % (Math.PI * 2),
        };
      }
    });
    return {
      difficulty: difficultyId || 'medium',
      profile,
      kingProfile,
      perPlayer,
    };
  }

  function SIM_IS_KING_INIT(sim, slot) {
    return Boolean(sim && sim.gameMode === 'revolution' && sim.revolutionBossSlot === slot);
  }

  function findBuildLocationNear(SIM, sim, slot, typeId, anchorX, anchorY, startAngle, minR, maxR, rStep) {
    const world = sim.world;
    const step = rStep || 2.2;
    for (let r = minR; r <= maxR + 0.001; r += step) {
      const steps = Math.max(8, Math.round(r * 2.2));
      for (let s = 0; s < steps; s++) {
        const a = startAngle + (s / steps) * Math.PI * 2;
        const wx = anchorX + Math.cos(a) * r;
        const wy = anchorY + Math.sin(a) * r;
        if (wx < 4 || wy < 4 || wx > world.width - 4 || wy > world.height - 4) continue;
        const check = SIM.canPlaceBuilding(sim, slot, typeId, wx, wy);
        if (check.ok) {
          return { x: check.x, y: check.y, angle: a };
        }
      }
    }
    return null;
  }

  function tryBuild(SIM, sim, player, mem, typeId, anchorX, anchorY, preferTowardCenter) {
    const def = SIM.getBuildingDef(typeId);
    if (!def) return false;
    if (player.resources.wood < (def.woodCost || 0)) return false;
    if (player.resources.iron < (def.ironCost || 0)) return false;

    let startAngle = mem.buildAngleCursor;
    let minR = 4.6;
    let maxR = 24;
    let rStep = 2.2;
    let spot = null;

    if (typeId === 'archer_tower') {
      const existingTowers = SIM.getOwnedBuildings(sim, player.slot, 'archer_tower');
      if (existingTowers.length === 0) {
        // First Archer Tower must be within 10 tiles of Base
        startAngle = Math.atan2(sim.world.height / 2 - anchorY, sim.world.width / 2 - anchorX);
        spot = findBuildLocationNear(SIM, sim, player.slot, typeId, anchorX, anchorY, startAngle, 4.2, 10.0, 1.2);
      } else if (existingTowers.length < 5) {
        // Ring the Base perimeter first (within 10t of Base & <=15t of existing tower) for 360-degree fortress defense
        const ringAngle = (mem.buildAngleCursor + existingTowers.length * 1.32) % (Math.PI * 2);
        const refTower = existingTowers[existingTowers.length - 1];
        spot =
          findBuildLocationNear(SIM, sim, player.slot, typeId, anchorX, anchorY, ringAngle, 5.4, 10.5, 1.2) ||
          findBuildLocationNear(SIM, sim, player.slot, typeId, refTower.x, refTower.y, ringAngle, 4.2, 15.0, 1.5);
      } else {
        // Subsequent Archer Towers chain outward up to 15 tiles from an existing Archer Tower
        const refTower = existingTowers[existingTowers.length - 1];
        startAngle = Math.atan2(sim.world.height / 2 - refTower.y, sim.world.width / 2 - refTower.x);
        spot =
          findBuildLocationNear(SIM, sim, player.slot, typeId, refTower.x, refTower.y, startAngle, 4.2, 15.0, 1.5) ||
          findBuildLocationNear(SIM, sim, player.slot, typeId, anchorX, anchorY, startAngle, 4.2, 15.0, 1.5);
      }
    } else {
      if (preferTowardCenter) {
        startAngle = Math.atan2(sim.world.height / 2 - anchorY, sim.world.width / 2 - anchorX);
        minR = 6.2;
        maxR = 16;
      }
      spot = findBuildLocationNear(SIM, sim, player.slot, typeId, anchorX, anchorY, startAngle, minR, maxR, rStep);
    }

    if (!spot) return false;

    const res = SIM.placeBuilding(sim, player.slot, typeId, spot.x, spot.y);
    if (res.ok) {
      mem.buildAngleCursor = (spot.angle + 0.85) % (Math.PI * 2);
      return true;
    }
    return false;
  }

  const SOCIETY_SPECIAL_BUILDING = {
    rome: 'cart_grounds',
    greece: 'agoge',
    mali: 'elephant_training',
    persia: 'mosque',
  };

  function getEstimatedIronUpkeep(SIM, sim, slot) {
    let total = 0;
    for (const u of sim.units) {
      if (u.ownerSlot !== slot || u.hp <= 0) continue;
      if (u.type !== 'villager') {
        total += SIM.getUnitIronUpkeep(sim, u);
      } else if (u.assignedTask && SIM.TRAIN_TASK_MAP[u.assignedTask]) {
        const spec = SIM.TRAIN_TASK_MAP[u.assignedTask];
        total += SIM.getUnitIronUpkeep(sim, { type: spec.unitType, ownerSlot: slot });
      }
    }
    return total;
  }

  function pickTrainingTask(SIM, sim, player, profile, sampleVillager, ironIncomePerMin, currentIronUpkeep) {
    const slot = player.slot;
    const socId = SIM.getPlayerSocietyId(sim, slot);
    const iron = player.resources.iron;
    const gold = player.resources.gold || 0;
    const pop = SIM.getPlayerPopulation(sim, slot);
    const pending =
      SIM.getPendingVillagerSpawns(sim, slot) +
      SIM.getPendingTrainPopIncrease(sim, slot);
    const cap = SIM.getPlayerPopCap(sim, slot);

    const candidateTasks = ['train_melee', 'train_archer', 'train_cavalry'];
    if (socId === 'france') candidateTasks.push('train_knight');
    else if (socId === 'rome') candidateTasks.push('train_chariot');
    else if (socId === 'greece') candidateTasks.push('train_spartan');
    else if (socId === 'mali') candidateTasks.push('train_elephant');
    else if (socId === 'persia') candidateTasks.push('train_priest');

    // Count existing friendly units by type
    const myCounts = {};
    let totalTroops = 0;
    for (const u of sim.units) {
      if (u.ownerSlot !== slot || u.hp <= 0 || u.type === 'villager' || u.type === 'miner') continue;
      myCounts[u.type] = (myCounts[u.type] || 0) + 1;
      totalTroops++;
    }

    const eligible = [];
    for (const task of candidateTasks) {
      const spec = SIM.TRAIN_TASK_MAP[task];
      if (!spec) continue;
      if (spec.societyId && spec.societyId !== socId) continue;
      if (spec.forbiddenSocieties && spec.forbiddenSocieties.includes(socId)) continue;
      if (!SIM.canPlayerBuildType(sim, slot, spec.buildingType)) continue;
      if (iron < spec.ironCost) continue;
      const reqGold = SIM.getUnitTrainGoldCost
        ? SIM.getUnitTrainGoldCost(sim, slot, spec.unitType)
        : spec.goldCost || 0;
      if (gold < reqGold) continue;
      const netPopGain = Math.max(0, spec.popCost - 1);
      if (pop + pending + netPopGain > cap) continue;

      // Ensure AI can sustain this unit's Iron/min upkeep
      const unitUpkeep = SIM.getUnitIronUpkeep(sim, { type: spec.unitType, ownerSlot: slot });
      if (totalTroops > 0 && currentIronUpkeep + unitUpkeep > ironIncomePerMin * 0.92) continue;

      // Persia Priests are support units: cap at 1 priest per ~4 combat troops (max 4)
      if (task === 'train_priest' && (myCounts.priest || 0) >= Math.min(4, Math.max(1, Math.floor(totalTroops / 4) + 1))) {
        continue;
      }

      const b = SIM.findNearestAvailableWorkBuilding(
        sim,
        slot,
        spec.buildingType,
        sampleVillager.x,
        sampleVillager.y,
        sampleVillager.id
      );
      if (!b) continue;
      eligible.push({ task, spec });
    }

    if (eligible.length === 0) return null;
    const hasTask = (t) => eligible.some((e) => e.task === t);

    // Society signature priority
    if (socId === 'greece' && hasTask('train_spartan') && (myCounts.spartan || 0) < 8 && Math.random() < 0.65) {
      return 'train_spartan';
    }
    if (socId === 'france' && hasTask('train_knight') && (myCounts.knight || 0) < Math.max(2, totalTroops * 0.35) && Math.random() < 0.55) {
      return 'train_knight';
    }
    if (socId === 'rome' && hasTask('train_chariot') && (myCounts.chariot || 0) < Math.max(2, totalTroops * 0.3) && Math.random() < 0.55) {
      return 'train_chariot';
    }
    if (socId === 'mali' && hasTask('train_elephant') && (myCounts.elephant_rider || 0) < Math.max(1, totalTroops * 0.25) && Math.random() < 0.55) {
      return 'train_elephant';
    }
    if (socId === 'persia' && hasTask('train_priest') && totalTroops >= 2 && (myCounts.priest || 0) < 2 && Math.random() < 0.45) {
      return 'train_priest';
    }

    if (Math.random() < profile.counterIntelligence) {
      let enemyMelee = 0;
      let enemyArcher = 0;
      let enemyMounted = 0;
      for (const u of sim.units) {
        if (u.hp <= 0 || SIM.arePlayersAllied(sim, slot, u.ownerSlot)) continue;
        if (u.type === 'melee' || u.type === 'spartan') enemyMelee++;
        else if (u.type === 'archer') enemyArcher++;
        else if (u.type === 'cavalry' || u.type === 'knight' || u.type === 'chariot' || u.type === 'elephant_rider') enemyMounted++;
      }

      if (enemyMounted >= enemyMelee && enemyMounted >= enemyArcher && enemyMounted > 0 && hasTask('train_archer')) {
        return 'train_archer';
      }
      if (enemyArcher >= enemyMelee && enemyArcher > 0) {
        if (hasTask('train_spartan')) return 'train_spartan';
        if (hasTask('train_melee')) return 'train_melee';
      }
      if (enemyMelee > 0) {
        if (hasTask('train_chariot')) return 'train_chariot';
        if (hasTask('train_knight')) return 'train_knight';
        if (hasTask('train_cavalry')) return 'train_cavalry';
      }
    }

    const scored = eligible.map(({ task, spec }) => {
      const count = myCounts[spec.unitType] || 0;
      return { task, score: count + Math.random() * 0.75 };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored[0].task;
  }

  function findNearestRivalTarget(SIM, sim, mySlot, fromX, fromY) {
    let bestBase = null;
    let bestBaseD2 = Infinity;

    for (const b of sim.buildings) {
      if (b.type !== 'base' || b.hp <= 0 || SIM.arePlayersAllied(sim, mySlot, b.ownerSlot)) continue;
      const d2 = (b.x - fromX) ** 2 + (b.y - fromY) ** 2;
      if (d2 < bestBaseD2) {
        bestBaseD2 = d2;
        bestBase = b;
      }
    }
    if (bestBase) return { x: bestBase.x, y: bestBase.y, radius: bestBase.radius };

    let bestUnit = null;
    let bestUnitD2 = Infinity;
    for (const u of sim.units) {
      if (u.hp <= 0 || SIM.arePlayersAllied(sim, mySlot, u.ownerSlot)) continue;
      const d2 = (u.x - fromX) ** 2 + (u.y - fromY) ** 2;
      if (d2 < bestUnitD2) {
        bestUnitD2 = d2;
        bestUnit = u;
      }
    }
    if (bestUnit) return { x: bestUnit.x, y: bestUnit.y, radius: 1 };
    return null;
  }

  function findBestRebelTarget(SIM, sim, mySlot, fromX, fromY) {
    let bestBase = null;
    let bestScore = Infinity;

    for (const b of sim.buildings) {
      if (b.type !== 'base' || b.hp <= 0 || SIM.arePlayersAllied(sim, mySlot, b.ownerSlot)) continue;
      const dist = Math.hypot(b.x - fromX, b.y - fromY);
      const hpRatio = b.maxHp > 0 ? b.hp / b.maxHp : 1;
      // Count enemy troops defending near this Rebel Base so the King hunts vulnerable or wounded Rebels first
      let localDefenders = 0;
      for (const u of sim.units) {
        if (u.hp <= 0 || u.type === 'villager' || u.type === 'miner') continue;
        if (SIM.arePlayersAllied(sim, mySlot, u.ownerSlot)) continue;
        if ((u.x - b.x) ** 2 + (u.y - b.y) ** 2 <= 22 * 22) localDefenders++;
      }
      const score = dist * 0.8 + localDefenders * 5.0 - (1 - hpRatio) * 65;
      if (score < bestScore) {
        bestScore = score;
        bestBase = b;
      }
    }
    if (bestBase) return { x: bestBase.x, y: bestBase.y, radius: bestBase.radius, ownerSlot: bestBase.ownerSlot };
    return findNearestRivalTarget(SIM, sim, mySlot, fromX, fromY);
  }

  function thinkForPlayer(SIM, sim, player, mem, profile) {
    const slot = player.slot;
    const isKing = Boolean(SIM.isRevolutionBoss && SIM.isRevolutionBoss(sim, slot));
    const isSiegeDef = Boolean(SIM.isSiegeDefender && SIM.isSiegeDefender(sim, slot));
    const isSiegeAtk = Boolean(SIM.isSiegeAttacker && SIM.isSiegeAttacker(sim, slot));
    const revMult = SIM.getRevolutionResourceMultiplier ? SIM.getRevolutionResourceMultiplier(sim, slot) : 1;
    const socId = SIM.getPlayerSocietyId(sim, slot);
    const ownedUnits = sim.units.filter((u) => u.ownerSlot === slot && u.hp > 0);
    if (ownedUnits.length === 0) return { worldDirty: false, hudDirty: false };

    let worldDirty = false;
    let hudDirty = false;

    const villagers = ownedUnits.filter((u) => u.type === 'villager');
    const miners = ownedUnits.filter((u) => u.type === 'miner');
    const troops = ownedUnits.filter((u) => u.type !== 'villager' && u.type !== 'miner');
    const bases = SIM.getOwnedBuildings(sim, slot, 'base');
    const mainBase = bases[0] || null;
    const anchorX = mainBase ? mainBase.x : ownedUnits[0].x;
    const anchorY = mainBase ? mainBase.y : ownedUnits[0].y;

    const pop = SIM.getPlayerPopulation(sim, slot);
    const pendingSpawns = SIM.getPendingVillagerSpawns(sim, slot);
    const pendingTrainPop = SIM.getPendingTrainPopIncrease(sim, slot);
    const popCap = SIM.getPlayerPopCap(sim, slot);
    const hardCap = SIM.getPlayerMaxPopCap(sim, slot); // 170 for India, 150 for others, 300+ for Revolution King

    // 1. Rebuild Base if lost and AI saved 1000 Wood
    if (!mainBase && villagers.length > 0 && player.resources.wood >= 1000) {
      if (tryBuild(SIM, sim, player, mem, 'base', anchorX, anchorY, false)) {
        worldDirty = true;
        hudDirty = true;
      }
    }

    // 2. Spawn Villagers dynamically (Revolution King spawns across ALL owned/captured Bases!)
    const desiredVillagers = isKing
      ? Math.min(78, Math.max(24, Math.floor(popCap * 0.26)))
      : Math.min(60, Math.max(8, Math.floor(popCap * 0.45) + 4));
    if (bases.length > 0 && mem.spawnCooldown <= 0) {
      let effectiveVillagers = villagers.length + pendingSpawns;
      let queuedAny = false;
      const queueCapPerBase = isKing ? 3 : 2;
      for (const b of bases) {
        if (b.underConstruction || b.relocating) continue;
        if (effectiveVillagers >= desiredVillagers) break;
        if (pop + pendingSpawns + pendingTrainPop + (queuedAny ? 2 : 1) > popCap) break;
        if ((b.spawnQueue || 0) >= queueCapPerBase) continue;
        const res = SIM.queueVillagerAtBase(sim, b.id);
        if (res.ok) {
          effectiveVillagers++;
          queuedAny = true;
          hudDirty = true;
          if (!isKing) break;
        }
      }
      if (queuedAny) {
        mem.spawnCooldown = isSiegeAtk ? profile.spawnCooldown * 0.7 : profile.spawnCooldown;
      }
    }

    // 3. Dynamic Economy & Military Construction (respects each society's exclusive buildings)
    const farms = SIM.getOwnedBuildings(sim, slot, 'farm');
    const mines = SIM.getOwnedBuildings(sim, slot, 'mine');
    const goldMinesBld = SIM.getOwnedBuildings(sim, slot, 'gold_mine');
    const tgs = SIM.getOwnedBuildings(sim, slot, 'training_grounds');
    const aas = SIM.getOwnedBuildings(sim, slot, 'archery_academy');
    const hfs = SIM.getOwnedBuildings(sim, slot, 'horse_field');
    const towers = SIM.getOwnedBuildings(sim, slot, 'archer_tower');
    const schools = SIM.getOwnedBuildings(sim, slot, 'military_school');
    const specialBuildingType = SOCIETY_SPECIAL_BUILDING[socId] || null;
    const specialBuildings = specialBuildingType ? SIM.getOwnedBuildings(sim, slot, specialBuildingType) : [];

    // Scale desired buildings smoothly with population (Farms yield 5 Food/20s = 15/min; China gets 2x; King gets N×)
    const desiredFarms = isKing
      ? Math.max(2, Math.ceil((pop + 8) / ((socId === 'china' ? 26 : 13) * Math.max(1, revMult * 0.65))))
      : Math.max(1, Math.ceil((pop + 4) / (socId === 'china' ? 26 : 13)));
    const desiredMines = isKing
      ? Math.max(2, Math.ceil((pop + 8) / ((socId === 'china' ? 14 : 8) * Math.max(1, revMult * 0.5))))
      : Math.max(1, Math.ceil((pop + 2) / (socId === 'china' ? 14 : 8)));
    const desiredEachMilitary = isKing
      ? Math.min(6, Math.max(2, Math.ceil(pop / 20)))
      : Math.min(4, Math.max(1, Math.ceil(pop / 24)));
    const desiredSpecial = specialBuildingType
      ? isKing
        ? Math.min(4, Math.max(1, Math.ceil(pop / 26)))
        : Math.min(3, Math.max(1, Math.ceil(pop / 30)))
      : 0;
    const desiredTowers = isKing
      ? Math.min(12, Math.max(4, Math.floor(pop / 10) + 2))
      : Math.min(6, Math.floor(pop / 16));

    const hutsBuilding = SIM.getOwnedBuildings(sim, slot, 'hut').filter((b) => b.underConstruction).length;
    if (mainBase && mem.buildCooldown <= 0) {
      const maxBuilds = isKing ? (profile.maxBuildsPerTick || 2) : 1;
      let buildsDone = 0;

      for (let bIter = 0; bIter < maxBuilds; bIter++) {
        const curFarms = SIM.getOwnedBuildings(sim, slot, 'farm').length;
        const curMines = SIM.getOwnedBuildings(sim, slot, 'mine').length;
        const curGoldMines = SIM.getOwnedBuildings(sim, slot, 'gold_mine').length;
        const curTgs = SIM.getOwnedBuildings(sim, slot, 'training_grounds').length;
        const curAas = SIM.getOwnedBuildings(sim, slot, 'archery_academy').length;
        const curHfs = SIM.getOwnedBuildings(sim, slot, 'horse_field').length;
        const curTowers = SIM.getOwnedBuildings(sim, slot, 'archer_tower').length;
        const curSpecial = specialBuildingType ? SIM.getOwnedBuildings(sim, slot, specialBuildingType).length : 0;
        let builtThisIter = false;

        // Priority 1: Hut whenever approaching current popCap (up to society hard cap)
        if (
          !builtThisIter &&
          hutsBuilding === 0 &&
          pop + pendingSpawns + pendingTrainPop + (isKing ? 4 : 1) >= popCap &&
          popCap < hardCap &&
          player.resources.wood >= 20
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'hut', anchorX, anchorY, false);
        }

        // Priority 2: First Mine(s) early so Iron income starts running immediately
        if (
          !builtThisIter &&
          curMines < (isKing ? 2 : 1) &&
          villagers.length >= 3 &&
          player.resources.wood >= 50
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'mine', anchorX, anchorY, false);
        }

        // Priority 2b (King Fortress): Rush Archery Academy & first 3-4 Defensive Archer Towers early!
        if (isKing && !builtThisIter && curMines >= 1) {
          if (curAas === 0 && player.resources.wood >= 100) {
            builtThisIter = tryBuild(SIM, sim, player, mem, 'archery_academy', anchorX, anchorY, false);
          } else if (
            curTowers < Math.min(4, desiredTowers) &&
            player.resources.wood >= 50 &&
            player.resources.iron >= 30 &&
            (!SIM.getMissingBuildingPrerequisite || !SIM.getMissingBuildingPrerequisite(sim, slot, 'archer_tower'))
          ) {
            builtThisIter = tryBuild(SIM, sim, player, mem, 'archer_tower', anchorX, anchorY, true);
          }
        }

        // Priority 3: Farms to keep ahead of minute food upkeep
        if (
          !builtThisIter &&
          curFarms < desiredFarms &&
          villagers.length >= 3 &&
          (player.resources.food < Math.max(45, pop * 3.2) || curMines >= 1) &&
          player.resources.wood >= 20
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'farm', anchorX, anchorY, false);
        }

        // Priority 3b: Build a Gold Mine (50 Wood) to train Miners for Gold Mountains (needed for 20-Gold advanced troops)
        if (
          !builtThisIter &&
          curGoldMines === 0 &&
          curMines >= 1 &&
          villagers.length >= 4 &&
          SIM.hasActiveGoldMine(sim) &&
          player.resources.wood >= 50
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'gold_mine', anchorX, anchorY, false);
        }

        // Priority 4: Society Special Building (200 Wood, 50 Iron) once economy & prerequisite (Training Grounds) are ready
        if (
          !builtThisIter &&
          specialBuildingType &&
          curSpecial < desiredSpecial &&
          curMines >= 1 &&
          villagers.length >= 5 &&
          player.resources.wood >= 200 &&
          player.resources.iron >= 50 &&
          (!SIM.getMissingBuildingPrerequisite || !SIM.getMissingBuildingPrerequisite(sim, slot, specialBuildingType))
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, specialBuildingType, anchorX, anchorY, false);
        }

        // Priority 5: Standard Military Stations (Training Grounds unlocks Horse Field & special buildings; Archery Academy unlocks Archer Towers)
        if (!builtThisIter && curMines >= 1 && villagers.length >= 4) {
          if (
            SIM.canPlayerBuildType(sim, slot, 'training_grounds') &&
            curTgs < desiredEachMilitary &&
            player.resources.wood >= 50
          ) {
            builtThisIter = tryBuild(SIM, sim, player, mem, 'training_grounds', anchorX, anchorY, false);
          } else if (curAas < desiredEachMilitary && player.resources.wood >= 100) {
            builtThisIter = tryBuild(SIM, sim, player, mem, 'archery_academy', anchorX, anchorY, false);
          } else if (
            curHfs < desiredEachMilitary &&
            player.resources.wood >= 100 &&
            (!SIM.getMissingBuildingPrerequisite || !SIM.getMissingBuildingPrerequisite(sim, slot, 'horse_field'))
          ) {
            builtThisIter = tryBuild(SIM, sim, player, mem, 'horse_field', anchorX, anchorY, false);
          }
        }

        // Priority 6: Additional Mines to sustain growing army Iron upkeep
        if (
          !builtThisIter &&
          curMines < desiredMines &&
          villagers.length >= curMines * 3 + 2 &&
          player.resources.wood >= 50
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'mine', anchorX, anchorY, false);
        }

        // Priority 7: Defensive Archer Towers (requires completed Archery Academy)
        if (
          !builtThisIter &&
          curTowers < desiredTowers &&
          curMines >= 1 &&
          player.resources.wood >= 50 &&
          player.resources.iron >= (isKing ? 30 : 40) &&
          (!SIM.getMissingBuildingPrerequisite || !SIM.getMissingBuildingPrerequisite(sim, slot, 'archer_tower'))
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'archer_tower', anchorX, anchorY, true);
        }

        // Priority 8: Military School (350 Wood) for Medium/Hard AI & Revolution King once economy is running
        const curSchools = schools.length;
        if (
          !builtThisIter &&
          curSchools < 1 &&
          (isKing || sim.ai.difficulty !== 'easy') &&
          curMines >= 1 &&
          curGoldMines >= 1 &&
          troops.length >= 3 &&
          player.resources.wood >= 350 &&
          (!SIM.getMissingBuildingPrerequisite || !SIM.getMissingBuildingPrerequisite(sim, slot, 'military_school'))
        ) {
          builtThisIter = tryBuild(SIM, sim, player, mem, 'military_school', anchorX, anchorY, false);
        }

        if (builtThisIter) {
          buildsDone++;
          worldDirty = true;
          hudDirty = true;
        } else {
          break;
        }
      }

      if (buildsDone > 0) {
        mem.buildCooldown = profile.buildCooldown;
      }
    }

    // 3b. Resume abandoned construction sites & repair damaged Bases / Towers / Siege Castle Walls
    const allOwned = SIM.getOwnedBuildings(sim, slot);
    const repairThreshold = isKing ? 0.9 : isSiegeDef ? 0.85 : 0.75;
    const maxRepairs = isKing ? 2 : 1;
    let repairsSent = 0;
    for (const b of allOwned) {
      if (repairsSent >= maxRepairs) break;
      const needsResume = b.underConstruction && !b.builderUnitId;
      const isSiegeWall = isSiegeDef && b.type === 'wall' && SIM.isSiegeCastleWallTile && SIM.isSiegeCastleWallTile(sim, b.x, b.y);
      const needsRepair =
        !b.underConstruction &&
        !b.relocating &&
        !b.repairerUnitId &&
        b.hp < b.maxHp * repairThreshold &&
        (b.type === 'base' || b.type === 'archer_tower' || isSiegeWall);
      if (needsResume || needsRepair) {
        if (SIM.commandRepairBuilding(sim, slot, b.id).ok) {
          repairsSent++;
        }
      }
    }

    // 3c. Siege Defenders automatically rebuild destroyed 1000-HP Castle Wall breaches (0.5s, 5W · 5I, no villager needed!)
    if (isSiegeDef && sim.world && sim.world.siegeFortress && player.resources.wood >= 5 && player.resources.iron >= 5) {
      const f = sim.world.siegeFortress;
      const wMap = sim._wallTileMap;
      const wWidth = sim.world.width;
      let rebuilt = 0;
      const tryRebuildWallTile = (tx, ty) => {
        if (rebuilt >= 2 || player.resources.wood < 5 || player.resources.iron < 5) return;
        if (wMap && wMap.has(ty * wWidth + tx)) return;
        const res = SIM.placeBuilding(sim, slot, 'wall', tx + 0.5, ty + 0.5);
        if (res.ok) {
          rebuilt++;
          worldDirty = true;
          hudDirty = true;
        }
      };
      for (let tx = f.left; tx <= f.right && rebuilt < 2; tx++) {
        tryRebuildWallTile(tx, f.top);
        if (tx < f.gateStart || tx > f.gateEnd) tryRebuildWallTile(tx, f.bottom);
      }
      for (let ty = f.top + 1; ty <= f.bottom - 1 && rebuilt < 2; ty++) {
        tryRebuildWallTile(f.left, ty);
        tryRebuildWallTile(f.right, ty);
      }
    }

    // 4. Assign Idle Villagers & Balance Economy
    let woodcutters = 0;
    let berryWorkers = 0;
    let mineWorkers = 0;
    let farmWorkers = 0;
    let trainingVillagers = 0;

    for (const v of villagers) {
      if (v.assignedTask === 'chop') woodcutters++;
      else if (v.assignedTask === 'berries') berryWorkers++;
      else if (v.assignedTask === 'mine') mineWorkers++;
      else if (v.assignedTask === 'farm') farmWorkers++;
      else if (v.assignedTask && SIM.TRAIN_TASK_MAP[v.assignedTask]) {
        trainingVillagers++;
      }
    }

    const foodUrgent = player.resources.food < Math.max(24, pop * 2.4);

    for (const v of villagers) {
      if (v.state !== 'idle' || v.assignedTask !== null) continue;

      if (
        woodcutters >= 1 &&
        SIM.findNearestAvailableWorkBuilding(sim, slot, 'mine', v.x, v.y, v.id)
      ) {
        if (SIM.assignVillagerTask(sim, v.id, 'mine').ok) {
          mineWorkers++;
          continue;
        }
      }

      if (
        (foodUrgent || woodcutters >= 2) &&
        SIM.findNearestAvailableWorkBuilding(sim, slot, 'farm', v.x, v.y, v.id)
      ) {
        if (SIM.assignVillagerTask(sim, v.id, 'farm').ok) {
          farmWorkers++;
          continue;
        }
      }

      if (
        (foodUrgent || (berryWorkers === 0 && player.resources.food < 45 && woodcutters >= 1)) &&
        berryWorkers < 2 &&
        SIM.hasNearbyResource(sim, v, 'berries')
      ) {
        if (SIM.assignVillagerTask(sim, v.id, 'berries').ok) {
          berryWorkers++;
          continue;
        }
      }

      if (SIM.hasNearbyResource(sim, v, 'chop')) {
        if (SIM.assignVillagerTask(sim, v.id, 'chop').ok) {
          woodcutters++;
          continue;
        }
      } else if (SIM.hasNearbyResource(sim, v, 'berries')) {
        if (SIM.assignVillagerTask(sim, v.id, 'berries').ok) {
          berryWorkers++;
        }
      }
    }

    if (woodcutters >= 2) {
      const candidate = villagers.find((v) => v.assignedTask === 'chop' && !v.carrying);
      if (candidate) {
        if (SIM.findNearestAvailableWorkBuilding(sim, slot, 'mine', candidate.x, candidate.y, candidate.id)) {
          if (SIM.assignVillagerTask(sim, candidate.id, 'mine').ok) {
            woodcutters--;
            mineWorkers++;
          }
        } else if (
          foodUrgent &&
          SIM.findNearestAvailableWorkBuilding(sim, slot, 'farm', candidate.x, candidate.y, candidate.id)
        ) {
          if (SIM.assignVillagerTask(sim, candidate.id, 'farm').ok) {
            woodcutters--;
            farmWorkers++;
          }
        } else if (foodUrgent && berryWorkers === 0 && SIM.hasNearbyResource(sim, candidate, 'berries')) {
          if (SIM.assignVillagerTask(sim, candidate.id, 'berries').ok) {
            woodcutters--;
            berryWorkers++;
          }
        }
      }
    }

    // 4b. Keep idle Miners mining active Gold Mountains, and train 1-2 Miners when a Gold Mine is ready
    if (SIM.hasActiveGoldMine(sim)) {
      for (const m of miners) {
        if (m.state === 'idle' && !m.assignedTask) {
          SIM.assignMinerTask(sim, m.id, 'mine_gold');
        }
      }
      const pendingMiners = villagers.filter((v) => v.assignedTask === 'train_miner').length;
      const desiredMiners = isKing ? (pop >= 32 ? 4 : 2) : pop >= 20 ? 2 : 1;
      if (
        goldMinesBld.length > 0 &&
        miners.length + pendingMiners < desiredMiners &&
        villagers.length >= 4
      ) {
        const recruit =
          villagers.find((v) => v.state === 'idle' && !v.assignedTask) ||
          villagers.find((v) => v.assignedTask === 'chop' && !v.carrying);
        if (recruit && SIM.findNearestAvailableWorkBuilding(sim, slot, 'gold_mine', recruit.x, recruit.y, recruit.id)) {
          if (SIM.assignVillagerTask(sim, recruit.id, 'train_miner').ok) {
            hudDirty = true;
          }
        }
      }
    }

    // 5. Train Military Troops (bounded only by real Iron upkeep incl. Revolution N× multiplier & society pop cap!)
    const ironIncomePerMin = mineWorkers * (socId === 'china' ? 120 : 60) * revMult;
    let currentIronUpkeep = getEstimatedIronUpkeep(SIM, sim, slot);
    const keepCoreWorkers = isKing
      ? Math.max(5, mineWorkers + farmWorkers + 3)
      : Math.max(3, mineWorkers + farmWorkers + 2);
    let currentNonTrainingVillagers = villagers.length - trainingVillagers;

    if (mem.trainCooldown <= 0) {
      const maxTrains = isKing ? (profile.maxTrainsPerTick || 3) : 1;
      let trainedAny = false;
      const usedRecruitIds = new Set();

      for (let tIter = 0; tIter < maxTrains; tIter++) {
        if (currentNonTrainingVillagers <= keepCoreWorkers) break;
        if (troops.length > 0 && currentIronUpkeep >= ironIncomePerMin * 0.92) break;

        const recruit =
          villagers.find((v) => !usedRecruitIds.has(v.id) && v.state === 'idle' && !v.assignedTask) ||
          villagers.find((v) => !usedRecruitIds.has(v.id) && v.assignedTask === 'chop' && !v.carrying);
        if (!recruit) break;

        const trainTask = pickTrainingTask(SIM, sim, player, profile, recruit, ironIncomePerMin, currentIronUpkeep);
        if (!trainTask) break;

        const res = SIM.assignVillagerTask(sim, recruit.id, trainTask);
        if (res.ok) {
          usedRecruitIds.add(recruit.id);
          currentNonTrainingVillagers--;
          const spec = SIM.TRAIN_TASK_MAP[trainTask];
          if (spec) currentIronUpkeep += SIM.getUnitIronUpkeep(sim, { type: spec.unitType, ownerSlot: slot });
          trainedAny = true;
          hudDirty = true;
        } else {
          break;
        }
      }

      if (trainedAny) {
        mem.trainCooldown = isSiegeAtk ? profile.trainCooldown * 0.7 : profile.trainCooldown;
      }
    }

    // 5b. Military School Troop Level Research (Lv.2 / Lv.3 using surplus Gold)
    if (SIM.startUnitLevelResearch && SIM.getUpgradeableUnitTypesForPlayer) {
      const readySchools = schools.filter(
        (b) => !b.underConstruction && !b.relocating && !b.researchTask
      );
      if (readySchools.length > 0 && (player.resources.gold || 0) >= 140) {
        const allowedTypes = SIM.getUpgradeableUnitTypesForPlayer(sim, slot);
        const countsByType = {};
        for (let i = 0; i < troops.length; i++) {
          const ut = troops[i].type;
          countsByType[ut] = (countsByType[ut] || 0) + 1;
        }
        const candidates = allowedTypes
          .map((ut) => ({ ut, lvl: SIM.getUnitLevel(sim, slot, ut), count: countsByType[ut] || 0 }))
          .filter((c) => c.lvl < 3 && !SIM.isUnitTypeResearching(sim, slot, c.ut))
          .sort((a, b) => a.lvl - b.lvl || b.count - a.count);

        for (let s = 0; s < readySchools.length && candidates.length > 0; s++) {
          const pick = candidates.shift();
          const needGold = pick.lvl === 1 ? 140 : 260;
          if ((player.resources.gold || 0) >= needGold) {
            if (SIM.startUnitLevelResearch(sim, slot, readySchools[s].id, pick.ut).ok) {
              hudDirty = true;
            }
          }
        }
      }
    }

    // 6. Military Defense & Escalating Stacked Raid Waves / Revolution King Fortress Defense & Counterpush
    if (troops.length > 0) {
      let intruder = null;
      let threatenedBase = mainBase;
      let bestIntruderD2 =
        (isSiegeDef ? Math.max(profile.defenseRadius, 22) : profile.defenseRadius) ** 2;
      const watchBases = isKing ? bases : mainBase ? [mainBase] : [];

      for (const wb of watchBases) {
        for (const u of sim.units) {
          if (u.hp <= 0 || SIM.arePlayersAllied(sim, slot, u.ownerSlot)) continue;
          const d2 = (u.x - wb.x) ** 2 + (u.y - wb.y) ** 2;
          if (d2 < bestIntruderD2) {
            bestIntruderD2 = d2;
            intruder = u;
            threatenedBase = wb;
          }
        }
      }

      // King also detects if any owned Base is actively damaged under siege
      const criticalBase = isKing ? bases.find((b) => b.hp < b.maxHp * 0.68) : null;
      if (isKing && (intruder || bases.some((b) => b.hp < b.maxHp * 0.96))) {
        mem.underAttackTimer = 14.0;
      }

      if (intruder) {
        const rallyDist2 = isKing ? 38 * 38 : 22 * 22;
        for (const t of troops) {
          if (t.state === 'idle') {
            SIM.commandUnitMove(sim, t.id, intruder.x, intruder.y, 'go');
          } else if (isKing && t.state === 'moving' && threatenedBase) {
            // King rallies nearby troops — or emergency-recalls entire army if a Base is below 68% HP!
            const nearBase = (t.x - threatenedBase.x) ** 2 + (t.y - threatenedBase.y) ** 2 <= rallyDist2;
            if (criticalBase || nearBase) {
              SIM.commandUnitMove(sim, t.id, intruder.x, intruder.y, 'go');
            }
          }
        }
      } else if (isKing) {
        // Revolution King AI: Maintain a defensive home garrison, repel attacks, then launch decisive counterpushes to eliminate Rebels!
        const idleTroops = troops.filter((t) => t.state === 'idle');
        const enemyCount = Math.max(1, sim.revolutionEnemyCount || (sim.players.length - 1));
        const garrisonSize = Math.max(4, Math.min(12, Math.floor(troops.length * 0.28)));
        const timeRamp = Math.floor(Math.max(0, sim.elapsed - profile.minRaidTime) / profile.waveTimeRampSec);
        const desiredPushSize = Math.round(
          profile.minRaidWave + enemyCount * 1.5 + mem.raidWaveIndex * profile.waveStep + timeRamp
        );
        const maxSustainablePush = Math.max(profile.minRaidWave, Math.floor(ironIncomePerMin / 11));
        const requiredPushSize = Math.min(desiredPushSize, maxSustainablePush);

        // Counterpush bonus: right after repelling an attack, counterattack immediately if strong!
        const justRepelled = (mem.underAttackTimer || 0) > 0;
        const canLaunchCounterpush =
          justRepelled && idleTroops.length >= garrisonSize + Math.max(7, Math.floor(requiredPushSize * 0.72));
        const canLaunchScheduledPush =
          sim.elapsed >= profile.minRaidTime &&
          mem.raidCooldown <= 0 &&
          idleTroops.length >= garrisonSize + requiredPushSize;

        if (canLaunchCounterpush || canLaunchScheduledPush) {
          const target = findBestRebelTarget(SIM, sim, slot, anchorX, anchorY);
          if (target) {
            // Sort idle troops by proximity to target; send the vanguard & keep the closest garrison at home
            const sorted = idleTroops
              .slice()
              .sort(
                (a, b) =>
                  ((a.x - target.x) ** 2 + (a.y - target.y) ** 2) -
                  ((b.x - target.x) ** 2 + (b.y - target.y) ** 2)
              );
            const strikeForce = sorted.slice(0, Math.max(1, sorted.length - garrisonSize));
            const cols = Math.ceil(Math.sqrt(strikeForce.length));
            const angle = Math.atan2(anchorY - target.y, anchorX - target.x);
            strikeForce.forEach((t, i) => {
              const col = i % cols;
              const row = Math.floor(i / cols);
              const ox = (col - (cols - 1) / 2) * 1.25;
              const oy = (row - 1) * 1.25;
              const destX = target.x + Math.cos(angle) * (target.radius + 1.6) + ox;
              const destY = target.y + Math.sin(angle) * (target.radius + 1.6) + oy;
              SIM.commandUnitMove(sim, t.id, destX, destY, 'go');
            });
            mem.raidWaveIndex += 1;
            mem.raidCooldown = profile.raidCooldown;
            mem.underAttackTimer = 0;
          }
        }
      } else if (sim.elapsed >= profile.minRaidTime && mem.raidCooldown <= 0) {
        const idleTroops = troops.filter((t) => t.state === 'idle');
        const timeRamp = Math.floor(Math.max(0, sim.elapsed - profile.minRaidTime) / profile.waveTimeRampSec);
        const desiredWaveSize = Math.round(
          profile.minRaidWave + mem.raidWaveIndex * profile.waveStep + timeRamp
        );
        // Never stall forever if AI only has a small Mine count; scale wave cap cleanly with Iron production
        const maxSustainableWave = Math.max(
          profile.minRaidWave,
          Math.floor(ironIncomePerMin / 11)
        );
        const requiredWaveSize = Math.min(desiredWaveSize, maxSustainableWave);

        if (idleTroops.length >= requiredWaveSize) {
          const target = findNearestRivalTarget(SIM, sim, slot, anchorX, anchorY);
          if (target) {
            // Launch the entire stacked wave together in 'go' mode (fights all troops, villagers & buildings on the way)
            const cols = Math.ceil(Math.sqrt(idleTroops.length));
            idleTroops.forEach((t, i) => {
              const col = i % cols;
              const row = Math.floor(i / cols);
              const ox = (col - (cols - 1) / 2) * 1.3;
              const oy = (row - 1) * 1.3;
              const angle = Math.atan2(anchorY - target.y, anchorX - target.x);
              const destX = target.x + Math.cos(angle) * (target.radius + 1.8) + ox;
              const destY = target.y + Math.sin(angle) * (target.radius + 1.8) + oy;
              SIM.commandUnitMove(sim, t.id, destX, destY, 'go');
            });
            mem.raidWaveIndex += 1;
            mem.raidCooldown = profile.raidCooldown;
          }
        }
      }
    }

    return { worldDirty, hudDirty };
  }

  function update(SIM, sim, dt) {
    if (!sim.ai || sim.gameOver || sim.isTutorial) return { worldDirty: false, hudDirty: false };
    let worldDirty = false;
    let hudDirty = false;

    const { profile, kingProfile, perPlayer } = sim.ai;
    const effKingProfile = kingProfile || getKingProfile(sim.ai.difficulty);
    for (const p of sim.players) {
      if (p.control !== 'ai' || p.eliminated) continue;
      const mem = perPlayer[p.slot];
      if (!mem) continue;

      const isKing = Boolean(SIM.isRevolutionBoss && SIM.isRevolutionBoss(sim, p.slot));
      const activeProfile = isKing ? effKingProfile : profile;

      if (mem.buildCooldown > 0) mem.buildCooldown = Math.max(0, mem.buildCooldown - dt);
      if (mem.spawnCooldown > 0) mem.spawnCooldown = Math.max(0, mem.spawnCooldown - dt);
      if (mem.trainCooldown > 0) mem.trainCooldown = Math.max(0, mem.trainCooldown - dt);
      if (mem.raidCooldown > 0) mem.raidCooldown = Math.max(0, mem.raidCooldown - dt);
      if (mem.underAttackTimer > 0) mem.underAttackTimer = Math.max(0, mem.underAttackTimer - dt);

      mem.decisionTimer -= dt;
      if (mem.decisionTimer <= 0) {
        mem.decisionTimer = activeProfile.decisionInterval * (0.85 + Math.random() * 0.3);
        const res = thinkForPlayer(SIM, sim, p, mem, activeProfile);
        if (res.worldDirty) worldDirty = true;
        if (res.hudDirty) hudDirty = true;
      }
    }

    return { worldDirty, hudDirty };
  }

  return {
    PROFILES,
    KING_PROFILES,
    createAiState,
    update,
  };
})();
