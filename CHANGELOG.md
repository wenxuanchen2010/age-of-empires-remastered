# Changelog — Age of Empires 2.5D Remastered

All notable changes to this project are documented in this file.

## [v2.19.1] - 2026-12-31
### Added — Age of Empires-Style End-of-Game Influence & Power Timeline + Spatial Heatmap Replay
- **Simulation Power & Spatial Influence Telemetry (`js/gameSim.js`)**:
  - Samples composite Empire Power, Military Strength, Population, Buildings, Economy, and Kills every `5s` (capped cleanly at `180` samples via automatic thinning), records elimination (`☠`) and Military School tech milestones, and captures `24×24` spatial territorial influence keyframes every `15s` (capped at `60` frames), with zero live multiplayer tick overhead and final game-over timeline sync.
- **Interactive Post-Game Timeline & Heatmap (`js/recapHeatmap.js`, `js/mapView.js`, `index.html`, `css/styles.css`, `js/i18n.js`)**:
  - Added a clickable mini AoE Power Timeline ribbon right inside the Victory/Defeat modal (`#gameover-modal`).
  - Added a dedicated **Timeline & Heatmap** first tab in Match Stats featuring:
    1. **Classic 100%-Stacked AoE Power Ribbon** with combat-surge heat glow, elimination `☠` markers, and Military School `★` tech pins.
    2. **Empire × Time Thermal Heatmap Matrix** view toggle + **Power / Military / Population / Economy** metric selector.
    3. **Interactive Hover/Touch Time Scrubber** & Empire spotlight legend pills.
    4. **2D Territorial Influence Heatmap Replay** over the match's real terrain silhouette with `▶ Replay / ⏸ Pause` animation and synced timeline scrubber (full EN / 中文 / ES localization).

## [v2.19.0] - 2026-12-27
### Added — True Cross-Device Cloud WSS Multiplayer Relay (NAT/Firewall-Proof)
- **Zero-Dependency MQTT 3.1.1 over Secure WebSocket Client (`js/mqttWss.js`)**:
  - Solves why two separate physical devices (PC + iPad/Phone/Chromebook, Symmetric NAT, Wi-Fi AP/Client Isolation, Windows Firewall, or Cellular + Wi-Fi) failed to discover and connect over STUN-only WebRTC P2P while two tabs on the same PC worked.
  - Uses standard TLS WebSockets (`wss://broker.emqx.io:8084/mqtt` primary with automatic failover to `wss://test.mosquitto.org:8081/mqtt` and PeerJS P2P fallback), full stream framing, UTF-8 support, Web Worker keep-alive pings, and MQTT Last-Will-and-Testament (LWT) auto-cleanup on tab crash/close.
- **Instant Cross-Device Room Scanning & Full Match Relay (`js/multiplayer.js`, `js/menu.js`, `index.html`, `js/i18n.js`)**:
  - Hosts publish retained room summaries (`aoe25d/remastered/v2/rooms/<CODE>`) that any other device worldwide discovers in ~1s via `Active Hosts → Scan`, showing a `Cloud` transport tag alongside Game Mode, Map, and Players.
  - O(1) Host broadcast channel (`bcast`) + targeted guest channels (`g/<cid>`) with automatic 28 KB chunking, 64 KB backpressure gating, full Host lobby option sync (including Team & Siege role assignments), Ready Gate, live gameplay commands/snapshots, and automatic mid-match reconnect.

## [v2.18.1] - 2026-12-27
### Fixed — Multiplayer Host Options & Cross-Device P2P Active Host Scanning
- **4-Slot Dedicated P2P Directory Hub Mesh (`js/multiplayer.js`)**:
  - Replaced single hardcoded `aoe25d-directory-hub-v1` (which caused 60s zombie lockouts after tab closes, NAT single-point failures, and Astro 3D collisions) with a 4-slot Beta 2.5D hub mesh (`aoe25d-beta-hub-0..3`) with immediate slot claiming, cross-registration, ACK-verified `dir_register`, proactive `dir_rooms` push on hub open, Web Worker 15s keep-alive (immune to Chrome background-tab throttling), 65s TTL, and `pagehide`/`beforeunload` cleanup.
  - Fixed `discoverLobbies()` bug where a single `peer-unavailable` error on `tempPeer` aborted the entire scan; each hub slot now fails fast independently while parallel probes complete up to a `7.5s` cross-device WebRTC ceiling and stream results live via `onUpdate`.
  - Added immediate directory refresh whenever the Host changes lobby settings or players join/leave, plus `gameMode` in room summaries and `localStorage` live room fallback.
- **Host Lobby Options & Live Scan UI (`js/menu.js`, `server.py`, `index.html`, `css/styles.css`, `js/i18n.js`)**:
  - Enabled the Host to assign **Team Mode teams (1–5)** and **Siege Defender/Attacker roles** for ALL slots (including human guests) in both P2P and WebSocket modes, and auto-balanced Siege teams on mode switch.
  - Added a live **`● Live for Scan`** / **`○ Publishing...`** status pill next to the Join Code so the Host knows immediately when their room is discoverable, plus progressive scan rendering, game mode display on host cards, join button double-click protection, and automatic `gameplayShield` / `inert` safety clear on lobby/modal open.

## [v2.18.0] - 2026-12-26
### Added — Military School Building, Balanced Troop Levels (Lv.1–3), Elite Doctrines & Tech Timeline
- **Military School Building (`js/data.js`, `js/renderSprites.js`, `js/renderWorld.js`)**: Added `military_school` (`350 Wood`, `0 Iron`, `680 HP`, 2×2 footprint, requires `training_grounds`, Mongolia exempt) with a custom 2.5D grand war-college sprite, animated banner, and live golden research progress bar.
- **Balanced Troop Levels & Lv.3 Elite Doctrines (`js/data.js`, `js/gameSim.js`, `js/mapView.js`, `js/audio.js`)**:
  - All troops start at **Lv.1** and upgrade per unit class at the Military School: **Lv.2 Veteran (`120 Gold · 35s`)** and **Lv.3 Elite (`240 Gold · 55s`, cap 3)**.
  - Impactful, calibrated per-level scaling (`+15–30 HP`, `+1.75–4.0 Dmg` for combat troops / `+0.5 Dmg` for Priest, `+0.15 Speed`; Archers/Priests also gain Range) plus situational **Lv.3 Elite Doctrines** (*Shield Wall*, *Bodkin Volley*, *Lance Charge*, *Plate Joust*, *Scythed Wheels*, *Hoplite Brace*, *Siege Trample*, *Sacred Reach*) verified via combat-matrix simulation so Lv.3 hits hard without overpowering hard counters or 2v1 numerical superiority.
  - Retroactively upgrades all living troops and stacks cleanly with Spartan Phalanx, Revolution King `+20 HP`, and Siege Castle `×1.5 HP`; refunds 50% Gold if a Military School is destroyed mid-research.
- **Battlefield Rank Badges, AI Adoption, Multiplayer Sync & Post-Match Tech Timeline (`js/renderWorld.js`, `js/aiController.js`, `js/gameSim.js`, `js/mapView.js`, `index.html`, `js/i18n.js`)**: Silver `II` (Lv.2) and Gold `III` (Lv.3) on-unit badges, Medium/Hard AI & Revolution King Military School research, full 10-player Multiplayer command/snapshot sync, and a new **Tech & Levels** tab with chronological research timeline in Match Stats (EN / 中文 / ES).

## [v2.17.0] - 2026-12-26
### Added — Archetype Troop Sound Effects & Persistent Ground-Layer Dead Bodies
- **Per-Archetype Unit Click, Battle & Dying Audio (`js/audio.js`, `js/mapView.js`, `js/renderFx.js`, `js/gameSim.js`)**: Added zero-asset procedural foley & formant-synthesized SFX for every unit archetype:
  - *Unit Click / Double-Click*: distinct cues for Villager, Miner, Melee, Archer, Mounted Archer, Cavalry, Knight, Chariot, Spartan, Elephant Rider, Priest, and Egyptian Mummy (`AOE_AUDIO.playUnitSelect`).
  - *Battle*: layered steel sword clashes, bronze spear thrusts, heavy knight strikes, bow twang + arrow impact thuds (`arrow_hit`), cavalry/chariot slams, war-elephant stomps (fixing `'elephant'` → `'elephant_rider'`), and priest orb casts.
  - *Dying*: expressive formant vocal collapse + body fall thud (`death_human`), descending horse whinny + armor fall (`death_cavalry`), wooden chariot crash (`death_chariot`), elephant dying bellow (`death_elephant`), and sandy mummy dissipation (`death_mummy`), all stereo-panned and cooldown-throttled through the master compressor.
- **Persistent Fading Ground-Layer Dead Bodies (`js/renderFx.js`, `js/renderWorld.js`)**: Upgraded to a 220-slot zero-allocation corpse pool (`0.42s` fall → `12.5s` fallen body on terrain with faction colors & ground stain → `3.5s` smooth fade-out; Egyptian Mummies dissolve rapidly in teal wisps), rendered in a dedicated ground pass strictly *under* living units and buildings.
- **Multiplayer Guest Parity (`js/gameSim.js`)**: `applySnapshot()` now infers fallen corpses, dying SFX, and melee combat slashes on Guest clients with zero extra network payload.

## [v2.16.0] - 2026-12-17
### Added — Live Interactive Playable Tutorial + Persistent Top-Left Exit Button
- **Main Menu Tutorial Entry (`index.html`, `js/menu.js`, `css/styles.css`)**: Added a prominent **Tutorial** button on the Main Menu header that launches the live 7-step interactive training scenario in 1 click without overwriting saved skirmish settings.
- **Always-Available Top-Left Exit Button (`index.html`, `css/styles.css`, `js/tutorial.js`)**: Added a dedicated high-contrast **`← Exit Tutorial`** button fixed at the top-left (`z-index: 10050`, strictly above all HUD controls, build menus, popups, banners, and modals) so players can exit cleanly to the Main Menu at any instant.
- **Deterministic Training Valley & Passive Outpost (`js/worldGen.js`, `js/gameSim.js`, `js/aiController.js`)**: Added a curated 120×120 flat training valley with guaranteed nearby Trees, Berry Bushes, a 500-Gold Mountain, clear same-altitude building zones, accelerated tutorial build/train speeds, paused starvation upkeep, and a passive Training Outpost (2 dummy guards + 220-HP Base).
- **Live State-Machine Tutorial, Spatial Guidance & Soft-Lock Guard (`js/tutorial.js`, `js/renderWorld.js`, `js/mapView.js`, `js/i18n.js`)**: Implemented real simulation-driven progression across 7 steps (Select Base/Villager → Gather Wood/Food → Build Hut/Farm → Continuous Wall Building + Cancel → Build Training Grounds & Train Troop → Double-Click/Box Squad + `Go`/`Attack` → Destroy Enemy Outpost), pulsing world-space beacons + off-screen directional edge arrows, non-blocking HUD spotlight rings, automatic resource/villager/squad soft-lock recovery, and full EN / 中文 / ES localization.

## [v2.15.3] - 2026-12-15
### Enhanced — Siege Mode Citadel Fortifications & Castle Aura
- **1000-HP Starting Siege Castle Walls + Fast Repair & Replacement (`js/gameSim.js`, `js/renderWorld.js`, `js/mapView.js`, `js/aiController.js`)**: All starting Siege wall tiles now start with **1,000 HP**; repairing them is **6× faster** (`+60 HP/s`), and replacing any destroyed wall on an original castle wall spot builds in **0.5s** (2× faster) with a full **1,000 HP** (with subtle dashed blueprint markers on breached tiles and automatic Defender AI repair/replacement).
- **+50% Defender Troop HP Inside the Starting Castle (`js/gameSim.js`, `js/mapView.js`)**: Defending players' and AI's military troops receive **+50% Max HP** (`1.5×`, proportional HP scaling on entry/exit) while inside the starting castle area, synced in Multiplayer (`scb`) and badged `🏰 Castle (+50% HP)` in the troop popup.
- **Out-of-Combat Castle Regeneration (`js/gameSim.js`)**: All Defending troops, villagers, miners, and completed buildings inside the starting castle area slowly recover HP (`+2.5 HP/s` units, `+6 HP/s` buildings) once out of combat for `4.0s`.

## [v2.15.2] - 2026-12-15
### Added — Mongolia 0-Gold Cavalry Perk
- **No Gold Required for Mongolian Cavalry (`js/gameSim.js`, `js/aiController.js`, `js/mapView.js`, `js/data.js`, `js/i18n.js`)**: Added `SIM.getUnitTrainGoldCost(sim, slot, unitType)` returning `0` for Mongolian Cavalry (both Villager training and direct Horse Field training, plus AI Mongolia), while keeping 20 Gold for other civilizations. Updated popups, Horse Field summary, Main Menu perk text, and Rules & Perks Codex across EN / 中文 / ES.

## [v2.15.1] - 2026-12-15
### Fixed — Smart Wall & Siege Gate Pathfinding
- **Fixed Wall-Blind Coarse Fallback & Long-Range Citadel Routing (`js/gameSim.js`)**: Prevented the coarse 4×4 mountain router from ever overriding a path when walls were touched, added 36-tile horizon clamping + `6,500` expansion budget + `0.34` corner clearance in `findWallDetourPath`, and expanded proactive wall lookahead in `moveUnitToward` to `24` tiles so villagers and troops near own/allied/enemy walls immediately route to the nearest Gate or opening instead of running into the wall.
- **Wall-Aware Resource Picking & South Gate Groves (`js/gameSim.js`, `js/worldGen.js`)**: Updated `findNearestResource` to prefer trees/berries reachable without detouring across solid walls and placed starter tree groves flanking the Siege South Gate.

## [v2.15.0] - 2026-12-15
### Added — New Game Mode: Siege (Defenders vs. Attackers)
- **Siege 2-Team Picker & Roster Toggle (`js/data.js`, `js/state.js`, `js/menu.js`, `js/multiplayer.js`, `server.py`, `css/styles.css`, `js/i18n.js`)**: Added **Siege** as the 4th Game Mode in the 2×2 Game Mode Picker (Singleplayer & 10-Player Multiplayer), with per-slot **🏰 Defender / ⚔️ Attacker** role buttons and HUD badges (`🏰` / `⚔️`).
- **Central Walled Citadel with Open Gate & 4 Prebuilt Archer Towers (`js/worldGen.js`, `js/gameSim.js`)**: All Defending Bases spawn clustered together in the center of the map inside a prebuilt stone **Wall box** with an open 5-tile southern **Gate** and **4 prebuilt Archer Towers** guarding the gate and corners (plus a safe courtyard Gold Mountain and outer tree groves).
- **Attacker Outer Ring & 30% Faster Training/Spawning (`js/worldGen.js`, `js/gameSim.js`, `js/mapView.js`, `js/renderWorld.js`, `js/aiController.js`)**: Attacking players spawn surrounding the citadel around the outer map ring and receive a **30% time reduction** (`SIEGE_ATTACKER_TIME_MULT = 0.7`) on all troop training and Base villager spawning (`3.5s` vs `5s`), reflected live in Base/Villager/Military popups and progress bars.
- **Base-Destruction Victory Condition (`js/gameSim.js`, `js/i18n.js`)**: Defenders win by destroying every Attacking Base, and Attackers win by destroying every Defending Base.

## [v2.14.6] - 2026-12-14
### Improved — Revolution King AI Overhaul
- **Boss-Tier King AI Profiles (`js/aiController.js`)**: Added dedicated `KING_PROFILES` (`easy` / `medium` / `hard`) so an AI Revolution King is always significantly stronger than Rebel AIs at every difficulty — faster decision tempo, up to 2 simultaneous buildings per tick, up to 2–5 simultaneous multi-station troop recruits per tick, multi-Base villager spawning across captured Rebel Bases, and fixed Iron upkeep scaling to properly include the King's `N×` Revolution resource multiplier.
- **Fortress Defense & Emergency Recall (`js/aiController.js`)**: King AI builds an early 360° ring of **Archer Towers** around its Base (respecting `v2.14.4` 10t/15t proximity rules), defends a wide `24–28` tile radius around all owned Bases, proactively repairs Bases & Towers below `90%` HP, and emergency-recalls troops if any Base drops below `68%` HP.
- **Garrison & Rebel-Hunting Counterpushes (`js/aiController.js`)**: Keeps a dedicated home garrison (`~28%`, 4–12 troops) while launching decisive counterpushes (immediately after repelling an attack or when a full strike force gathers) aimed at the most vulnerable Rebel Base (`findBestRebelTarget`) to capture Bases and snowball `+100` Pop Cap per defeated Rebel.

## [v2.14.5] - 2026-12-14
### Added & Fixed
- **China +6 Gold Mining Perk (`js/gameSim.js`, `js/data.js`, `js/i18n.js`)**: Chinese Miners now gather **6 Gold** per Gold Mountain trip instead of 5 (scaled by Revolution King multiplier when applicable), with updated Miner status text, China clan card, Build Menu summary, and Rules & Perks Codex in EN / 中文 / ES.
- **Automatic Mountain Pathfinding Fix (`js/gameSim.js`)**: Removed the walls-only gate on A* pathfinding and upgraded obstacle navigation to a unified zero-GC two-tier A* router (fine 1-tile A* with `pad = 58` and `MAX_EXPAND = 4200` + global 4×4 coarse-grid A* fallback `findCoarseMountainPath` + mountain corner clearance `isMountainNear`). Villagers, Miners, and Military Troops now reliably find their way around massive circular mountains and mountain ranges without getting stuck.

## [v2.14.4] - 2026-12-14
### Added — Archer Tower Proximity Rules
- **First Tower Within 10 Tiles of Base (`js/gameSim.js`, `js/renderWorld.js`, `js/aiController.js`)**: A player's (or AI's) first **Archer Tower** must be placed within **10 tiles** of their Base (`ARCHER_TOWER_FIRST_BASE_RANGE = 10`).
- **Additional Towers Within 15 Tiles of Another Tower (`js/gameSim.js`, `js/renderWorld.js`, `js/aiController.js`)**: Every subsequent **Archer Tower** (and any Archer Tower relocation) must be placed within **15 tiles** of an existing friendly Archer Tower (`ARCHER_TOWER_CHAIN_RANGE = 15`), with dashed visual placement boundary rings and localized error tooltips in EN / 中文 / ES.

## [v2.14.3] - 2026-12-14
### Changed & Patched
- **Immovable Bases (`js/gameSim.js`, `js/mapView.js`, `js/i18n.js`)**: Hid the **Move** button when selecting any **Base** and blocked `commandMoveBuilding` for `type === 'base'` across Singleplayer and Multiplayer, while keeping Move enabled for all other buildings.
- **Mongolia Horse Field Exemption (`js/data.js`, `js/gameSim.js`)**: Added explicit `exemptSocieties: ['mongolia']` on `horse_field` and an explicit Mongolia bypass in `getMissingBuildingPrerequisite` so Mongolian players and AI can always build **Horse Fields** directly without Training Grounds.

## [v2.14.2] - 2026-12-14
### Added — Building Tech-Tree Prerequisites
- **Melee Training Grounds Prerequisite (`js/data.js`, `js/gameSim.js`, `js/aiController.js`, `js/mapView.js`)**: **Horse Field** and all society special unit training buildings (**Cart Grounds**, **Agoge**, **Elephant Training**, **Mosque**) now require a completed **Training Grounds** for both human players and AI (Mongolia is exempt for Horse Field since it cannot build Training Grounds).
- **Archery Academy Prerequisite**: **Archer Towers** now require a completed **Archery Academy** for both human players and AI.
- **Build Menu Lock Indicators & Codex (`js/mapView.js`, `css/styles.css`, `js/i18n.js`)**: Locked buildings display `🔒 Requires <Building>` in amber in the Build menu and unlock immediately once the prerequisite finishes constructing.

## [v2.14.1] - 2026-12-14
### Balanced — Revolution Mode (King Buffs & Rebel Base Takeover)
- **Royal Starting Town (`js/gameSim.js`)**: The designated Revolution **King** (player or AI) now starts with **20 Villagers** and **5 completed Huts** around their Base (Rebels still start with 2 Villagers & 1 Base).
- **1-Second Build Time (`js/gameSim.js`)**: The King now constructs and relocates any building in **1.0 second**.
- **Rebel Base Takeover & +100 Pop Cap Snowball (`js/gameSim.js`, `js/i18n.js`)**: Whenever the King defeats a Rebel (destroying their Base or eliminating their population), the King immediately takes over that Rebel's Base at full HP (clearing enemy targets cleanly) and gains **+100 Population Cap** (`300 → 400 → 500...`, synced in Multiplayer via `rbc`). Renamed roster pill to `👑 King` (`👑 国王` / `👑 Rey`).

## [v2.14.0] - 2026-12-13
### Added — Revolution Game Mode (1 vs All Boss)
- **Revolution 1-vs-All Mode & Roster Boss Picker (`js/data.js`, `js/state.js`, `js/menu.js`, `js/multiplayer.js`, `server.py`, `css/styles.css`, `js/i18n.js`)**: Added **Revolution** to the Game Mode selection modal across Singleplayer and 10-Player Multiplayer (WebRTC P2P + WebSocket LAN). Click the **👑 Boss / ⚔️ Rebel** button on any player or AI row to designate the one-man Boss team (`Team 1`) while all other players & AI automatically ally as Rebels (`Team 2`).
- **Boss Asymmetric Buffs (`js/gameSim.js`, `js/mapView.js`)**: The designated Revolution Boss starts with a **300 Population Cap**, builds all buildings in **half the time** (`5s` standard, `0.5s` walls, `2.5s` relocations), gains **N× resources** equal to the number of opposing players/AIs (`1v2 = 2×`, `1v3 = 3×`, `1v9 = 9×` across Wood, Berries, Farms, Iron Mines, and Gold Mountains), and grants **+20 extra HP** to every trained military troop (including Spartan Phalanx & Priest conversions).

## [v2.13.1] - 2026-12-13
### Fixed — Automatic Wall Detour Pathfinding (Villagers & Troops)
- **8-Directional Bounded Grid A* Around Walls (`js/gameSim.js`)**: Added zero-GC preallocated grid A* pathfinding (`findWallDetourPath`) with O(1) wall-tile hash indexing (`_wallTileMap`), strict no-corner-cutting on diagonals, line-of-sight string-pulling smoothing (`hasClearWallLOS`), and automatic cache invalidation on wall placement/destruction (`_wallRevision`). Villagers, Miners, and all Military Troops now smoothly route around long wall lines, L/U corners, and through 1-tile gate gaps instead of getting stuck, while enemy troops automatically breach completely sealed enemy walls.

## [v2.13.0] - 2026-12-13
### Added — 1-Tile Stone Walls & Persistent Continuous Wall-Building Mode
- **1-Tile Stone Walls (`js/data.js`, `js/gameSim.js`, `js/renderSprites.js`)**: Added the `wall` defensive structure available to all 10 civilizations (`1×1` tile footprint, `5 Wood · 5 Iron`, `100 HP`), rendered with a crisp 2.5D crenellated ashlar-stone sprite and exact `1×1` placement preview.
- **1-Second Self-Construction & Tactical Collision (`js/gameSim.js`)**: Walls automatically construct over `1.0s` without requiring or interrupting any villager (`selfConstructing: true`, synced in multiplayer via `sc`), block unit movement across walled tiles (with escape-outward safety if built on top of a unit), and cause blocked enemy troops to attack enemy walls automatically.
- **Persistent Wall-Building Mode (`js/mapView.js`, `js/i18n.js`)**: Selecting **Wall** keeps wall-building mode continuously active across placements without re-clicking the Build menu until the player explicitly clicks **Cancel** (or presses `Esc`). Updated EN / 中文 / ES localization, Rules & Perks Codex, and Release Notes.

## [v2.12.0] - 2026-12-13
### Added
- **Game Mode Selection Button & Picker Modal (`index.html`, `css/styles.css`, `js/menu.js`, `js/i18n.js`)**: Added a dedicated **Game Mode** selection button in both the Main Menu and Multiplayer Lobby that opens an imperial Game Mode Picker modal comparing **Classic** and **Deathmatch** starting rules (localized in EN / 中文 / ES, with live Host sync in 10-player Multiplayer via WebRTC P2P and `server.py`).
- **Deathmatch Game Mode (`js/data.js`, `js/state.js`, `js/gameSim.js`, `js/multiplayer.js`, `js/mapView.js`, `server.py`)**: Named the standard start **Classic** (`1 Base`, `2 Villagers`, `50 Food`, `2/5 Pop`) and introduced **Deathmatch**, where every player and AI empire starts with **1 Base + 10 completed Huts** (`55` Pop Cap / `75` for India), **10 Villagers**, **1,000 Wood**, **2,000 Iron**, **1,000 Food**, and **500 Gold**, plus a top-left in-game `Deathmatch` HUD badge.

## [v2.11.0] - 2026-12-13
### Added
- **Direct Military Building Training (`js/gameSim.js`, `js/mapView.js`, `index.html`, `js/i18n.js`)**: Clicking any owned military/training building (`training_grounds`, `archery_academy`, `horse_field`, `gold_mine`, `cart_grounds`, `agoge`, `elephant_training`, `mosque`) now displays direct **Train &lt;Unit&gt;** button(s) (including both Cavalry and Knight on France's Horse Field). Clicking summons a villager from your nearest Base (`5s`) who automatically walks straight to that building and trains into that troop (fully synced in 10-player Multiplayer via `queue_building_train` with full Iron/Gold refund on cancellation or destruction).

### Fixed & Clarified
- **No Per-Type Troop Cap & Hardened Station Occupancy (`js/gameSim.js`, `js/mapView.js`)**: Hardened `isWorkBuildingOccupied` so only villagers actively in `moving_to_building` / `working_*` / `training` states (or active Base recruit orders) lock a building — preventing stale locks on Horse Fields — verified zero per-unit-type caps (players can train Cavalry up to full 150/170 Pop Cap), and updated Villager & Building training buttons to show exact missing requirements (`Need 20 Gold`, `Need 15 Iron`, `Need 2 Pop`, `Need Base`, or `Busy`).

## [v2.10.0] - 2026-12-13
### Added
- **Post-Game Match Statistics Page (`js/gameSim.js`, `js/mapView.js`, `index.html`, `css/styles.css`, `js/i18n.js`)**: Tracks lifetime per-player match stats (**Kills, Deaths, Damage Dealt, Buildings Destroyed, Conversions, Wood/Iron/Gold/Food Acquired, Tribute Sent/Received, Peak Population, Units Trained, Buildings Built**) across Singleplayer and 10-player Multiplayer. Click **Match Stats** on the Victory/Defeat screen to inspect personal summary cards, MVP highlights, and the 4-tab All-Empires Scoreboard (**Overview / Military / Economy / Empire**).

### Fixed
- **End-of-Game "Return to Main Screen" Button Unclickable (`js/fullscreen.js`, `js/mapView.js`)**: Fixed a typo in `AOE_FULLSCREEN.setGameplayShield` (`'game-over-modal'` instead of `'gameover-modal'`) that left `inert=""` applied to the Victory/Defeat modal and blocked clicks on **Return to Main Screen** and **Play Again** at the end of every match.

## [v2.9.2] - 2026-12-13
### Changed
- **Unsquaded-First Double-Click Auto-Squadding (`js/gameSim.js`, `js/i18n.js`)**: Double-clicking an unsquaded unit now prioritizes and groups up to **10 unsquaded units of the same type** without stealing from existing saved squads (`sim.squads`), allowing players to cleanly split 20 same-type troops into Squad 1 (10) + Squad 2 (10) in two double-clicks.

## [v2.9.1] - 2026-12-13
### Added
- **Double-Click / Double-Tap Same-Type Auto-Squadding (`js/gameSim.js`, `js/mapView.js`, `js/i18n.js`)**: Double-clicking (or double-tapping on touchscreens) any owned unit automatically groups up to **10 nearest living units of the exact same type** into an active Squad (`SIM.selectSameTypeSquad`), opening the Squad Command Panel immediately for `Go` / `Attack` / `Stop` / `Disband` or key binding (`1–9, 0`).

## [v2.9.0] - 2026-12-13
### Added
- **Direct Allied Resource Tribute (`js/gameSim.js`, `js/mapView.js`, `index.html`, `css/styles.css`, `js/i18n.js`)**: In Team Mode (Singleplayer & 10-Player Multiplayer), players with living teammates get a left-side **Tribute (`送资源`)** button opening a scrollable drawer showing each ally's live resources and letting you send Wood, Iron, Gold, or Food directly (`10 / 25 / 50 / 100 / Half`, 0% tax) with floating base text, `send_tribute` P2P remote command sync, and live recipient toast notifications.

### Changed
- **All Damage Halved (`js/data.js`, `js/gameSim.js`, `js/i18n.js`)**: Halved every unit attack (`Melee 7.5`, `Archer 6`, `Cavalry 10`, `Knight 12`, `Chariot 12.5`, `Spartan 11`, `Elephant Rider 20`, `Priest 0.5`), Archer Tower attack (`4.5`), and all counter bonuses (`+2.5` standard, `+6` Chariot vs Melee), and updated the EN/中文/ES Rules & Perks Codex.

## [v2.8.0] - 2026-12-12
### Performance & Architecture
- **32×32 Offscreen Flora Chunks & Incremental Tree Regen (`js/renderWorld.js`, `js/worldGen.js`, `js/gameSim.js`)**: Batched static 2.5D trees and berry bushes into 1-tile-padded 32×32 offscreen flora chunks (slashing Forest map vegetation draws from ~2,414/frame to ~4–6/frame) and eliminated periodic `sim.allChunksDirty = true` terrain re-bake spikes (previously up to 28.8ms p99).
- **Incremental Dirty-Rect Minimap Updates (`js/worldGen.js`, `js/mapView.js`)**: `revealCircle` returns exact newly-revealed tile bounds; `rebuildMinimapBuffer` patches only changed sub-rectangles via `putImageData` dirty rects instead of scanning all 193,600 pixels every 180ms (previously 12–17ms p95/p99 spikes).
- **Zero-Allocation Hot Paths & Building Spatial Grid (`js/renderWorld.js`, `js/gameSim.js`)**: In-place quicksort on `sortPool` (zero `slice()`), reused Sets/slot arrays, pooled spatial grid cell arrays, and building spatial grid indexing (`_bldgGrid`) eliminating O(U × B) enemy building scans.
- **Hardware Tier Detection, Dynamic Resolution Scaling & Dead-Code Pruning (`js/mapView.js`)**: Added Saltline-inspired GPU/touch hardware tier detection + rolling 45-frame dynamic DPR scaling with exponential backoff for Chromebooks/tablets, and removed ~60 KB of unreachable pre-remaster 2D render code.

## [v2.7.1] - 2026-12-12
### Added
- **Gold Mountain Auto-Respawn (`js/worldGen.js`, `js/gameSim.js`, `js/i18n.js`)**: Whenever a 4-tile Gold Mountain is completely mined out (`0 / 500 Gold`), a fresh 4-tile `500-Gold` Mountain automatically spawns on open passable land (avoiding buildings, water, mountains, and existing mines), updating the Minimap, terrain chunks, and 10-player Multiplayer (`snap.gmn` + full-world rejoin sync). Updated Rules & Perks Codex accordingly.

## [v2.7.0] - 2026-12-12
### Added
- **New Gold Resource & 4-Tile Gold Mountains (`js/worldGen.js`, `js/renderSprites.js`, `js/renderWorld.js`, `index.html`)**: Every map randomly generates multiple 4-tile (`2×2`) Gold Mountains (`500 Gold` each, with 1 guaranteed near every player's starting Base plus contested deposits map-wide), rendered in 2.5D with golden shimmer, shrinkage tiers, minimap gold markers, tile inspector readout, and multiplayer diff sync.
- **Gold Mine Building & Miner Unit (`js/data.js`, `js/gameSim.js`, `js/aiController.js`, `js/mapView.js`)**: Added the **Gold Mine** (`50 Wood`, 4 tiles, trains 1 Villager into a **Miner** in `10s`) and the **Miner** unit (auto-mines Gold Mountains for `+5 Gold` per trip, returning to nearest Base or Gold Mine). Clarified existing Iron Mine label (`Iron Mine` / `铁矿场`).
- **20-Gold Base Training Cost for Advanced/Special Troops (`js/data.js`, `js/gameSim.js`, `js/aiController.js`)**: All troops except Villagers, Miners, Melee Troops, and Archers (i.e. Cavalry, Knight, Chariot, Spartan, Elephant Rider, and Priest) now require **20 Gold** in addition to their Iron cost (with full refund on cancellation). AI builds Gold Mines, trains Miners, and checks Gold before training advanced troops.
- **Rules & Perks Codex Update (`js/i18n.js`)**: Documented Gold, 4-tile 500-Gold Mountains, Gold Mine, Miner, and 20-Gold advanced troop rules across Gameplay, Buildings, Units & Counters, Clans, and World tabs in EN / 中文 / ES.

## [v2.6.2] - 2026-12-12
### Added
- **Idle Villager Exclamation Indicator (`js/renderWorld.js`)**: Own villagers with no active task (`state === 'idle'`) display a bobbing golden `!` badge above their heads until assigned a task.

## [v2.6.1] - 2026-12-12
### Fixed
- **Squad Panel Layout & Overflow (`css/styles.css`, `index.html`)**: Fixed squad number buttons (`1–9, 0`) and command buttons overflowing past the right border of `.squad-panel` on tablets/laptops by switching key grid to responsive `5×2` and command buttons (`Go`, `Attack`, `Stop`, `Disband`) to a `2×2` grid strictly contained within `.squad-panel`.
- **Always-Available Squad Disband (`js/mapView.js`, `js/i18n.js`)**: Made `#sq-disband` always visible inside the Squad Panel so players can disband saved squads or clear/detach unsaved boxed selections at any time.

## [v2.6.0] - 2026-12-12
### Added & Fixed
- **WebRTC ≤12 KB Application-Layer Auto-Chunking (`js/multiplayer.js`)**: Automatically splits snapshots larger than 12 KB into numbered chunks (`__chunk`) and reassembles them with stale-entry eviction, preventing WebRTC `sctp.maxMessageSize` (16–64 KB) DataChannel closures during 150–400 unit battles or full-world rejoins.
- **Web Worker Background Heartbeats & `connEpoch` Anti-Race Guard (`js/multiplayer.js`, `js/mapView.js`)**: Moves Host background sim/snapshot ticks and P2P keepalives onto inline Blob Web Workers so backgrounded tabs no longer trigger false timeouts, and tags every connection lifecycle with a monotonic `connEpoch`.
- **In-Game Match Clock (`MM:SS`) & Persistent Flight Recorder (`index.html`, `js/mapView.js`, `js/multiplayer.js`)**: Displays authoritative match elapsed time in the top HUD bar plus a clickable multiplayer telemetry pill opening a live diagnostics modal (`RTCPeerConnection.getStats()` RTT, ICE state, LAN vs Direct Internet STUN vs TURN path, snapshot/chunk sizes, 400-event `localStorage` flight log with Copy/Download JSON).
- **Active Host Discovery (`GET /api/lobbies` + `BroadcastChannel` + Serverless P2P Directory Hub)**: Clients opening Join automatically scan and list live open Hosts for 1-click Join without manually typing room codes.
- **Client `"I'm Ready"` Check & All-Ready Start Gate (`server.py`, `js/multiplayer.js`, `js/menu.js`)**: Non-host players toggle `"I'm Ready"` in the lobby; Host's Start Match button and server/host start validation strictly wait until every connected human player is Ready.

## [v2.5.1] - 2026-12-12
### Fixed & Improved
- **Multiplayer Anti-Lag & Anti-Freeze (`js/multiplayer.js`, `js/gameSim.js`, `js/mapView.js`, `server.py`)**:
  - Compacted state snapshots by omitting zero/default fields (~45–55% smaller JSON) and throttled snapshot bursts + cadence to ~9 Hz (`110ms`) to prevent WebRTC SCTP congestion.
  - Added per-guest 64 KB send-buffer backpressure protection so slow/jittery WiFi connections skip stale state frames instead of freezing or crashing.
  - Added Host PeerJS signaling auto-reconnect, 3s P2P ping/pong keepalive, and 7.5s silent-freeze detection.
  - Enabled **Seamless In-Game Reconnect** (both automatic background reconnect without triggering Defeat AND manual rejoin by re-entering the 6-character room code), restoring human control (`restorePlayerToHuman`) with a targeted full-world terrain/entity resync snapshot.

## [v2.5.0] - 2026-12-12
### Added & Changed
- **Scrollable Mobile & iPad Menus (`css/styles.css`, `js/mapView.js`)**: Constrained `.build-menu` and `.villager-popup` (Villager/Building/Troop popups) strictly inside safe-area `100dvh` with smooth touch/wheel vertical scrolling on `.build-list` and `.vpop-actions` so every building and training button is reachable on phones and iPads.
- **Villager-Driven Construction (`10s`), Priority Dispatch & Task Resume (`js/gameSim.js`, `js/renderWorld.js`, `js/aiController.js`)**: All buildings now require 1 villager to walk over and construct for 10 seconds (rendered with rising 2.5D scaffolding + progress bar), then automatically return to their previous task. Villager selection strictly prioritizes **Idle → Miners → Farmers → Others**, allowing players and AI to construct *X* buildings simultaneously with *X* villagers.
- **Building Repair (`+10 HP/s`) & Move (`5s` rebuild)**: Clicking any owned building now provides **Repair** (dispatches 1 villager to walk over and restore 10 HP/sec) and **Move** (pick a new spot; 1 villager walks over, relocates the building, and rebuilds it in 5 seconds), fully synced in 10-player multiplayer.

## [v2.4.0] - 2026-12-12
### Added & Fixed
- **Procedural Medieval BGM & Spatialized SFX (`js/audio.js`)**: Dynamic D-Dorian lute, flute, brass horn & war-drum soundtrack that responds to live combat intensity, plus rate-limited spatial SFX for gathering, building, training, melee/arrow/heavy attacks, Priest conversions, Mummy undead, building collapse, squad commands, and Victory/Defeat fanfares. Synced Sound/Mute buttons added to Main Menu, Lobby, and In-Game HUD.
- **Tablet Fullscreen Anti-Virtual-Keyboard-Spoofing Fix (`js/fullscreen.js`)**: Isolated battle fullscreen to input-free `#game-screen`, shielded off-screen Menu/Lobby/Modal inputs with `inert` + `disabled` during gameplay, suppressed canvas text-selection/callouts (`-webkit-touch-callout: none`, `selectstart`), auto-blurred HUD buttons, and gracefully stepped out of native fullscreen on touch text-input focus so tablet browsers no longer pop "virtual keyboard spoofing" prompts.

## [v2.3.1] - 2026-12-12
### Fixed & Added
- **Serverless WebRTC P2P Multiplayer on GitHub Pages**: Added dual-transport networking in `js/multiplayer.js` with bundled first-party `js/vendor/peerjs.min.js`. Static hosts (`*.github.io`, `*.pages.dev`, `*.netlify.app`, `*.vercel.app`) automatically run 10-player Create Lobby / 6-character Join Code / Team Mode / real-time match sync over WebRTC DataChannels with zero backend server required, while `server.py` deployments continue using native WebSocket `/ws`.

## [v2.3.0] - 2026-12-12
### Added
- **Unified Multi-Touch Tablet Controls (`PointerEvent`)**: Single-finger map panning, smooth two-finger pinch-to-zoom anchored to midpoint (`[1.0, 2.6]`), touch minimap jump/drag, and expanded fingertip hit targets without browser scroll/bounce conflicts.
- **Touch Squads & Two-Step Precision Build**: Added on-screen `Box Squad` toggle button (single-finger drag box select up to 10 units, tap-to-assign 1–9/0, recall, Go/Attack, Disband) and two-step touch building placement with draggable 2.5D preview ghost + `Confirm Place` / `Multi` / `Cancel` controls.
- **Cross-Platform True Fullscreen (`F11`-equivalent)**: Added synced Fullscreen toggle buttons in Main Menu, Multiplayer Lobby, and In-Game HUD using Fullscreen API + `F11`/`Esc` synchronization + live canvas resize, plus `manifest.json` PWA standalone metadata, `100dvh` safe-area layout, and iPadOS Safari immersive fallback toast.
- **Tablet Responsive Ergonomics**: Non-overlapping Landscape (`1180×820`) & Portrait (`768×1024`) HUD layouts with ≥ `44×44px` touch targets on coarse/tablet viewports.

## [v2.2.0] - 2026-12-12
### Added
- **Trilingual Support (`EN` / `中文` / `ES`)**: Live language switcher in the Main Menu, Multiplayer Lobby, and In-Game HUD (persisted in `localStorage` and configurable via `?lang=en|zh|es`).
- Full localization of all 10 civilizations, 12 buildings, 11 unit visuals, 5-tab Rules & Perks Codex, popups, terrain inspector, floating battle alerts, and Victory/Defeat screens.
- **Version Badge & Release Notes Modal**: Clickable `v2.2.0` pill and `Release Notes` button in the Main Menu header displaying the localized version history.
- **Deployment Config**: Added `.nojekyll`, `.gitignore`, and `render.yaml` for GitHub Pages and Render HTTPS deployment.

## [v2.1.0] - 2026-12-12
### Changed
- **2.5D Commercial Renderer Overhaul**:
  - `32×32` offscreen terrain chunk cache with smooth meadow noise, 45° elevation bevel shading, shoreline foam, and viewport-clipped feathered Fog of War.
  - 12 distinct 2× supersampled 2.5D building silhouettes with waving faction banners, active production glow, and dynamic `<60%` cracks/smoke + `<30%` flames.
  - 11 articulated multi-frame unit sprites (Idle / Move / Attack / luminous Hit Flash + micro-shake), pooled combat FX, weapon slash arcs, parabolic arrows, Priest conversion beams, and `10×10` spatial grid acceleration.

## [v2.0.0] - 2026-12-11
### Added
- 10-player WebSocket Multiplayer Lobbies with 6-character join codes and AI fill option.
- Team Mode with allied vision sharing, zero friendly fire, and team victory detection.
- Dual troop movement modes (`Go` vs `Attack`), escalating AI attack waves, 5 Food / 20s farming, and 5-tab Rules & Perks Codex.

## [v1.5.0] - 2026-12-11
### Added
- 10 unique clans with exclusive buildings & special troops (China, France Knight, England, India, Egypt Mummy, Rome Chariot, Greece Spartan Phalanx, Mali Elephant Rider, Mongolia Mounted Archer, Persia Priest).
- Unit counter triangle bonus damage and single-villager-per-station training limits.

## [v1.0.0] - 2026-12-10
### Added
- Core 2D RTS game engine, 6 procedural map types, 6 altitude tiers, Minimap POV jump, Fog of War, Villager economy, Buildings, Archer Towers, Squad Control Groups (`1–9, 0`), Upkeep & Victory/Defeat screens.
