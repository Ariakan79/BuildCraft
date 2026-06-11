// World data: chunk storage, deterministic terrain generation, block edits.
// Every client generates identical terrain from the server's seed; the server
// only stores and relays the edits players make on top of it.
(function () {
  const { CHUNK, HEIGHT, WATER_LEVEL } = MC.CFG;
  const N = MC.noise;

  const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, LEAVES = 7, SAND = 8, WATER = 10, BEDROCK = 11, LOG = 6;
  const SNOWGRASS = 14, COAL_ORE = 15, IRON_ORE = 16;
  const COBBLE = 4, BRICK = 13, WINDOW = 32, ROOF = 34;
  const SPRUCE_LEAVES = 41, CACTUS = 42, DRY_GRASS = 43;
  const GOLD_ORE = 47, DIAMOND_ORE = 48;
  // blob shape shared by all ore veins (first `size` offsets are used)
  const VEIN_OFFSETS = [[0, 0, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 1],
                        [1, 1, 0], [0, 1, 1], [-1, 0, 0], [0, 0, -1], [1, 1, 1]];
  // trees per column before the local-max spacing filter (0 = no trees)
  const TREE_DENSITY = { forest: 0.022, jungle: 0.035, taiga: 0.018,
                         meadow: 0.0015, savanna: 0.003, desert: 0 };
  // flow water: a SOURCE emits water that FALLs down and spreads 3 tiles
  // sideways (L3 -> L2 -> L1, weakening). Flow cells are *derived*, never
  // sent over the network: every client recomputes them from terrain + edits.
  const FALL = 18, SOURCE = 20, L1 = 21, L2 = 22, L3 = 23;
  const FLOW_RANK = { [FALL]: 4, [L3]: 3, [L2]: 2, [L1]: 1 };
  const FLOW_DRIFT = 12;        // max horizontal distance water travels from its source
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const SNOW_LINE = 62;   // grass tops above this height get snow
  // real-world map overlay classes (tools/build_overlay.py, NRW ALKIS data)
  const OV_FOREST = 1, OV_GROVE = 2, OV_ROAD = 3, OV_PATH = 4, OV_WATER = 5, OV_BUILDING = 6;

  class World {
    constructor(seed) {
      this.seed = seed | 0;
      this.chunks = new Map();      // "cx,cz" -> Uint8Array
      this.heights = new Map();     // "x,z" -> terrain height (cache)
      this.biomes = new Map();      // "x,z" -> biome name (cache)
      this.edits = new Map();       // "x,y,z" -> block id (server-authoritative)
      this.dirty = new Set();       // chunk keys needing remesh
    }

    key(cx, cz) { return cx + "," + cz; }
    blockIndex(x, y, z) { return x + z * CHUNK + y * CHUNK * CHUNK; }

    heightAt(x, z) {
      // optional real-world heightmap mode (tools/build_map.py): both client
      // and server replace the noise with lookups into the same raster
      if (MC.mapData) {
        const m = MC.mapData;
        const mx = x - m.ox, mz = z - m.oz;
        if (mx >= 0 && mx < m.w && mz >= 0 && mz < m.h) return m.data[mz * m.w + mx];
        return 12;   // open sea beyond the mapped area
      }
      const k = x + "," + z;
      let h = this.heights.get(k);
      if (h === undefined) {
        const s = this.seed;
        const continent = N.fbm2(s, x * 0.0015, z * 0.0015, 3);        // oceans vs land masses
        const erosion = N.fbm2(s + 3163, x * 0.004, z * 0.004, 3);     // where mountain ranges rise
        const hills = N.fbm2(s + 7777, x * 0.02, z * 0.02, 4);         // local relief
        let ridge = 1 - Math.abs(N.fbm2(s + 555, x * 0.007, z * 0.007, 4) * 2 - 1);
        ridge = ridge * ridge * ridge;                                  // sharpen into peaks
        let mfac = Math.max(0, Math.min(1, (erosion - 0.42) * 4));      // mountain-range mask
        mfac = mfac * mfac * (3 - 2 * mfac);
        h = 20 + (continent - 0.5) * 70 + hills * 12 + ridge * mfac * 58;
        // cliff walls: a narrow noise band lifts the terrain sharply, carving
        // near-vertical faces and plateaus (waterfall sites, gorges at rivers)
        const cliff = N.fbm2(s + 4099, x * 0.005, z * 0.005, 3);
        let cf = Math.max(0, Math.min(1, (cliff - 0.54) / 0.03));
        cf = cf * cf * (3 - 2 * cf);
        h += cf * (8 + mfac * 10) * Math.max(0, Math.min(1, (h - 25) / 10));
        // river valleys: carve down toward water level where the river noise
        // crosses its midline, cutting canyons through the mountain ranges
        const rv = Math.abs(N.fbm2(s + 9001, x * 0.003, z * 0.003, 2) * 2 - 1);
        if (rv < 0.085) {
          let t = 1 - rv / 0.085;
          t = t * t * (3 - 2 * t);
          const vfloor = WATER_LEVEL - 3;
          if (h > vfloor) h = h - (h - vfloor) * t * 0.9;
        }
        h = Math.max(2, Math.min(HEIGHT - 6, Math.floor(h)));
        this.heights.set(k, h);
      }
      return h;
    }

    // Land-use class at a column (0 when no real-world overlay is loaded).
    // Mirrored in server/terrain.py overlay_at.
    overlayAt(x, z) {
      const m = MC.mapData;
      if (!m || !m.overlay) return 0;
      const mx = x - m.ox, mz = z - m.oz;
      if (mx >= 0 && mx < m.w && mz >= 0 && mz < m.h) return m.overlay[mz * m.w + mx];
      return 0;
    }

    // Cave carving: two stretched 3D noises make winding tunnels where both
    // run near their midline, plus occasional larger chambers. Mirrored
    // bit-exactly in server/terrain.py (mobs walk on cave floors).
    caveAt(x, y, z) {
      const s = this.seed;
      const a = N.fbm3(s + 4451, x * 0.015, y * 0.03, z * 0.015, 2);
      if (Math.abs(a - 0.5) < 0.044) {
        const b = N.fbm3(s + 6373, x * 0.015, y * 0.03, z * 0.015, 2);
        if (Math.abs(b - 0.5) < 0.044) return true;
      }
      return N.fbm3(s + 8093, x * 0.012, y * 0.024, z * 0.012, 2) > 0.76;
    }

    // Biome from temperature + moisture noise. ~285-block wavelength keeps
    // biomes large but neighbours within walking distance. Mirrored
    // bit-exactly in server/terrain.py (biome-dependent mob spawning).
    biomeAt(x, z) {
      const k = x + "," + z;
      let b = this.biomes.get(k);
      if (b === undefined) {
        const t = N.fbm2(this.seed + 1717, x * 0.0035, z * 0.0035, 2);
        const m = N.fbm2(this.seed + 2929, x * 0.0035, z * 0.0035, 2);
        if (t < 0.42) b = "taiga";
        else if (t > 0.56) b = m < 0.43 ? "desert" : (m < 0.58 ? "savanna" : "jungle");
        else b = m < 0.51 ? "meadow" : "forest";
        this.biomes.set(k, b);
      }
      return b;
    }

    // Deterministic tree placement: a tree grows at (x,z) iff its hash is a
    // strict local maximum in a 5x5 neighbourhood (guarantees spacing).
    // Density and trunk height depend on the biome.
    treeAt(x, z) {
      const h = this.heightAt(x, z);
      if (h <= WATER_LEVEL + 1 || h >= HEIGHT - 14) return 0;
      let density = TREE_DENSITY[this.biomeAt(x, z)];
      // real-world overlay: woods follow the actual forest boundaries; roads,
      // water and buildings stay clear. Mirrored in server/terrain.py tree_at.
      if (MC.mapData && MC.mapData.overlay) {
        const ov = this.overlayAt(x, z);
        if (ov === OV_FOREST) density = 0.05;
        else if (ov === OV_GROVE) density = 0.018;
        else if (ov === 0) density = 0.0012;   // open land: rare solitary trees
        else return 0;
      }
      if (!density) return 0;
      const v = N.hash2(this.seed + 999, x, z);
      if (v < 1 - density) return 0;
      for (let dx = -2; dx <= 2; dx++)
        for (let dz = -2; dz <= 2; dz++) {
          if (dx === 0 && dz === 0) continue;
          if (N.hash2(this.seed + 999, x + dx, z + dz) >= v) return 0;
        }
      const r = N.hash2(this.seed + 4242, x, z);
      const biome = this.biomeAt(x, z);
      if (biome === "jungle") return 8 + Math.floor(r * 5);   // 8-12 giants
      if (biome === "taiga") return 6 + Math.floor(r * 4);    // 6-9 spruces
      if (biome === "savanna") return 4 + Math.floor(r * 2);  // 4-5 acacias
      return 5 + Math.floor(r * 4);                           // 5-8 oaks
    }

    // --- flow water -------------------------------------------------------
    // Geometry for the flow sim: terrain heightmap + edits, ignoring trees
    // and other water, so the result is identical on every client.
    flowSolid(x, y, z) {
      if (y < 1) return true;
      if (y >= HEIGHT) return false;
      const e = this.edits.get(x + "," + y + "," + z);
      if (e !== undefined) return e !== AIR && e !== SOURCE;
      return y <= this.heightAt(x, z);
    }

    // Natural spring at (x,z)? Returns the source cell y, or 0.
    springAt(x, z) {
      if (N.hash2(this.seed + 20011, x, z) >= 0.01) return 0;
      const hs = this.heightAt(x, z);
      if (hs < WATER_LEVEL + 14) return 0;
      let drop = 0;   // springs only on steep ground
      for (let dz = -3; dz <= 3; dz++)
        for (let dx = -3; dx <= 3; dx++)
          drop = Math.max(drop, hs - this.heightAt(x + dx, z + dz));
      if (drop < 6) return 0;
      const o = this.edits.get(x + "," + (hs + 1) + "," + z);
      if (o !== undefined && o !== SOURCE) return 0;   // replaced by an edit
      return hs + 1;
    }

    // Steady-state flow emitted by one source. Water carries a strength of
    // 3..1: it falls while the cell below is passable, spreads sideways with
    // strength-1 per tile when grounded, and loses one strength each time it
    // tips over an edge — so it weakens along the way and cascades die out.
    flowFrom(sx, sy, sz) {
      const out = new Map();
      if (this.flowSolid(sx, sy + 1, sz)) return out;  // sealed: a block on top
      const LVL = [0, L1, L2, L3];
      const best = new Map();
      const q = [];
      const push = (x, y, z, lvl, falling) => {
        if (lvl < 1 || y < 1 ||
            Math.abs(x - sx) > FLOW_DRIFT || Math.abs(z - sz) > FLOW_DRIFT) return;
        const k = x + "," + y + "," + z;
        const s = falling ? 10 + lvl : lvl;   // falling dominates spread
        if ((best.get(k) || 0) >= s) return;
        best.set(k, s);
        out.set(k, falling ? FALL : LVL[lvl]);
        q.push([x, y, z, lvl, falling]);
      };
      if (!this.flowSolid(sx, sy - 1, sz)) push(sx, sy - 1, sz, 3, true);
      else for (const [dx, dz] of DIRS)
        if (!this.flowSolid(sx + dx, sy, sz + dz)) push(sx + dx, sy, sz + dz, 3, false);
      let guard = 4000;
      while (q.length && guard-- > 0) {
        const [x, y, z, lvl, falling] = q.shift();
        if (y <= WATER_LEVEL && this.heightAt(x, z) < WATER_LEVEL) continue; // joined the sea
        if (!this.flowSolid(x, y - 1, z)) {
          push(x, y - 1, z, falling ? lvl : lvl - 1, true);
          continue;
        }
        const next = falling ? lvl : lvl - 1;  // a landed fall spreads at its strength
        for (const [dx, dz] of DIRS)
          if (!this.flowSolid(x + dx, y, z + dz)) push(x + dx, y, z + dz, next, false);
      }
      return out;
    }

    // All sources whose water can reach within `pad` of (ex,ez):
    // natural springs (hash) + player-placed source blocks (edits).
    collectSources(ex, ez, pad) {
      const r = pad + FLOW_DRIFT;
      const sources = [];
      for (let z = ez - r; z <= ez + r; z++)
        for (let x = ex - r; x <= ex + r; x++) {
          const sy = this.springAt(x, z);
          if (sy) sources.push([x, sy, z]);
        }
      for (const [k, id] of this.edits) {
        if (id !== SOURCE) continue;
        const [x, y, z] = k.split(",").map(Number);
        if (Math.abs(x - ex) <= r && Math.abs(z - ez) <= r
            && !sources.some(([a, b, c]) => a === x && b === y && c === z))
          sources.push([x, y, z]);
      }
      return sources;
    }

    // Recompute flow water around an edit: clear the box the change can
    // affect, then rewrite every source whose water may cross it. Runs on
    // every client when the (identical) edit arrives -> identical water.
    updateWater(ex, ez, prevId) {
      const sources = this.collectSources(ex, ez, FLOW_DRIFT);
      // fast path: nothing to do — unless the edit just removed the last
      // source, whose orphaned water still needs clearing
      if (!sources.length && prevId !== SOURCE) return;
      const isFlow = (id) => FLOW_RANK[id] !== undefined;
      const changed = new Set();
      const box = 2 * FLOW_DRIFT;
      for (let cx = Math.floor((ex - box) / CHUNK); cx <= Math.floor((ex + box) / CHUNK); cx++)
        for (let cz = Math.floor((ez - box) / CHUNK); cz <= Math.floor((ez + box) / CHUNK); cz++) {
          const c = this.chunks.get(this.key(cx, cz));
          if (!c) continue;
          const lx0 = Math.max(0, ex - box - cx * CHUNK), lx1 = Math.min(CHUNK - 1, ex + box - cx * CHUNK);
          const lz0 = Math.max(0, ez - box - cz * CHUNK), lz1 = Math.min(CHUNK - 1, ez + box - cz * CHUNK);
          if (lx0 > lx1 || lz0 > lz1) continue;
          for (let y = 1; y < HEIGHT; y++)
            for (let lz = lz0; lz <= lz1; lz++)
              for (let lx = lx0; lx <= lx1; lx++) {
                const i = this.blockIndex(lx, y, lz);
                if (isFlow(c[i])) { c[i] = AIR; changed.add(this.key(cx, cz)); }
              }
        }
      for (const [sx, sy, sz] of sources) {
        for (const [k, id] of this.flowFrom(sx, sy, sz)) {
          const [x, y, z] = k.split(",").map(Number);
          const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
          const c = this.chunks.get(this.key(cx, cz));
          if (!c) continue;
          const i = this.blockIndex(x - cx * CHUNK, y, z - cz * CHUNK);
          if (c[i] === AIR) { c[i] = id; changed.add(this.key(cx, cz)); }
        }
      }
      for (const k of changed) this.dirty.add(k);
    }

    genChunk(cx, cz) {
      const data = new Uint8Array(CHUNK * CHUNK * HEIGHT);
      const x0 = cx * CHUNK, z0 = cz * CHUNK;

      for (let lz = 0; lz < CHUNK; lz++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          const wx = x0 + lx, wz = z0 + lz;
          const h = this.heightAt(wx, wz);
          const biome = this.biomeAt(wx, wz);
          const ov = this.overlayAt(wx, wz);
          const beach = h <= WATER_LEVEL + 2;
          // real-world map mode: temperate surfaces everywhere — no desert
          // sand or low snow line (biomes still pick the tree species)
          const real = !!MC.mapData;
          const sandy = beach || (!real && biome === "desert");
          const snowy = real ? h >= 78 : (h >= SNOW_LINE || biome === "taiga");
          const dry = !real && biome === "savanna";
          for (let y = 0; y <= h; y++) {
            let id;
            if (y === 0) id = BEDROCK;
            else if (y < h - 3) id = STONE;
            else if (y < h) id = sandy ? SAND : DIRT;
            // real-world overlay surfaces: roads, paths, rivers, house floors
            else if (ov === OV_ROAD) id = COBBLE;
            else if (ov === OV_PATH) id = DIRT;
            else if (ov === OV_WATER) id = WATER;
            else if (ov === OV_BUILDING) id = COBBLE;
            else if (sandy) id = SAND;
            else if (snowy) id = SNOWGRASS;
            else if (dry) id = DRY_GRASS;
            else id = GRASS;
            // caves hollow out the stone layer (y in [5, h-3) — the dirt cap
            // stays intact; entrances appear where tunnels meet steep slopes)
            if (y >= 5 && id === STONE && this.caveAt(wx, y, wz)) id = AIR;
            data[this.blockIndex(lx, y, lz)] = id;
          }
          for (let y = h + 1; y <= WATER_LEVEL; y++)
            data[this.blockIndex(lx, y, lz)] = WATER;
        }
      }

      // Ore veins: seeded per column, a 4-9 block blob in the ore's depth
      // band. Replaces only stone, so veins show in cave walls. NOTE: the
      // helper hashes use far-apart seeds + twisted coordinates — nearby
      // seeds correlate strongly and skew the distribution.
      for (let sz = z0 - 2; sz < z0 + CHUNK + 2; sz++)
        for (let sx = x0 - 2; sx < x0 + CHUNK + 2; sx++) {
          if (N.hash2(this.seed + 1213, sx, sz) >= 0.025) continue;
          const h = this.heightAt(sx, sz);
          const maxY = Math.min(h - 4, 58);
          if (maxY <= 8) continue;
          // type first (fixed weights), then a depth inside the type's band
          const roll = N.hash2(this.seed + 35317, sx + 131, sz - 257);
          let ore, lo, hi;
          if (roll < 0.07) { ore = DIAMOND_ORE; lo = 5; hi = 13; }
          else if (roll < 0.2) { ore = GOLD_ORE; lo = 6; hi = 20; }
          else if (roll < 0.5) { ore = IRON_ORE; lo = 8; hi = 32; }
          else { ore = COAL_ORE; lo = 16; hi = 58; }
          hi = Math.min(hi, maxY);
          if (hi < lo) continue;
          const vy = lo + Math.floor(N.hash2(this.seed + 70921, sz, sx) * (hi - lo + 1));
          const size = 4 + Math.floor(N.hash2(this.seed + 91193, sz + 53, sx + 89) * 6);
          for (let i = 0; i < size; i++) {
            const o = VEIN_OFFSETS[i];
            const lx = sx + o[0] - x0, lz = sz + o[2] - z0;
            const wy = vy + o[1];
            if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || wy < 1 || wy >= HEIGHT) continue;
            const idx = this.blockIndex(lx, wy, lz);
            if (data[idx] === STONE) data[idx] = ore;
          }
        }

      // Flow water: natural springs + player-placed sources within reach of
      // this chunk; their emitted flow (flowFrom) is written into air cells.
      const writeFlow = (wx, wy, wz, id) => {
        const lx = wx - x0, lz = wz - z0;
        if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || wy < 1 || wy >= HEIGHT) return;
        const i = this.blockIndex(lx, wy, lz);
        if (data[i] === AIR) data[i] = id;
      };
      for (const [sx, sy, sz] of this.collectSources(x0 + CHUNK / 2, z0 + CHUNK / 2, CHUNK)) {
        if (this.springAt(sx, sz) === sy) writeFlow(sx, sy, sz, SOURCE);
        for (const [k, id] of this.flowFrom(sx, sy, sz)) {
          const [wx, wy, wz] = k.split(",").map(Number);
          writeFlow(wx, wy, wz, id);
        }
      }

      // Trees: scan with margin so canopies crossing chunk borders are
      // included. The crown shape depends on the biome.
      for (let tz = z0 - 3; tz < z0 + CHUNK + 3; tz++) {
        for (let tx = x0 - 3; tx < x0 + CHUNK + 3; tx++) {
          const trunk = this.treeAt(tx, tz);
          if (!trunk) continue;
          const biome = this.biomeAt(tx, tz);
          const base = this.heightAt(tx, tz) + 1;
          const top = base + trunk - 1;
          const put = (wx, wy, wz, id, keepExisting) => {
            const lx = wx - x0, lz = wz - z0;
            if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || wy < 0 || wy >= HEIGHT) return;
            const i = this.blockIndex(lx, wy, lz);
            if (keepExisting && data[i] !== AIR) return;
            data[i] = id;
          };
          for (let y = base; y <= top; y++) put(tx, y, tz, LOG);

          if (biome === "taiga") {
            // spruce: stacked cone of needle layers, pointed tip
            const RADII = [0, 1, 1, 2, 2, 3];
            put(tx, top + 2, tz, SPRUCE_LEAVES, true);
            for (let dy = 0; dy < Math.min(RADII.length, trunk - 1); dy++) {
              const r = RADII[dy];
              for (let dx = -r; dx <= r; dx++)
                for (let dz = -r; dz <= r; dz++) {
                  if (dx === 0 && dz === 0 && dy > 0) continue;
                  put(tx + dx, top + 1 - dy, tz + dz, SPRUCE_LEAVES, true);
                }
            }
          } else if (biome === "savanna") {
            // acacia: flat, wide umbrella crown
            for (let dx = -3; dx <= 3; dx++)
              for (let dz = -3; dz <= 3; dz++) {
                if (Math.abs(dx) === 3 && Math.abs(dz) === 3) continue;
                put(tx + dx, top + 1, tz + dz, LEAVES, true);
              }
            for (let dx = -1; dx <= 1; dx++)
              for (let dz = -1; dz <= 1; dz++)
                put(tx + dx, top + 2, tz + dz, LEAVES, true);
          } else {
            // oak / jungle giant: rounded crown (jungle one size bigger)
            const big = biome === "jungle" || trunk >= 7;
            const wide = biome === "jungle" ? 1 : 0;
            for (let dy = (big ? -3 : -2) - wide; dy <= 1; dy++) {
              const r = (dy <= -1 ? (big ? 3 : 2) : (dy === 0 && big ? 2 : 1)) + (dy <= -1 ? wide : 0);
              for (let dx = -r; dx <= r; dx++)
                for (let dz = -r; dz <= r; dz++) {
                  if (dx === 0 && dz === 0 && dy <= 0) continue;
                  if (Math.abs(dx) === r && Math.abs(dz) === r && N.hash2(this.seed, tx + dx * 31, (tz + dz * 17) ^ (top + dy)) < 0.4) continue;
                  put(tx + dx, top + dy + 1, tz + dz, LEAVES, true);
                }
            }
          }
        }
      }

      // cacti: small columns scattered on open desert sand (noise worlds only)
      if (!MC.mapData)
      for (let lz = 0; lz < CHUNK; lz++)
        for (let lx = 0; lx < CHUNK; lx++) {
          const wx = x0 + lx, wz = z0 + lz;
          if (this.biomeAt(wx, wz) !== "desert") continue;
          const h = this.heightAt(wx, wz);
          if (h <= WATER_LEVEL + 2 || h >= SNOW_LINE) continue;
          const r = N.hash2(this.seed + 5151, wx, wz);
          if (r >= 0.005) continue;
          const ch = 2 + ((r * 1000) | 0) % 2;   // 2-3 tall
          for (let y = h + 1; y <= Math.min(h + ch, HEIGHT - 1); y++) {
            const i = this.blockIndex(lx, y, lz);
            if (data[i] === AIR) data[i] = CACTUS;
          }
        }

      // Real-world buildings (overlay class 6): hollow brick shells on a
      // cobble floor — windows and the odd door on outer walls, flat roof.
      // Interiors are cleared so tree canopies can't poke through rooms.
      if (MC.mapData && MC.mapData.overlay) {
        const DOOR = 26, DOOR_TOP = 27;
        for (let lz = 0; lz < CHUNK; lz++)
          for (let lx = 0; lx < CHUNK; lx++) {
            const wx = x0 + lx, wz = z0 + lz;
            if (this.overlayAt(wx, wz) !== OV_BUILDING) continue;
            const h = this.heightAt(wx, wz);
            const top = Math.min(h + 4, HEIGHT - 1);
            const wall = this.overlayAt(wx + 1, wz) !== OV_BUILDING ||
                         this.overlayAt(wx - 1, wz) !== OV_BUILDING ||
                         this.overlayAt(wx, wz + 1) !== OV_BUILDING ||
                         this.overlayAt(wx, wz - 1) !== OV_BUILDING;
            for (let y = h + 1; y < top; y++)
              data[this.blockIndex(lx, y, lz)] = wall ? BRICK : AIR;
            if (wall) {
              const r = N.hash2(this.seed + 6066, wx, wz);
              if (r < 0.1) {
                data[this.blockIndex(lx, h + 1, lz)] = DOOR;
                data[this.blockIndex(lx, h + 2, lz)] = DOOR_TOP;
              } else if (r < 0.45) {
                data[this.blockIndex(lx, h + 2, lz)] = WINDOW;
              }
            }
            data[this.blockIndex(lx, top, lz)] = ROOF;
          }
      }

      // Flowers + decorative grass tufts, both biome-specific.
      const POPPY = 24, DANDELION = 25;
      const GRASS_TUFT = 44, DRY_TUFT = 45, FERN = 46;
      // biome -> [tuft id, chance]
      const TUFTS = { meadow: [GRASS_TUFT, 0.12], forest: [GRASS_TUFT, 0.1],
                      taiga: [GRASS_TUFT, 0.04], jungle: [FERN, 0.25],
                      savanna: [DRY_TUFT, 0.22], desert: [DRY_TUFT, 0.015] };
      for (let lz = 0; lz < CHUNK; lz++)
        for (let lx = 0; lx < CHUNK; lx++) {
          const wx = x0 + lx, wz = z0 + lz;
          const h = this.heightAt(wx, wz);
          if (h <= WATER_LEVEL + 2 || h >= (MC.mapData ? 74 : SNOW_LINE - 4)) continue;
          if (data[this.blockIndex(lx, h + 1, lz)] !== AIR) continue;
          const surface = data[this.blockIndex(lx, h, lz)];
          if (surface !== GRASS && surface !== DRY_GRASS && surface !== SAND && surface !== SNOWGRASS) continue;
          const biome = this.biomeAt(wx, wz);
          // flowers first (grass surfaces only)
          const fchance = biome === "meadow" ? 0.1
                        : (biome === "forest" || biome === "jungle") ? 0.012 : 0;
          if (fchance && surface === GRASS) {
            const r = N.hash2(this.seed + 707, wx, wz);
            if (r < fchance) {
              data[this.blockIndex(lx, h + 1, lz)] = r < fchance * 0.45 ? POPPY : DANDELION;
              continue;
            }
          }
          const tuft = TUFTS[biome];
          if (!tuft) continue;
          if (N.hash2(this.seed + 808, wx, wz) >= tuft[1]) continue;
          data[this.blockIndex(lx, h + 1, lz)] = tuft[0];
        }

      // Apply server-side edits that fall into this chunk.
      for (const [k, id] of this.edits) {
        const [ex, ey, ez] = k.split(",").map(Number);
        if (ex >= x0 && ex < x0 + CHUNK && ez >= z0 && ez < z0 + CHUNK)
          data[this.blockIndex(ex - x0, ey, ez - z0)] = id;
      }
      return data;
    }

    ensureChunk(cx, cz) {
      const k = this.key(cx, cz);
      let c = this.chunks.get(k);
      if (!c) {
        c = this.genChunk(cx, cz);
        this.chunks.set(k, c);
      }
      return c;
    }

    getBlock(x, y, z) {
      if (y < 0) return BEDROCK;
      if (y >= HEIGHT) return AIR;
      const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
      const c = this.chunks.get(this.key(cx, cz));
      if (!c) {
        // Chunk not generated: cheap answer from the heightmap (good enough
        // for meshing edges and physics far from loaded terrain).
        const h = this.heightAt(x, z);
        if (y <= h) return STONE;
        return y <= WATER_LEVEL ? WATER : AIR;
      }
      return c[this.blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)];
    }

    // Set a block and mark affected chunks for remeshing.
    setBlock(x, y, z, id, fromServer) {
      if (y < 1 || y >= HEIGHT) return;
      const prev = this.getBlock(x, y, z);
      this.edits.set(x + "," + y + "," + z, id);
      // torch/fire light is baked into vertex colors with ~9 block reach:
      // remesh the full neighbourhood when a light source appears/disappears
      if (id === 39 || id === 19 || prev === 39 || prev === 19) {
        const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++)
            if (this.chunks.has(this.key(cx + dx, cz + dz)))
              this.dirty.add(this.key(cx + dx, cz + dz));
      }
      const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
      const c = this.chunks.get(this.key(cx, cz));
      if (c) c[this.blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)] = id;
      this.dirty.add(this.key(cx, cz));
      const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
      if (lx === 0) this.dirty.add(this.key(cx - 1, cz));
      if (lx === CHUNK - 1) this.dirty.add(this.key(cx + 1, cz));
      if (lz === 0) this.dirty.add(this.key(cx, cz - 1));
      if (lz === CHUNK - 1) this.dirty.add(this.key(cx, cz + 1));
      // every edit may seal/unseal/divert water (runs identically on all clients)
      this.updateWater(x, z, prev);
    }

    isSolidAt(x, y, z) {
      return MC.blocks.isSolid(this.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
    }

    isWaterAt(x, y, z) {
      const id = this.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
      // L1 is a shallow trickle — walk through it without swimming
      return id === WATER || id === FALL || id === SOURCE || id === L2 || id === L3;
    }

    // Reset to pure generated terrain: drop all edits, regenerate loaded chunks.
    wipeEdits() {
      this.edits.clear();
      for (const k of this.chunks.keys()) {
        const [cx, cz] = k.split(",").map(Number);
        this.chunks.set(k, this.genChunk(cx, cz));
        this.dirty.add(k);
      }
    }

    spawnPoint() {
      // Walk outward from origin in expanding rings until we find dry land.
      for (let r = 0; r < 256; r += 2) {
        for (let i = -r; i <= r; i += 2) {
          for (const [x, z] of [[i, -r], [i, r], [-r, i], [r, i]]) {
            const h = this.heightAt(x, z);
            if (h > WATER_LEVEL + 1) return { x: x + 0.5, y: h + 2.5, z: z + 0.5 };
          }
        }
      }
      return { x: 0.5, y: HEIGHT - 4, z: 0.5 };
    }
  }

  MC.World = World;
})();
