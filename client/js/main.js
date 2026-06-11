// Boot + game loop: scene, lighting, day/night, chunk streaming, render.
(function () {
  const C = MC.CFG;
  const canvas = document.getElementById("game");
  MC.canvas = canvas;

  // Robust pointer lock: Chrome rejects requests for ~1.3s after an
  // Esc-exit, so retry a few times instead of silently failing.
  MC.lockPointer = () => {
    if (document.pointerLockElement === canvas) return;
    const attempt = (left) => {
      let p;
      try { p = canvas.requestPointerLock(); } catch { p = null; }
      if (p && p.catch) {
        p.catch(() => {
          if (left > 0 && document.pointerLockElement !== canvas)
            setTimeout(() => attempt(left - 1), 350);
        });
      }
    };
    attempt(5);
  };

  document.getElementById("paused").addEventListener("click", () => MC.lockPointer());

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1500);

  const ambient = new THREE.AmbientLight(0xffffff, 0.55);
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(60, 120, 40);
  // sun shadows: an ortho box that follows the player; normalBias avoids
  // acne on the large flat voxel faces
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const SHADOW_R = 80;
  sun.shadow.camera.left = -SHADOW_R;
  sun.shadow.camera.right = SHADOW_R;
  sun.shadow.camera.top = SHADOW_R;
  sun.shadow.camera.bottom = -SHADOW_R;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 500;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.6;
  scene.add(ambient, sun, sun.target);

  // fire & torch light: a pool of flickering point lights assigned to the
  // nearest burning blocks / placed torches (both are block edits, so every
  // player sees the same lights). distance=10 with quadratic decay gives a
  // bright core of ~5 blocks that falls off smoothly after.
  const fireLights = Array.from({ length: 10 }, () => {
    const l = new THREE.PointLight(0xff8c3a, 0, 10, 2);
    scene.add(l);
    return l;
  });
  // a torch held in the hand glows exactly like a placed one
  const handLight = new THREE.PointLight(0xffb060, 0, 10, 2);
  scene.add(handLight);
  let fireLightT = 0;
  function updateFireLights(now) {
    if (now - fireLightT < 180 || !MC.world) return;
    fireLightT = now;
    const p = MC.player.pos;
    const held = MC.player.heldStack && MC.player.heldStack();
    if (held && held.id === 39) {
      handLight.position.set(p.x, p.y + 1.4, p.z);
      handLight.intensity = 1.6 + Math.random() * 0.45;
    } else {
      handLight.intensity = 0;
    }
    const cells = [];
    for (const [k, id] of MC.world.edits) {
      if (id !== 19 && id !== 39) continue;
      const [x, y, z] = k.split(",").map(Number);
      const d = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d < 50 * 50) cells.push([d, x, y, z, id]);
    }
    cells.sort((a, b) => a[0] - b[0]);
    // fire crackle follows the nearest burning block / torch (held torch too)
    const nearestD = cells.length ? Math.sqrt(cells[0][0]) : Infinity;
    const handTorch = held && held.id === 39 ? 0.3 : 0;
    MC.sfx.setFireAmbient(Math.max(handTorch,
      Math.max(0, Math.min(1, 1 - nearestD / 14))));
    for (let i = 0; i < fireLights.length; i++) {
      const l = fireLights[i];
      if (i < cells.length) {
        const fire = cells[i][4] === 19;
        l.position.set(cells[i][1] + 0.5, cells[i][2] + 0.6, cells[i][3] + 0.5);
        l.color.setHex(fire ? 0xff8c3a : 0xffb060);
        l.intensity = fire ? 2.2 + Math.random() * 1.3     // wild fire flicker
                           : 1.6 + Math.random() * 0.45;   // gentle torch flicker
      } else {
        l.intensity = 0;
      }
    }
  }

  const FOG_NEAR = C.RENDER_DIST * C.CHUNK * 0.45;
  const FOG_FAR = (C.RENDER_DIST - 0.4) * C.CHUNK;
  scene.fog = new THREE.Fog(0x87ceeb, FOG_NEAR, FOG_FAR);

  // --- clouds ----------------------------------------------------------------
  // A few thin layers high above the world, each drifting with its own slow,
  // random wind. Planes follow the player; the texture offset compensates so
  // the clouds stay world-anchored. Sparse coverage keeps the sky calm.
  function cloudTexture(seed, threshold) {
    const size = 256, P = 24;      // P-periodic lattice so the texture tiles
    const cv = document.createElement("canvas");
    cv.width = cv.height = size;
    const ctx2 = cv.getContext("2d");
    const img = ctx2.createImageData(size, size);
    const lat = (ix, iy) => MC.noise.hash2(seed, ((ix % P) + P) % P, ((iy % P) + P) % P);
    const pnoise = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        // large calm banks: one coarse octave plus a hint of detail
        const n = pnoise(x / size * P, y / size * P) * 0.8
                + pnoise(x / size * P * 2, y / size * P * 2) * 0.2;
        const i = (y * size + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        const t = Math.max(0, Math.min(1, (n - threshold) / 0.06)); // soft edge
        img.data[i + 3] = (t * 180) | 0;
      }
    ctx2.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.repeat.set(4, 4);
    return tex;
  }
  const cloudLayers = [];
  for (const d of [
    { y: 180, tile: 1024, thr: 0.58, opacity: 0.55, seed: 0x9e3779 },
    { y: 220, tile: 1536, thr: 0.62, opacity: 0.4,  seed: 0x517cc1 },
    { y: 260, tile: 2048, thr: 0.66, opacity: 0.3,  seed: 0x85ebca },
  ]) {
    const mat = new THREE.MeshBasicMaterial({
      map: cloudTexture(d.seed, d.thr), transparent: true, opacity: d.opacity,
      depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.tile * 4, d.tile * 4), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = d.y;
    scene.add(mesh);
    const a = Math.random() * Math.PI * 2;        // each layer gets its own wind
    const speed = 0.5 + Math.random() * 0.9;      // slow drift, blocks/second
    cloudLayers.push({ mesh, mat, tile: d.tile,
                       wind: [Math.cos(a) * speed, Math.sin(a) * speed], ox: 0, oz: 0 });
  }

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // --- chunk streaming -------------------------------------------------------
  const meshes = new Map();   // "cx,cz" -> THREE.Group
  let meshQueue = [];         // chunk keys waiting for a mesh build

  function rebuildQueue() {
    const p = MC.player.pos;
    const pcx = Math.floor(p.x / C.CHUNK), pcz = Math.floor(p.z / C.CHUNK);
    const want = [];
    for (let dz = -C.RENDER_DIST; dz <= C.RENDER_DIST; dz++)
      for (let dx = -C.RENDER_DIST; dx <= C.RENDER_DIST; dx++) {
        const k = (pcx + dx) + "," + (pcz + dz);
        if (!meshes.has(k)) want.push({ k, d: dx * dx + dz * dz });
      }
    want.sort((a, b) => a.d - b.d);
    meshQueue = want.map((w) => w.k);

    // unload far meshes
    for (const [k, group] of meshes) {
      const [cx, cz] = k.split(",").map(Number);
      if (Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) > C.RENDER_DIST + 1) {
        scene.remove(group);
        MC.mesher.disposeChunkMesh(group);
        meshes.delete(k);
      }
    }
  }

  function buildChunk(k) {
    const [cx, cz] = k.split(",").map(Number);
    // make sure neighbour data exists so border faces & AO are correct
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        MC.world.ensureChunk(cx + dx, cz + dz);
    const old = meshes.get(k);
    if (old) {
      scene.remove(old);
      MC.mesher.disposeChunkMesh(old);
    }
    const group = MC.mesher.buildChunkMesh(MC.world, cx, cz);
    meshes.set(k, group);
    scene.add(group);
  }

  function chunkTick() {
    // dirty chunks (block edits) take priority and rebuild instantly
    if (MC.world.dirty.size) {
      for (const k of MC.world.dirty) if (meshes.has(k)) buildChunk(k);
      MC.world.dirty.clear();
    }
    let budget = C.MESH_BUILDS_PER_FRAME;
    while (budget-- > 0 && meshQueue.length) buildChunk(meshQueue.shift());
  }

  // --- first-person arm + held item ----------------------------------------
  // a small arm tucked into the lower right corner; it punches into view on
  // mining/attacking/placing, and shows the held block or tool in the hand
  const arm = (() => {
    const g = new THREE.Group();
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.24),
      new THREE.MeshLambertMaterial({ color: 0x3f7e46 }));
    sleeve.position.z = -0.04;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.2),
      new THREE.MeshLambertMaterial({ color: 0xd8a987 }));
    hand.position.z = -0.24;
    g.add(sleeve, hand);
    g.visible = false;
    return g;
  })();
  camera.add(arm);
  scene.add(camera);

  const heldGroup = new THREE.Group();
  heldGroup.position.set(0, 0.04, -0.38);
  arm.add(heldGroup);
  let heldShown = 0;
  const heldTexCache = new Map();

  function buildHeldMesh(id) {
    if (MC.items.isBlock(id)) {
      // miniature cube with the block's real atlas tiles
      const def = MC.blocks.get(id);
      const g = new THREE.BoxGeometry(0.2, 0.2, 0.2);
      const uv = g.attributes.uv;
      for (let f = 0; f < 6; f++) {   // box face order matches tex[] order
        const r = MC.blocks.tileUV(def.tex[f]);
        const co = [[r.u0, r.v1], [r.u1, r.v1], [r.u0, r.v0], [r.u1, r.v0]];
        for (let i = 0; i < 4; i++) uv.setXY(f * 4 + i, co[i][0], co[i][1]);
      }
      const m = new THREE.Mesh(g,
        new THREE.MeshLambertMaterial({ map: MC.blocks.texture, alphaTest: 0.4 }));
      m.rotation.y = Math.PI / 5;
      return m;
    }
    // tools & materials: flat pixel-art sprite, slightly angled
    let tex = heldTexCache.get(id);
    if (!tex) {
      tex = new THREE.CanvasTexture(MC.items.icon(id));
      tex.magFilter = tex.minFilter = THREE.NearestFilter;
      heldTexCache.set(id, tex);
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3),
      new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide }));
    m.rotation.set(-0.15, -0.55, 0.4);
    return m;
  }

  let armSwing = -1;   // seconds into the current swing, -1 = idle
  MC.swingArm = () => { armSwing = 0; };
  function updateArm(dt, now) {
    arm.visible = !!(MC.player && MC.player.enabled && MC.player.locked);
    if (!arm.visible) return;
    // mirror the held hotbar item
    const held = MC.player.heldStack && MC.player.heldStack();
    const hid = held ? held.id : 0;
    if (hid !== heldShown) {
      heldShown = hid;
      while (heldGroup.children.length) {
        const c = heldGroup.children.pop();
        heldGroup.remove(c);
        c.geometry.dispose();
        c.material.dispose();   // textures stay cached
      }
      if (hid) heldGroup.add(buildHeldMesh(hid));
    }
    let punch = 0;
    if (armSwing >= 0) {
      armSwing += dt;
      const t = armSwing / 0.22;
      if (t >= 1) armSwing = -1;
      else punch = Math.sin(t * Math.PI);
    }
    const bob = Math.sin(now * 0.006) * 0.006;   // gentle idle sway
    arm.position.set(0.42 - punch * 0.14, -0.36 + bob + punch * 0.08, -0.46 - punch * 0.2);
    arm.rotation.set(-0.3 - punch * 0.85, 0.14, 0);
  }

  // --- thrown-item effect ----------------------------------------------------
  // a small banana-colored cube arcs from the thrower to the player
  const throwFxs = [];
  MC.throwFx = (p) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18),
      new THREE.MeshLambertMaterial({ color: 0xf2d23c }));
    m.position.set(p[0], p[1], p[2]);
    scene.add(m);
    throwFxs.push({ m, from: [...p], t: 0 });
  };
  function updateThrowFx(dt) {
    for (let i = throwFxs.length - 1; i >= 0; i--) {
      const fx = throwFxs[i];
      fx.t += dt / 0.7;
      if (fx.t >= 1 || !MC.player) {
        scene.remove(fx.m);
        fx.m.geometry.dispose();
        fx.m.material.dispose();
        throwFxs.splice(i, 1);
        continue;
      }
      const p = MC.player.pos;
      const tx = p.x, ty = p.y + 1.2, tz = p.z;
      const t = fx.t;
      fx.m.position.set(
        fx.from[0] + (tx - fx.from[0]) * t,
        fx.from[1] + (ty - fx.from[1]) * t + Math.sin(t * Math.PI) * 2.2,  // arc
        fx.from[2] + (tz - fx.from[2]) * t,
      );
      fx.m.rotation.x += dt * 9;
      fx.m.rotation.z += dt * 7;
    }
  }

  // --- celestial bodies --------------------------------------------------
  function disk(r, color, opacity) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, fog: false, depthWrite: false }));
    m.renderOrder = -10;
    return m;
  }
  const sunDisk = disk(30, 0xffdd55, 1);
  const sunGlow = disk(52, 0xffcc44, 0.22);
  const moonDisk = (() => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const c2 = cv.getContext("2d");
    c2.fillStyle = "#e8e8da";
    c2.beginPath(); c2.arc(32, 32, 30, 0, 7); c2.fill();
    c2.fillStyle = "#c6c6b8";
    for (const [x, y, r] of [[20, 18, 5], [40, 30, 7], [26, 42, 4], [45, 14, 3], [14, 33, 3]]) {
      c2.beginPath(); c2.arc(x, y, r, 0, 7); c2.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(34, 34),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false }));
    m.renderOrder = -10;
    return m;
  })();
  const stars = (() => {
    const n = 700, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // uniform directions on the sphere
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(a) * r * 900;
      pos[i * 3 + 1] = u * 900;
      pos[i * 3 + 2] = Math.sin(a) * r * 900;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.6, sizeAttenuation: false,
      transparent: true, opacity: 0, fog: false, depthWrite: false,
    });
    const pts = new THREE.Points(g, m);
    pts.renderOrder = -11;
    return pts;
  })();
  scene.add(sunDisk, sunGlow, moonDisk, stars);

  // --- day / night -----------------------------------------------------------
  let worldTime = C.DAY_LENGTH * 0.3;
  MC.setTime = (tod) => { worldTime = C.DAY_LENGTH * tod; }; // debug helper
  MC.setWorldTime = (seconds) => { worldTime = seconds; };   // server /time sync
  MC.timeOfDay = () => (worldTime % C.DAY_LENGTH) / C.DAY_LENGTH;
  const skyDay = new THREE.Color(0x87ceeb);
  const skyNight = new THREE.Color(0x0a0e1f);
  const skyDawn = new THREE.Color(0xe8956b);
  const skyColor = new THREE.Color();
  const waterFog = new THREE.Color(0x10325e);
  const sunNoon = new THREE.Color(0xfff3e2);
  const sunWarm = new THREE.Color(0xffa95c);
  const moonLight = new THREE.Color(0x9db4e0);
  const skyDusk = new THREE.Color(0x6a4a8c);   // violet band before night
  const sunColor = new THREE.Color();

  function updateSky(dt) {
    worldTime += dt;
    const tod = (worldTime % C.DAY_LENGTH) / C.DAY_LENGTH;       // 0 = dawn
    const angle = tod * Math.PI * 2;
    const elevation = Math.sin(angle);                            // 1 noon, -1 midnight

    const daylight = THREE.MathUtils.clamp(elevation * 2.2 + 0.25, 0, 1);
    skyColor.copy(skyNight).lerp(skyDay, daylight);
    // sunrise/sunset: orange around the horizon, running into violet just
    // before night takes over
    const dawnFactor = Math.max(0, 1 - Math.abs(elevation) * 4) * (daylight > 0.05 ? 1 : 0);
    skyColor.lerp(skyDawn, dawnFactor * 0.55);
    const duskFactor = Math.max(0, 1 - Math.abs(elevation + 0.1) * 7);
    skyColor.lerp(skyDusk, duskFactor * 0.5);

    const p = MC.player ? MC.player.pos : { x: 0, y: 48, z: 0 };
    const sx = Math.cos(angle), sy = Math.sin(angle);

    // visible sun & moon disks + stars, anchored around the player
    sunDisk.position.set(p.x + sx * 700, p.y + sy * 700, p.z);
    sunGlow.position.set(p.x + sx * 690, p.y + sy * 690, p.z);
    moonDisk.position.set(p.x - sx * 700, p.y - sy * 700, p.z);
    sunDisk.lookAt(camera.position);
    sunGlow.lookAt(camera.position);
    moonDisk.lookAt(camera.position);
    sunGlow.material.opacity = 0.1 + dawnFactor * 0.25;
    stars.position.set(p.x, p.y, p.z);
    stars.rotation.z = angle * 0.5;
    stars.material.opacity = THREE.MathUtils.clamp(-elevation * 3, 0, 1) * 0.9;

    // the directional light is the sun by day and the moon by night
    // (cool, faint, still casting soft moon shadows)
    if (elevation >= -0.04) {
      sun.position.set(p.x + sx * 180, p.y + Math.max(0.08, sy) * 180, p.z + 60);
      sunColor.copy(sunWarm).lerp(sunNoon, THREE.MathUtils.clamp(elevation * 1.8, 0, 1));
      sun.intensity = 0.25 + daylight * 0.85;
      sun.castShadow = daylight > 0.12;
    } else {
      sun.position.set(p.x - sx * 180, p.y + Math.max(0.1, -sy) * 180, p.z + 60);
      sunColor.copy(moonLight);
      sun.intensity = 0.14;
      sun.castShadow = elevation < -0.12;   // moon shadows once true night
    }
    sun.color.copy(sunColor);
    if (MC.player) {
      sun.target.position.set(p.x, p.y, p.z);
      sun.target.updateMatrixWorld();
    }
    // dusk/night must get properly dark, or torch light drowns in ambient
    ambient.intensity = 0.14 + daylight * 0.55;

    if (MC.underwater) {
      scene.background = waterFog;
      scene.fog.color.copy(waterFog);
      scene.fog.near = 1;
      scene.fog.far = 18;
    } else {
      scene.background = skyColor;
      scene.fog.color.copy(skyColor);
      scene.fog.near = FOG_NEAR;
      scene.fog.far = FOG_FAR;
    }

    // clouds: follow the player (texture offset keeps them world-anchored),
    // each layer drifting with its own wind, dimming at night
    for (const L of cloudLayers) {
      L.ox += L.wind[0] * dt;
      L.oz += L.wind[1] * dt;
      L.mesh.visible = !MC.underwater;
      if (MC.player) {
        const p = MC.player.pos;
        L.mesh.position.x = p.x;
        L.mesh.position.z = p.z;
        L.mat.map.offset.set((p.x + L.ox) / L.tile, -(p.z + L.oz) / L.tile);
      }
      L.mat.color.setScalar(0.25 + daylight * 0.75);
    }
  }

  // --- boot --------------------------------------------------------------
  let started = false;

  function startGame(initMsg) {
    if (started) {
      // reconnect: merge authoritative edits + player list into existing world
      for (const [k, id] of Object.entries(initMsg.edits)) {
        const [x, y, z] = k.split(",").map(Number);
        MC.world.setBlock(x, y, z, id, true);
      }
      for (const id of [...MC.players.map.keys()]) MC.players.remove(id);
      for (const p of initMsg.players) if (p.id !== MC.net.id) MC.players.add(p);
      return;
    }
    started = true;

    MC.world = new MC.World(initMsg.seed);
    for (const [k, id] of Object.entries(initMsg.edits))
      MC.world.edits.set(k, id);
    worldTime = initMsg.time;

    MC.inv = new MC.Inventory();
    if (initMsg.inv) MC.inv.load(initMsg.inv);
    MC.inv.onChange = () => {
      MC.ui.renderHotbar();
      if (MC.invui.open) MC.invui.render();
      MC.net.sendInvSoon();
    };

    MC.player = new MC.Player(MC.world, camera, canvas);
    if (initMsg.spawn) MC.spawn = { x: initMsg.spawn[0], y: initMsg.spawn[1], z: initMsg.spawn[2] };
    const s = MC.spawn || MC.world.spawnPoint();
    MC.player.pos.set(s.x, s.y, s.z);
    MC.player.enabled = true;
    scene.add(MC.player.highlight);

    MC.players = new MC.RemotePlayers(scene);
    for (const p of initMsg.players) if (p.id !== MC.net.id) MC.players.add(p);
    MC.mobs = new MC.Mobs(scene);
    MC.birds.init(scene);
    MC.fish.init(scene);

    MC.ui.bind();
    MC.invui.bind();
    MC.ui.renderHotbar();
    MC.ui.renderHearts();
    MC.ui.renderHunger();
    MC.ui.addChat(null, "Welcome to BuildCraft! Punch a tree for wood, press E for inventory & crafting.", true);

    document.getElementById("overlay").classList.add("hidden");
    MC.lockPointer();

    rebuildQueue();
    lastChunkX = Math.floor(s.x / C.CHUNK);
    lastChunkZ = Math.floor(s.z / C.CHUNK);
    requestAnimationFrame(loop);
  }

  // --- main loop -----------------------------------------------------------
  let lastT = performance.now();
  let lastChunkX = 0, lastChunkZ = 0;
  let fpsCounter = 0, fpsTime = 0, fps = 0;

  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min((now - lastT) / 1000, 0.1);
    lastT = now;

    fpsCounter++; fpsTime += dt;
    if (fpsTime >= 1) { fps = fpsCounter; fpsCounter = 0; fpsTime = 0; }

    MC.player.update(dt, now);
    MC.net.sendMove(MC.player, now);
    MC.players.update(dt);
    MC.mobs.update(dt, now);
    MC.birds.update(dt, now);
    MC.fish.update(dt, now);
    MC.fire.update(now);
    MC.blocks.animate(now);
    updateFireLights(now);
    updateArm(dt, now);
    updateThrowFx(dt);

    const pcx = Math.floor(MC.player.pos.x / C.CHUNK);
    const pcz = Math.floor(MC.player.pos.z / C.CHUNK);
    if (pcx !== lastChunkX || pcz !== lastChunkZ) {
      lastChunkX = pcx; lastChunkZ = pcz;
      rebuildQueue();
    }
    chunkTick();
    updateSky(dt);

    MC.ui.updateDebug(fps, meshes.size);
    renderer.render(scene, camera);
  }

  // --- entry -----------------------------------------------------------------
  const nameInput = document.getElementById("playername");
  nameInput.value = (localStorage.getItem("buildcraftname") || localStorage.getItem("mc2name")) || "";
  nameInput.focus();

  function play() {
    const name = (nameInput.value.trim() || "Player" + ((Math.random() * 999) | 0)).slice(0, 16);
    localStorage.setItem("buildcraftname", name);
    document.getElementById("playbtn").disabled = true;
    MC.net = new MC.Network();
    MC.net.onInit = (msg) => {
      // real-world heightmap mode: fetch the raster before the world starts
      // the map raster changed under us (server got a new/extended map while
      // we were connected) — cached chunks and MC.mapData are stale: reload
      if (msg.map && MC.mapData &&
          (msg.map.w !== MC.mapData.w || msg.map.h !== MC.mapData.h)) {
        location.reload();
        return;
      }
      if (msg.map && !MC.mapData) {
        const parts = [fetch("/map.bin").then((r) => r.arrayBuffer())];
        if (msg.map.overlay)
          parts.push(fetch("/overlay.bin").then((r) => r.arrayBuffer()).catch(() => null));
        Promise.all(parts)
          .then(([hbuf, obuf]) => {
            MC.mapData = { ...msg.map, data: new Uint8Array(hbuf) };
            if (obuf) MC.mapData.overlay = new Uint8Array(obuf);
            startGame(msg);
          })
          .catch(() => startGame(msg));   // fall back to noise terrain
      } else {
        startGame(msg);
      }
    };
    MC.net.connect(name);
  }
  document.getElementById("playbtn").addEventListener("click", play);
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") play(); });
})();
