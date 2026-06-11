// Samples heightAt + biomeAt over a grid; tests/parity.sh diffs this against
// the Python port. Run from the repo root.
const fs = require("fs");
global.window = global;
for (const f of ["config.js", "noise.js", "world.js"])
  eval(fs.readFileSync("client/js/" + f, "utf8"));
for (const seed of [1, 12345, 987654321, 2147483647]) {
  const w = new MC.World(seed);
  for (let x = -300; x <= 300; x += 7)
    for (let z = -300; z <= 300; z += 7) {
      const cave = w.caveAt(x, 8 + ((x + z) & 31), z) ? 1 : 0;
      console.log(`${seed},${x},${z},${w.heightAt(x, z)},${w.biomeAt(x, z)},${w.treeAt(x, z)},${cave}`);
    }
}
