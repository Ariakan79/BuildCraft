// Ambient birds: a handful of small client-local critters circling above the
// terrain near the player. Purely cosmetic — no server simulation, no
// interaction — so every player sees their own birds.
(function () {
  const COUNT = 7;
  const birds = [];
  let scene = null;

  function makeBird() {
    const g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: 0x3a3a44 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.22), mat);
    body.castShadow = true;
    g.add(body);
    const wingGeo = new THREE.BoxGeometry(0.3, 0.04, 0.55);
    const left = new THREE.Mesh(wingGeo, mat);
    const right = new THREE.Mesh(wingGeo, mat);
    left.castShadow = right.castShadow = true;
    left.position.set(0, 0.05, 0.3);
    right.position.set(0, 0.05, -0.3);
    g.add(left, right);
    return { g, left, right };
  }

  function spawn(nearX, nearZ) {
    const { g, left, right } = makeBird();
    const a = Math.random() * Math.PI * 2;
    const bird = {
      g, left, right,
      x: nearX + Math.cos(a) * (30 + Math.random() * 40),
      z: nearZ + Math.sin(a) * (30 + Math.random() * 40),
      y: 0,
      dir: Math.random() * Math.PI * 2,
      speed: 3.5 + Math.random() * 2.5,
      turn: 0,
      flapPhase: Math.random() * 10,
      glide: 0,
    };
    bird.y = MC.world.heightAt(Math.floor(bird.x), Math.floor(bird.z)) + 16 + Math.random() * 8;
    scene.add(g);
    birds.push(bird);
  }

  function init(s) {
    scene = s;
    const p = MC.player.pos;
    for (let i = 0; i < COUNT; i++) spawn(p.x, p.z);
  }

  function update(dt, now) {
    if (!scene || !MC.player) return;
    const p = MC.player.pos;
    for (const b of birds) {
      // gentle wandering: ease toward a slowly changing heading
      b.turn += (Math.random() - 0.5) * 0.8 * dt;
      b.turn = Math.max(-0.6, Math.min(0.6, b.turn));
      // steer back toward the player when too far away
      const dx = p.x - b.x, dz = p.z - b.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 90) {
        const home = Math.atan2(dz, dx);
        let diff = home - b.dir;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        b.turn += diff * 0.5 * dt;
      }
      b.dir += b.turn * dt * 2;
      b.x += Math.cos(b.dir) * b.speed * dt;
      b.z += Math.sin(b.dir) * b.speed * dt;
      // float well above the terrain, easing over hills
      const ty = MC.world.heightAt(Math.floor(b.x), Math.floor(b.z)) + 16;
      b.y += (ty - b.y) * Math.min(1, dt * 0.8);

      // alternate flapping and gliding
      b.glide -= dt;
      if (b.glide < -2 - Math.random() * 3) b.glide = 1.5 + Math.random() * 2;
      const flapping = b.glide < 0;
      if (flapping) b.flapPhase += dt * 14;
      const wing = flapping ? Math.sin(b.flapPhase) * 0.9 : 0.15;
      b.left.rotation.x = wing;
      b.right.rotation.x = -wing;

      b.g.position.set(b.x, b.y + Math.sin(now / 900 + b.flapPhase) * 0.4, b.z);
      b.g.rotation.y = -b.dir;
    }
  }

  MC.birds = { init, update };
})();
