# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

BuildCraft (formerly MC2) — a multiplayer Minecraft-style voxel game running in the browser. Three.js client, Python WebSocket server, nginx in front for production. No build step, no bundler, no asset files (textures and sounds are generated procedurally at runtime).

## Commands

```bash
./run.sh                                  # start server (creates venv on first run), open http://localhost:8080
server/.venv/bin/python server/main.py    # same, without the venv bootstrap
for f in client/js/*.js; do node --check "$f"; done   # syntax-check client JS
server/.venv/bin/python -m py_compile server/main.py  # compile-check server
rm -rf server/data                        # reset world (new seed on next start)
```

There is no test suite or linter config. End-to-end verification is done by connecting WebSocket clients to `/ws` (Python `websockets` is in the venv) or driving headless Chrome (`google-chrome --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader`; plain `--disable-gpu` breaks WebGL context creation).

## Architecture

The load-bearing design decision: **terrain is generated client-side, deterministically, from a seed the server hands out at init**. The server stores and relays only the *diff* (player block edits, as a `"x,y,z" -> block id` map), player positions, chat, and the mob simulation. Consequences:

- All noise in `client/js/noise.js` must be integer-hash based and produce bit-identical results everywhere. Any change to terrain generation (`world.js`: `heightAt`, `treeAt`, `genChunk`) changes the world under every existing save — edits in `server/data/world.json` are positioned against the generated terrain.
- `server/terrain.py` is a **bit-exact Python port** of `noise.js` + `heightAt` + `biomeAt` + `caveAt` + `treeAt` (JS `Math.imul`/`>>>` reproduced with uint32 masking) so server-simulated mobs walk on the ground clients render and spawn per biome. If you touch `heightAt`/`biomeAt` or the noise on one side, you must mirror it on the other — verify with `tests/parity.sh` (samples all of them over a grid in Node and Python; 0 mismatches expected).
- Biomes (`biomeAt`: meadow/forest/taiga/savanna/desert/jungle from temperature+moisture noise, ~400-block wavelength) only affect surface blocks, vegetation, and day-spawn pools (`BIOME_DAY_SPAWNS` in mobs.py) — never `heightAt`.
- The server validates edits only structurally (bounds, placeable block ids, rate limits), not against terrain.
- **Real-world heightmap mode**: `tools/build_map.py` converts DGM GeoTIFF tiles (e.g. NRW open data) into `server/data/map.bin` + `map.json`. When present, BOTH sides replace the noise `heightAt` with lookups into that raster (client fetches `/map.bin` before `startGame`; outside the map it's open sea). Biomes, caves, ores, and trees still work on top. Delete the two files for seed-based generation.

The server is three files: `main.py` (protocol, commands, tickers), `terrain.py` (noise port), `mobs.py` (mob AI — `KINDS`/`HOSTILE`/`BURNS_IN_SUN` tables: passive day mobs, hostile night mobs, zombies/skeletons burn at sunrise, spiders go passive by day). Mob snapshots broadcast at 10 Hz; the client (`client/js/mobs.js`) diffs full snapshots — no spawn/despawn messages. Caves (`caveAt`, 3D noise tunnels + chambers in the stone layer y∈[5,h-3)) are carved client-side in `genChunk` AND honored server-side in `is_solid`, so mobs walk on cave floors. Ore veins (seeded per column, depth-banded: coal high, iron mid, gold low, diamond ≤13) and other world-gen extras (snow line, water springs) live only in client `world.js` `genChunk` — safe to change because the server mirrors only `heightAt`, but remember added block ids need entries in client `blocks.js`/`items.js` AND server `PLACEABLE`/`SOLID_IDS`.

Flow water is a **derived field**, never sent over the network: a source block (id 20, natural springs via `springAt` or player-placed in creative) emits water that falls (id 18) and spreads 3 tiles sideways with weakening levels (ids 23/22/21, rendered at decreasing surface heights via `surf` in `blocks.js`). Every client recomputes flow identically from terrain + edits (`flowFrom`); `setBlock` triggers a local recompute (`updateWater`), so building on a source seals it. The derived ids 18/21–23 are deliberately not in `PLACEABLE`.

Fire (block 19, lit by the Lighter item 115): the igniting client owns the simulation (`client/js/fire.js`) and drives spread/burnout via ordinary `block` edits; the server only ages fire edits out after ~12 s (`fire_ticker`) so orphaned fires die. Water/fire tiles animate by redrawing atlas tiles (`MC.blocks.animate`).

Pointer lock must always go through `MC.lockPointer()` (main.js) — it retries because Chrome rejects requests for ~1.3 s after an Esc-exit. World persistence: autosave 15 s, on shutdown, and when the last player disconnects.

### Client (`client/js/`, plain scripts, no modules)

Scripts share the `MC` global namespace and load in dependency order fixed by `index.html`: config → binds → noise → blocks → items → inventory → world → mesher → sfx (all sounds synthesized via WebAudio: footsteps by block material, door/chest/eat/hurt cues, per-kind mob calls with distance falloff, looping fire-crackle ambient) → player → players → mobs → crafting → fire → birds → fish → network → ui → invui → main. (`birds.js`/`fish.js` are purely cosmetic, client-local ambient creatures: birds, ocean fish, leaping dolphins.) `main.js` owns the game loop, chunk streaming (mesh queue with per-frame budget), and day/night; it wires everything together at `startGame()` after the server's `init` message arrives.

Item/crafting system: `items.js` is the single source for item ids (blocks < 100, tools/materials >= 100), breaking rules (hardness, preferred tool, `needsTool` gating drops), and pixel icons. `inventory.js` holds the 36-slot model (slot = `null` or `{id, n, dur?}`), `crafting.js` the recipe list (workbench id 12 within 4 blocks gates `bench: true` recipes), `invui.js` the E-menu (tabs: inventory / crafting / creative block palette). Mining is timed client-side in `player.js` (`updateMining`); placement consumes from the selected hotbar slot. Inventories persist server-side per lowercased player name (`inv` message, debounced; stored in `world.json`). When adding an item id, also extend `VALID_ITEMS`/`ITEM_DAMAGE` in `server/main.py`.

All key handling goes through `binds.js` (`MC.binds.code(action)`, persisted to localStorage, edited via the F5 menu) — never hardcode `e.code` checks for gameplay actions. UI overlays (chat, F5 key menu, F6 admin console) each have an open-flag on `MC.ui` that both `player.js` and `ui.js` keydown handlers must respect.

- `blocks.js` — block registry + texture atlas drawn onto a canvas at load (8×4 tiles of 16px). Block ids are shared protocol values with the server (`PLACEABLE` in `main.py` must match).
- `world.js` — chunk data store (16×16×96 `Uint8Array`s), terrain gen, edits overlay, dirty-chunk tracking. `getBlock` falls back to a heightmap approximation for ungenerated chunks, so `main.js` ensures a 1-chunk data margin before meshing.
- `mesher.js` — culled face meshing with per-vertex AO into two passes: solid+cutout (one material with alphaTest) and blended water. Also bakes lighting per vertex: a sky factor in the color attribute (cells with any solid block above — caves, roofed rooms — dim to 0.35), plus warm torch/fire light (edits with ids 39/19 within 9 blocks) in a custom `tl` attribute that an `onBeforeCompile` shader patch adds **emissively** on the raw texel — so torches light caves regardless of ambient/time of day. Placing/removing a light source remeshes the 3×3 chunk neighbourhood (`setBlock`); the point lights in main.js only add flicker on top.
- `player.js` — pointer lock input, AABB physics (axis-by-axis sweep), voxel DDA raycast, break/place.
- `network.js` — reconnecting WebSocket; `move` sends are throttled (100 ms) and deduplicated.

### Protocol (JSON over `/ws`)

C→S: `hello {name}`, `move {p,r}`, `block {x,y,z,id}`, `chat {text}`, `hit {id,item}` (punch mob; server maps item→damage), `cmd {text}` (admin command), `inv {s}` (inventory persistence), `chest_open {x,y,z}` / `chest_set {x,y,z,s}` (chest storage, persisted in world.json; voided when the chest block changes), `sleep {x,y,z}` (using a bed: sets the per-player spawn point, persisted; answered with `spawn_set {p}`, delivered again via `init.spawn`).
S→C: `init {id,seed,time,edits,players}`, `join`, `leave`, `moves {pl}` (10 Hz tick, only players that moved), `block`, `chat`, `sys`, `mobs {l}` (10 Hz full snapshot), `mob_die {id}`, `hurt {dmg,from}`, `con {text}` (console reply, private), `mode {creative}` (gamemode switch, private), `chest {x,y,z,s}` (reply to chest_open, private), `drop {id,n}` (mob loot to the killer, private; see `MOB_DROPS` — wool 116, raw meat 118), `throw {id,n,p}` (monkeys toss bananas 117 from p, private; client plays an arc effect and adds to the inventory), `time {time}`, `teleport {p}`, `wipe`.

Survival loop (client-side, `player.js`): hunger 0-20 drains slowly (3× while sprinting), HP regeneration requires hunger ≥ 12 and consumes it, hunger 0 starves down to 1 heart. Food items (`kind: "food"` in items.js) restore `heal` hearts + `food` hunger on right click; raw meat (118) cooks to cooked meat (119) in the furnace.

Functional blocks are plain block-id swaps driven by the interacting client (`player.js` `interact()`): doors 26/27 closed ↔ 28/29 open (two stacked edits; rendered as thin leaves via the mesher's `panel` path, never full cubes), trapdoor 30 ↔ 31, chest 33 opens the chest UI, bed 38 (foot) + 40 (head, two blocks long, placed along the player's yaw) sleeps through the night. Roof slopes are 4 ids (34-37); placement picks the variant from the player's yaw, all drop item 34.

Admin commands live in `handle_command()` in `main.py`; `/help` must stay in sync when adding one. Every player may use the console (no auth yet).

`init` is also sent on reconnect; `main.js` `startGame()` has a merge path for that case.

### Constants that must stay in sync

- `DAY_LENGTH`: `client/js/config.js` ↔ `server/main.py`
- World height 96 / chunk size 16: `config.js` ↔ `WORLD_HEIGHT` in `main.py`
- Block ids: `blocks.js` `BLOCKS` ↔ `PLACEABLE` in `main.py`

### Deployment

Dev: the Python server serves the static client itself (via the `websockets` library's `process_request` hook). Prod: nginx serves `client/` directly and proxies only `/ws` (see `nginx/buildcraft.conf`, systemd unit in README). World persists to `server/data/world.json` (autosave every 30 s when dirty + on shutdown).
