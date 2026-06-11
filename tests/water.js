// Flow-water logic regression: source spreading, sealing, removal, falls.
// Run from the repo root: node tests/water.js
const fs = require("fs");
global.window = global;
for (const f of ["config.js", "noise.js", "world.js"])
  eval(fs.readFileSync("client/js/" + f, "utf8"));
const FALL = 18, SRC = 20, L1 = 21, L2 = 22, L3 = 23;
const w = new MC.World(42);

// find a flat 5x5 area above water level with no natural springs nearby
let flat = null;
outer:
for (let x = -500; x < 500 && !flat; x += 3)
  for (let z = -500; z < 500; z += 3) {
    const h = w.heightAt(x, z);
    if (h < 30 || h > 55) continue;
    let ok = true;
    for (let dx = -3; dx <= 3 && ok; dx++)
      for (let dz = -3; dz <= 3; dz++)
        if (w.heightAt(x + dx, z + dz) !== h) { ok = false; break; }
    if (ok && w.collectSources(x, z, 14).length === 0) { flat = { x, z, h }; break outer; }
  }
if (!flat) { console.error("no flat test area found"); process.exit(1); }
const { x, z, h } = flat;
for (let cx = Math.floor((x - 40) / 16); cx <= Math.floor((x + 40) / 16); cx++)
  for (let cz = Math.floor((z - 40) / 16); cz <= Math.floor((z + 40) / 16); cz++)
    w.ensureChunk(cx, cz);

const g = (dx, dy, dz) => w.getBlock(x + dx, h + 1 + dy, z + dz);
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };

// 1. source on flat ground: levels 3/2/1 sideways, nothing at distance 4
w.setBlock(x, h + 1, z, SRC);
assert(g(1, 0, 0) === L3 && g(2, 0, 0) === L2 && g(3, 0, 0) === L1 && g(4, 0, 0) === 0, "3-tile weakening");
// 2. seal with a block on top -> dries up; unseal -> returns
w.setBlock(x, h + 2, z, 3);
assert(g(1, 0, 0) === 0 && g(3, 0, 0) === 0, "sealed source emits nothing");
w.setBlock(x, h + 2, z, 0);
assert(g(1, 0, 0) === L3 && g(3, 0, 0) === L1, "unsealing restores flow");
// 3. removing the source clears the water
w.setBlock(x, h + 1, z, 0);
assert(g(0, 0, 0) === 0 && g(1, 0, 0) === 0, "removing source clears water");
// 4. water falls into a dug pit
w.setBlock(x + 1, h, z, 0);
w.setBlock(x + 1, h - 1, z, 0);
w.setBlock(x, h + 1, z, SRC);
assert(w.getBlock(x + 1, h, z) === FALL || w.getBlock(x + 1, h, z) === L3, "water enters pit");
assert(w.getBlock(x + 1, h - 1, z) === FALL, "falls to pit floor");
console.log("WATER OK");
