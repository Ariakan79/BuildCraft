// Ambient sea life: small fish schooling under the ocean surface and a few
// dolphins that occasionally leap out of the water. Purely cosmetic and
// client-local (like the birds) — no server simulation, no interaction.
(function () {
  const WATER = MC.CFG.WATER_LEVEL;
  const FISH_N = 14, DOLPHIN_N = 3;
  let scene = null;
  const fishes = [], dolphins = [];

  function deepWaterAt(x, z, minDepth) {
    return MC.world.heightAt(Math.floor(x), Math.floor(z)) < WATER - minDepth;
  }

  // pick a deep-water spot within ring [r0, r1] of (px, pz); null if none
  function findWater(px, pz, r0, r1, minDepth) {
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = r0 + Math.random() * (r1 - r0);
      const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d;
      if (deepWaterAt(x, z, minDepth)) return { x, z };
    }
    return null;
  }

  function fishMesh() {
    const g = new THREE.Group();
    const hue = 0.05 + Math.random() * 0.55;
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL(hue, 0.55, 0.55) });
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.3), mat));
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.12), mat);
    tail.position.set(0, 0, 0.2);
    g.add(tail);
    g.userData.tail = tail;
    return g;
  }

  function dolphinMesh() {
    const g = new THREE.Group();
    const skin = new THREE.MeshLambertMaterial({ color: 0x7d8fa3 });
    const belly = new THREE.MeshLambertMaterial({ color: 0xc8d2dc });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 1.3), skin);
    g.add(body);
    const under = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 1.0), belly);
    under.position.y = -0.18;
    g.add(under);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.35), skin);
    snout.position.set(0, -0.04, -0.78);
    g.add(snout);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.3, 0.25), skin);
    fin.position.set(0, 0.32, 0.05);
    fin.rotation.x = -0.35;
    g.add(fin);
    const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.07, 0.34), skin);
    fluke.position.set(0, 0.04, 0.8);
    g.add(fluke);
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return g;
  }

  function placeFish(f, px, pz) {
    // close ring: underwater fog is short, fish must swim near the player
    const spot = findWater(px, pz, 4, 22, 3);
    if (!spot) { f.g.visible = false; return; }
    const floor = MC.world.heightAt(Math.floor(spot.x), Math.floor(spot.z));
    f.x = spot.x; f.z = spot.z;
    f.depth = 1.5 + Math.random() * 3;   // preferred height above the sea floor
    f.y = Math.min(WATER - 1, floor + f.depth);
    f.dir = Math.random() * Math.PI * 2;
    f.speed = 0.8 + Math.random() * 0.9;
    f.g.visible = true;
  }

  function placeDolphin(d, px, pz) {
    const spot = findWater(px, pz, 10, 45, 5);
    if (!spot) { d.g.visible = false; return; }
    d.x = spot.x; d.z = spot.z;
    d.y = WATER - 1.2;
    d.vy = 0;
    d.jumping = false;
    d.jumpTimer = 4 + Math.random() * 10;
    d.dir = Math.random() * Math.PI * 2;
    d.g.visible = true;
  }

  function init(s) {
    scene = s;
    const p = MC.player.pos;
    for (let i = 0; i < FISH_N; i++) {
      const f = { g: fishMesh(), phase: Math.random() * 7, turn: 0 };
      scene.add(f.g);
      placeFish(f, p.x, p.z);
      fishes.push(f);
    }
    for (let i = 0; i < DOLPHIN_N; i++) {
      const d = { g: dolphinMesh() };
      scene.add(d.g);
      placeDolphin(d, p.x, p.z);
      dolphins.push(d);
    }
  }

  function update(dt, now) {
    if (!scene || !MC.player || !MC.world) return;
    const p = MC.player.pos;

    for (const f of fishes) {
      if (!f.g.visible || Math.hypot(p.x - f.x, p.z - f.z) > 90) { placeFish(f, p.x, p.z); continue; }
      f.turn += (Math.random() - 0.5) * 1.2 * dt;
      f.turn = Math.max(-0.8, Math.min(0.8, f.turn));
      f.dir += f.turn * dt * 3;
      const nx = f.x + Math.cos(f.dir) * f.speed * dt;
      const nz = f.z + Math.sin(f.dir) * f.speed * dt;
      if (deepWaterAt(nx, nz, 2)) { f.x = nx; f.z = nz; }
      else f.dir += Math.PI * (0.5 + Math.random() * 0.5);   // turn back into deep water
      const floor = MC.world.heightAt(Math.floor(f.x), Math.floor(f.z));
      f.phase += dt * 6;
      const ty = Math.min(WATER - 1, floor + f.depth) + Math.sin(f.phase * 0.3) * 0.4;
      f.y += (ty - f.y) * Math.min(1, dt);
      f.g.position.set(f.x, f.y, f.z);
      f.g.rotation.y = -f.dir - Math.PI / 2;   // nose (-z) points along the heading
      f.g.userData.tail.rotation.y = Math.sin(f.phase) * 0.6;
    }

    for (const d of dolphins) {
      if (!d.g.visible || Math.hypot(p.x - d.x, p.z - d.z) > 110) { placeDolphin(d, p.x, p.z); continue; }
      const speed = d.jumping ? 5.5 : 3.2;
      d.dir += (Math.random() - 0.5) * 0.5 * dt;
      const nx = d.x + Math.cos(d.dir) * speed * dt;
      const nz = d.z + Math.sin(d.dir) * speed * dt;
      if (deepWaterAt(nx, nz, 4)) { d.x = nx; d.z = nz; }
      else d.dir += Math.PI * 0.6;

      if (d.jumping) {
        d.y += d.vy * dt;
        d.vy -= 13 * dt;
        if (d.y <= WATER - 1.2 && d.vy < 0) {   // splashdown
          d.jumping = false;
          d.y = WATER - 1.2;
          d.jumpTimer = 6 + Math.random() * 10;
        }
      } else {
        d.y = WATER - 1.2 + Math.sin(now * 0.0015 + d.dir) * 0.25;
        d.jumpTimer -= dt;
        if (d.jumpTimer <= 0) { d.jumping = true; d.vy = 8.5; }   // clears the surface by ~1.5
      }
      d.g.position.set(d.x, d.y, d.z);
      d.g.rotation.y = -d.dir - Math.PI / 2;   // snout (-z) points along the heading
      // pitch follows the arc when leaping
      d.g.rotation.x = d.jumping ? Math.max(-1.1, Math.min(1.1, -Math.atan2(d.vy, speed))) : 0;
    }
  }

  MC.fish = { init, update, fishes, dolphins };
})();
