// Fire simulation. The igniting client "owns" a fire and drives its spread
// and burnout by sending ordinary block edits, so every player sees the same
// burning tree without a dedicated protocol. The server additionally ages
// fire edits out (~12 s) so fires whose owner disconnected always die.
(function () {
  const FIRE = 19, AIR = 0;
  // flammable block id -> ignite chance per tick (leaves catch fastest)
  const FLAMMABLE = { 5: 0.4, 6: 0.3, 7: 0.75, 12: 0.4, 41: 0.75,
                      44: 0.5, 45: 0.9, 46: 0.5 };   // tufts burn, dry grass fastest
  const MAX_FIRES = 300;   // owned fires, hard cap
  const MAX_DIST = 24;     // max spread distance from the ignition point
  const TICK_MS = 400;

  // fire climbs: 6 neighbours + the four upper diagonals
  const NEIGH = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
                 [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]];

  const fires = new Map();  // "x,y,z" -> {x,y,z, born, life, ox,oz}

  function set(x, y, z, id) {
    MC.world.setBlock(x, y, z, id);
    MC.net.sendBlock(x, y, z, id);
  }

  function track(x, y, z, ox, oz, burntId) {
    const life = burntId === 7 ? 1800 + Math.random() * 1200   // leaves flare up
                               : 3200 + Math.random() * 1800;
    fires.set(x + "," + y + "," + z, { x, y, z, born: performance.now(), life, ox, oz });
  }

  // Turn an air cell into fire (lighter use). Returns success.
  function ignite(x, y, z) {
    if (!MC.world || MC.world.getBlock(x, y, z) !== AIR) return false;
    if (fires.size >= MAX_FIRES) return false;
    set(x, y, z, FIRE);
    track(x, y, z, x, z, 0);
    MC.sfx && MC.sfx.place();
    return true;
  }

  let lastTick = 0;

  function update(now) {
    if (!fires.size || now - lastTick < TICK_MS) return;
    lastTick = now;
    let spreads = 0;
    for (const [k, f] of fires) {
      // someone replaced/extinguished it (or the server aged it out)
      if (MC.world.getBlock(f.x, f.y, f.z) !== FIRE) { fires.delete(k); continue; }

      // spread: flammable neighbours start burning (become fire themselves)
      for (const [dx, dy, dz] of NEIGH) {
        if (spreads >= 6 || fires.size >= MAX_FIRES) break;
        const nx = f.x + dx, ny = f.y + dy, nz = f.z + dz;
        if (Math.abs(nx - f.ox) > MAX_DIST || Math.abs(nz - f.oz) > MAX_DIST) continue;
        const chance = FLAMMABLE[MC.world.getBlock(nx, ny, nz)];
        if (!chance || Math.random() >= chance * 0.5) continue;
        const burntId = MC.world.getBlock(nx, ny, nz);
        set(nx, ny, nz, FIRE);
        track(nx, ny, nz, f.ox, f.oz, burntId);
        spreads++;
      }

      // burn out: the burning block is gone for good
      if (now - f.born > f.life) {
        set(f.x, f.y, f.z, AIR);
        fires.delete(k);
      }
    }
  }

  MC.fire = { ignite, update, fires, FLAMMABLE };
})();
