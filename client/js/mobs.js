// Mob rendering: blocky models with procedural pixel skins, faces, and
// walk animation. Mobs are simulated server-side; the client mirrors
// 10 Hz snapshots and animates limbs from the interpolated motion.
(function () {
  // --- procedural skins (cached & shared between mobs of the same kind) ----
  const matCache = new Map();

  function speckleMat(base, specks, density) {
    const key = "s:" + base + specks.join() + density;
    let m = matCache.get(key);
    if (m) return m;
    const cv = document.createElement("canvas");
    cv.width = cv.height = 8;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 8, 8);
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        if (Math.random() < density) {
          ctx.fillStyle = specks[(Math.random() * specks.length) | 0];
          ctx.fillRect(x, y, 1, 1);
        }
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    m = new THREE.MeshLambertMaterial({ map: tex });
    m.userData.shared = true;
    matCache.set(key, m);
    return m;
  }

  function plainMat(color) {
    const key = "p:" + color;
    let m = matCache.get(key);
    if (m) return m;
    m = new THREE.MeshLambertMaterial({ color });
    m.userData.shared = true;
    matCache.set(key, m);
    return m;
  }

  // 16x16 face texture; draw(px) paints eyes/snout/mouth with px(x,y,color)
  function faceMat(key, base, draw) {
    let m = matCache.get("f:" + key);
    if (m) return m;
    const cv = document.createElement("canvas");
    cv.width = cv.height = 16;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 16, 16);
    draw((x, y, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1); });
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    m = new THREE.MeshLambertMaterial({ map: tex });
    m.userData.shared = true;
    matCache.set("f:" + key, m);
    return m;
  }

  function box(w, h, d, mat, x, y, z) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
                             typeof mat === "number" ? plainMat(mat) : mat);
    m.castShadow = m.receiveShadow = true;
    m.position.set(x, y, z);
    return m;
  }

  // head whose -z face (the snout side) carries the face texture
  function head(w, h, d, sideMat, face, x, y, z) {
    const side = typeof sideMat === "number" ? plainMat(sideMat) : sideMat;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
                             [side, side, side, side, side, face]);
    m.castShadow = m.receiveShadow = true;
    m.position.set(x, y, z);
    return m;
  }

  // limb with its pivot at the hip/shoulder so rotation.x swings it
  function limb(w, h, d, mat, x, hipY, z) {
    const g = new THREE.Group();
    g.position.set(x, hipY, z);
    g.add(box(w, h, d, mat, 0, -h / 2, 0));
    return g;
  }

  // two-segment leg with a knee joint: the hip swings, the knee bends
  function leg(w, h, d, mat, x, hipY, z) {
    const hip = new THREE.Group();
    hip.position.set(x, hipY, z);
    const half = h / 2;
    hip.add(box(w, half, d, mat, 0, -half / 2, 0));
    const knee = new THREE.Group();
    knee.position.set(0, -half, 0);
    knee.add(box(w * 0.88, half, d * 0.88, mat, 0, -half / 2, 0));
    hip.add(knee);
    hip.userData.knee = knee;
    return hip;
  }

  const eyes = (px, y, c) => { px(4, y, c); px(5, y, c); px(10, y, c); px(11, y, c); };

  const MODELS = {
    chicken(g) {
      const body = speckleMat("#f4f4f4", ["#e8e8e8", "#ffffff", "#ddd"], 0.4);
      g.add(box(0.4, 0.4, 0.55, body, 0, 0.5, 0));
      g.add(head(0.25, 0.3, 0.25, 0xffffff,
        faceMat("chicken", "#ffffff", (px) => { px(4, 6, "#111"); px(11, 6, "#111"); }),
        0, 0.85, -0.3));
      g.add(box(0.1, 0.08, 0.18, 0xe8a32a, 0, 0.78, -0.48));     // beak
      g.add(box(0.08, 0.12, 0.08, 0xdd3333, 0, 0.66, -0.42));    // wattle
      const legs = [leg(0.08, 0.3, 0.08, plainMat(0xe8a32a), -0.1, 0.3, 0),
                    leg(0.08, 0.3, 0.08, plainMat(0xe8a32a), 0.1, 0.3, 0)];
      legs.forEach((l) => g.add(l));
      const wings = [box(0.06, 0.22, 0.4, body, -0.24, 0.55, 0),
                     box(0.06, 0.22, 0.4, body, 0.24, 0.55, 0)];
      wings.forEach((w) => g.add(w));
      g.userData.legs = legs;
      g.userData.wings = wings;
    },
    dog(g) {
      const fur = speckleMat("#9a8f80", ["#8d8273", "#a89d8d", "#857a6b"], 0.5);
      const dark = speckleMat("#756a5c", ["#6a5f51", "#80755f"], 0.4);
      g.add(box(0.45, 0.45, 0.85, fur, 0, 0.55, 0.05));
      g.add(head(0.4, 0.4, 0.4, fur,
        faceMat("dog", "#a89d8d", (px) => { eyes(px, 5, "#241a10"); px(4, 4, "#fff"); px(11, 4, "#fff"); }),
        0, 0.85, -0.45));
      g.add(box(0.18, 0.18, 0.3, dark, 0, 0.72, -0.72));         // snout
      g.add(box(0.1, 0.1, 0.06, 0x1c1410, 0, 0.76, -0.88));      // nose
      g.add(box(0.1, 0.18, 0.08, dark, -0.13, 1.1, -0.42));      // ears
      g.add(box(0.1, 0.18, 0.08, dark, 0.13, 1.1, -0.42));
      const tail = new THREE.Group();
      tail.position.set(0, 0.78, 0.45);
      tail.add(box(0.1, 0.1, 0.42, fur, 0, 0, 0.2));
      g.add(tail);
      g.userData.tail = tail;
      const legs = [];
      for (const [lx, lz] of [[-0.14, -0.25], [0.14, -0.25], [-0.14, 0.3], [0.14, 0.3]])
        legs.push(leg(0.12, 0.36, 0.12, dark, lx, 0.36, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    zombie(g) {
      const skin = speckleMat("#4e7e3a", ["#447033", "#588a42", "#3e6a2e"], 0.5);
      g.add(head(0.5, 0.5, 0.5, skin,
        faceMat("zombie", "#4e7e3a", (px) => {
          eyes(px, 5, "#16100a"); px(4, 6, "#16100a"); px(11, 6, "#16100a");
          for (let x = 6; x <= 9; x++) px(x, 11, "#2a1d12");      // grim mouth
        }),
        0, 1.55, 0));
      g.add(box(0.5, 0.75, 0.28, speckleMat("#2e6b8a", ["#28607c", "#357a9c"], 0.4), 0, 0.93, 0));
      const pants = speckleMat("#35455e", ["#2e3d54", "#3c4e6a"], 0.4);
      const legs = [leg(0.2, 0.56, 0.24, pants, -0.13, 0.56, 0),
                    leg(0.2, 0.56, 0.24, pants, 0.13, 0.56, 0)];
      legs.forEach((l) => g.add(l));
      const arms = [];
      for (const sx of [-1, 1]) {
        const a = limb(0.16, 0.6, 0.16, skin, sx * 0.34, 1.42, 0);
        a.rotation.x = -Math.PI / 2 * 0.92;                       // reaching forward
        a.userData.base = a.rotation.x;
        arms.push(a);
        g.add(a);
      }
      g.userData.legs = legs;
      g.userData.arms = arms;
    },
    sheep(g) {
      const wool = speckleMat("#e9e9e2", ["#dcdcd2", "#f4f4ee", "#d2d2c6"], 0.55);
      const skin = plainMat(0xd8c9a8);
      g.add(box(0.7, 0.6, 1.0, wool, 0, 0.75, 0));
      g.add(head(0.32, 0.34, 0.36, skin,
        faceMat("sheep", "#d8c9a8", (px) => eyes(px, 6, "#1a1a1a")),
        0, 1.05, -0.6));
      g.add(box(0.3, 0.18, 0.18, wool, 0, 1.25, -0.55));          // wool cap
      g.add(box(0.08, 0.12, 0.1, skin, -0.2, 1.12, -0.58));       // ears
      g.add(box(0.08, 0.12, 0.1, skin, 0.2, 1.12, -0.58));
      const legs = [];
      for (const [lx, lz] of [[-0.2, -0.3], [0.2, -0.3], [-0.2, 0.3], [0.2, 0.3]])
        legs.push(leg(0.14, 0.46, 0.14, plainMat(0xcfc4ab), lx, 0.46, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    cow(g) {
      const hide = speckleMat("#6e4a33", ["#5d3e2a", "#7a543b", "#4f3522"], 0.45);
      g.add(box(0.7, 0.55, 1.05, hide, 0, 0.8, 0));
      g.add(head(0.36, 0.34, 0.36, hide,
        faceMat("cow", "#5d3e2a", (px) => eyes(px, 5, "#15100b")),
        0, 1.1, -0.65));
      g.add(box(0.2, 0.12, 0.1, 0xe8e0d2, 0, 0.97, -0.84));       // snout
      g.add(box(0.1, 0.08, 0.08, 0xd8d8d8, -0.22, 1.27, -0.6));   // horns
      g.add(box(0.1, 0.08, 0.08, 0xd8d8d8, 0.22, 1.27, -0.6));
      g.add(box(0.34, 0.3, 0.34, speckleMat("#e8e0d2", ["#ddd2c0", "#f2ece0"], 0.4), 0.12, 0.78, 0.25));
      g.add(box(0.24, 0.14, 0.3, 0xe0b6c2, 0, 0.5, 0.32));        // udder
      const legs = [];
      for (const [lx, lz] of [[-0.22, -0.32], [0.22, -0.32], [-0.22, 0.34], [0.22, 0.34]])
        legs.push(leg(0.16, 0.52, 0.16, hide, lx, 0.52, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    skeleton(g) {
      const bone = speckleMat("#d9d9d2", ["#cfcfc6", "#e4e4dc"], 0.35);
      g.add(head(0.46, 0.46, 0.46, bone,
        faceMat("skeleton", "#d9d9d2", (px) => {
          for (const ex of [4, 5, 10, 11]) { px(ex, 5, "#111"); px(ex, 6, "#111"); }
          px(7, 8, "#333"); px(8, 8, "#333");                     // nose hole
          for (let x = 4; x <= 11; x += 2) px(x, 11, "#555");     // teeth line
        }),
        0, 1.55, 0));
      g.add(box(0.42, 0.72, 0.22, faceMat("ribs", "#bdbdb4", (px) => {
        for (const y of [3, 6, 9, 12]) for (let x = 2; x < 14; x++) px(x, y, "#8e8e86");
      }), 0, 0.94, 0));
      const legs = [leg(0.14, 0.56, 0.14, bone, -0.12, 0.56, 0),
                    leg(0.14, 0.56, 0.14, bone, 0.12, 0.56, 0)];
      legs.forEach((l) => g.add(l));
      const arms = [];
      for (const sx of [-1, 1]) {
        const a = limb(0.12, 0.58, 0.12, bone, sx * 0.3, 1.42, 0);
        a.rotation.x = -Math.PI / 2 * 0.92;
        a.userData.base = a.rotation.x;
        arms.push(a);
        g.add(a);
      }
      g.userData.legs = legs;
      g.userData.arms = arms;
    },
    spider(g) {
      const chitin = speckleMat("#1d1d1d", ["#161616", "#262626", "#0f0f0f"], 0.5);
      g.add(box(0.9, 0.42, 0.95, chitin, 0, 0.5, 0.1));
      g.add(box(0.5, 0.4, 0.45, chitin, 0, 0.48, -0.6));
      g.add(box(0.07, 0.07, 0.07, 0xdd2222, -0.12, 0.58, -0.83)); // eyes
      g.add(box(0.07, 0.07, 0.07, 0xdd2222, 0.12, 0.58, -0.83));
      g.add(box(0.05, 0.05, 0.05, 0x991111, -0.2, 0.52, -0.83));
      g.add(box(0.05, 0.05, 0.05, 0x991111, 0.2, 0.52, -0.83));
      const legs = [];
      for (const side of [-1, 1])
        for (let i = 0; i < 4; i++) {
          const l = new THREE.Group();
          l.position.set(side * 0.42, 0.42, -0.45 + i * 0.3);
          l.add(box(0.55, 0.07, 0.09, 0x111111, side * 0.28, 0, 0));
          legs.push(l);
          g.add(l);
        }
      g.userData.legs = legs;
      g.userData.spider = true;
    },
    snake(g) {
      const scale = speckleMat("#4f7a2c", ["#446a24", "#5d8a35", "#3a5c1e"], 0.5);
      g.add(head(0.26, 0.2, 0.35, scale,
        faceMat("snake", "#4f7a2c", (px) => {
          px(4, 6, "#e8c93c"); px(5, 6, "#e8c93c");
          px(10, 6, "#e8c93c"); px(11, 6, "#e8c93c");   // yellow eyes
        }),
        0, 0.18, -0.55));
      g.add(box(0.06, 0.02, 0.16, 0xd23434, 0, 0.12, -0.8));   // tongue
      const segs = [];                       // body segments slither sideways
      for (let i = 0; i < 4; i++) {
        const s = box(0.22 - i * 0.03, 0.16 - i * 0.02, 0.38, scale,
                      0, 0.13 - i * 0.01, -0.22 + i * 0.34);
        segs.push(s);
        g.add(s);
      }
      g.userData.snake = segs;
    },
    monkey(g) {
      const fur = speckleMat("#7a5a38", ["#6d4f30", "#876440", "#5f4429"], 0.5);
      const skin = plainMat(0xd8b896);
      g.add(box(0.34, 0.4, 0.3, fur, 0, 0.62, 0));                 // body
      g.add(head(0.3, 0.3, 0.28, fur,
        faceMat("monkey", "#d8b896", (px) => {
          eyes(px, 5, "#241a10");
          px(7, 9, "#9c7a55"); px(8, 9, "#9c7a55");                // muzzle
          for (let x = 6; x <= 9; x++) px(x, 11, "#7a5a38");
        }),
        0, 1.0, -0.05));
      g.add(box(0.08, 0.1, 0.04, skin, -0.18, 1.05, -0.05));       // ears
      g.add(box(0.08, 0.1, 0.04, skin, 0.18, 1.05, -0.05));
      const tail = new THREE.Group();                              // long curling tail
      tail.position.set(0, 0.48, 0.14);                            // low at the rump
      tail.add(box(0.06, 0.06, 0.5, fur, 0, 0.08, 0.22));
      tail.add(box(0.06, 0.2, 0.06, fur, 0, 0.2, 0.45));
      g.add(tail);
      g.userData.tail = tail;
      const arms = [limb(0.09, 0.42, 0.09, fur, -0.22, 0.78, 0),
                    limb(0.09, 0.42, 0.09, fur, 0.22, 0.78, 0)];
      arms.forEach((a) => { a.userData.base = 0; g.add(a); });
      const legs = [leg(0.1, 0.42, 0.1, fur, -0.1, 0.42, 0.05),
                    leg(0.1, 0.42, 0.1, fur, 0.1, 0.42, 0.05)];
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
      g.userData.arms = arms;
    },
    deer(g) {
      const fur = speckleMat("#8a5f3c", ["#7d5535", "#976a44", "#704c2d"], 0.45);
      g.add(box(0.42, 0.5, 0.95, fur, 0, 0.95, 0));
      g.add(box(0.16, 0.45, 0.16, fur, 0, 1.32, -0.42));          // neck
      g.add(head(0.24, 0.26, 0.34, fur,
        faceMat("deer", "#8a5f3c", (px) => eyes(px, 6, "#1c1410")),
        0, 1.62, -0.52));
      for (const sx of [-1, 1]) {                                  // antlers
        g.add(box(0.05, 0.3, 0.05, 0xd9cfb8, sx * 0.1, 1.92, -0.5));
        g.add(box(0.05, 0.05, 0.22, 0xd9cfb8, sx * 0.1, 2.04, -0.42));
      }
      g.add(box(0.12, 0.14, 0.1, 0xf2efe6, 0, 1.05, 0.5));        // white tail
      const legs = [];
      for (const [lx, lz] of [[-0.14, -0.32], [0.14, -0.32], [-0.14, 0.32], [0.14, 0.32]])
        legs.push(leg(0.1, 0.7, 0.1, fur, lx, 0.7, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    elephant(g) {
      const hide = speckleMat("#8f8f95", ["#84848a", "#9a9aa0", "#7b7b81"], 0.45);
      g.add(box(0.95, 0.85, 1.45, hide, 0, 1.15, 0.1));
      g.add(head(0.55, 0.5, 0.5, hide,
        faceMat("elephant", "#8f8f95", (px) => eyes(px, 5, "#141414")),
        0, 1.45, -0.85));
      const ears = [];                       // big ears, hinged for flapping
      for (const sx of [-1, 1]) {
        const ear = new THREE.Group();
        ear.position.set(sx * 0.28, 1.5, -0.8);
        ear.add(box(0.06, 0.45, 0.4, hide, sx * 0.08, 0, 0));
        ears.push(ear);
        g.add(ear);
      }
      g.userData.ears = ears;
      g.add(box(0.07, 0.07, 0.32, 0xeae6da, -0.16, 1.22, -1.18));  // tusks
      g.add(box(0.07, 0.07, 0.32, 0xeae6da, 0.16, 1.22, -1.18));
      const trunk = new THREE.Group();                              // swinging trunk
      trunk.position.set(0, 1.3, -1.08);
      trunk.add(box(0.16, 0.75, 0.16, hide, 0, -0.37, 0));
      g.add(trunk);
      g.userData.tailX = trunk;
      const legs = [];
      for (const [lx, lz] of [[-0.3, -0.42], [0.3, -0.42], [-0.3, 0.5], [0.3, 0.5]])
        legs.push(leg(0.26, 0.72, 0.26, hide, lx, 0.72, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    giraffe(g) {
      const hide = speckleMat("#d9a44a", ["#b27a35", "#c98f3e", "#e0b059"], 0.35);
      g.add(box(0.6, 0.6, 1.1, hide, 0, 1.55, 0));
      g.add(box(0.22, 1.15, 0.22, hide, 0, 2.5, -0.42));           // long neck
      g.add(head(0.26, 0.26, 0.4, hide,
        faceMat("giraffe", "#d9a44a", (px) => eyes(px, 6, "#1c1410")),
        0, 3.12, -0.5));
      g.add(box(0.05, 0.14, 0.05, 0xb27a35, -0.08, 3.32, -0.45));  // ossicones
      g.add(box(0.05, 0.14, 0.05, 0xb27a35, 0.08, 3.32, -0.45));
      const legs = [];
      for (const [lx, lz] of [[-0.2, -0.38], [0.2, -0.38], [-0.2, 0.38], [0.2, 0.38]])
        legs.push(leg(0.15, 1.25, 0.15, hide, lx, 1.25, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    lion(g) {
      const fur = speckleMat("#c49a52", ["#b78d48", "#cfa75e"], 0.4);
      const mane = speckleMat("#7d5526", ["#6f4a1f", "#8a5f2d"], 0.55);
      g.add(box(0.55, 0.5, 1.0, fur, 0, 0.75, 0.1));
      g.add(box(0.6, 0.6, 0.25, mane, 0, 0.95, -0.45));            // mane
      g.add(head(0.4, 0.38, 0.35, fur,
        faceMat("lion", "#c49a52", (px) => {
          eyes(px, 5, "#181208");
          px(7, 8, "#3a2a16"); px(8, 8, "#3a2a16");                // nose
        }),
        0, 0.98, -0.72));
      const tail = new THREE.Group();
      tail.position.set(0, 0.92, 0.58);
      tail.add(box(0.08, 0.08, 0.5, fur, 0, 0, 0.22));
      tail.add(box(0.12, 0.12, 0.12, mane, 0, 0, 0.5));            // tuft
      g.add(tail);
      g.userData.tail = tail;
      const legs = [];
      for (const [lx, lz] of [[-0.18, -0.3], [0.18, -0.3], [-0.18, 0.38], [0.18, 0.38]])
        legs.push(leg(0.16, 0.52, 0.16, fur, lx, 0.52, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
    dragon(g) {
      const scale = speckleMat("#7a1f1f", ["#6b1a1a", "#8c2727", "#5e1414"], 0.5);
      const belly = speckleMat("#caa84c", ["#b89640", "#d8b65a"], 0.4);
      g.add(box(1.0, 0.8, 1.8, scale, 0, 1.3, 0));
      g.add(box(0.8, 0.25, 1.4, belly, 0, 0.95, 0));
      g.add(box(0.4, 0.4, 0.8, scale, 0, 1.7, -1.1));              // neck
      g.add(head(0.5, 0.42, 0.7, scale,
        faceMat("dragon", "#7a1f1f", (px) => {
          eyes(px, 5, "#ffd23c");
          for (let x = 4; x <= 11; x += 2) px(x, 11, "#e8e2d0");   // teeth
        }),
        0, 1.95, -1.8));
      g.add(box(0.08, 0.3, 0.08, 0xe8e2d0, -0.15, 2.25, -1.7));    // horns
      g.add(box(0.08, 0.3, 0.08, 0xe8e2d0, 0.15, 2.25, -1.7));
      g.add(box(0.3, 0.3, 1.5, scale, 0, 1.3, 1.55));              // tail
      g.add(box(0.4, 0.08, 0.4, scale, 0, 1.35, 2.3));             // tail fin
      const wings = [];
      for (const sx of [-1, 1]) {                                   // big flapping wings
        const w = new THREE.Group();
        w.position.set(sx * 0.5, 1.75, 0);
        w.add(box(1.5, 0.07, 1.0, scale, sx * 0.8, 0, 0));
        wings.push(w);
        g.add(w);
      }
      g.userData.wings = wings;
      g.userData.alwaysFlap = true;
      const legs = [];
      for (const [lx, lz] of [[-0.35, -0.5], [0.35, -0.5], [-0.35, 0.55], [0.35, 0.55]])
        legs.push(leg(0.2, 0.5, 0.2, scale, lx, 0.9, lz));
      legs.forEach((l) => g.add(l));
      g.userData.legs = legs;
    },
  };

  // visual upscaling for the big animals (scaled around the feet)
  const SCALE = { elephant: 1.35, giraffe: 1.25 };

  function makeMob(kind) {
    const g = new THREE.Group();
    (MODELS[kind] || MODELS.zombie)(g);
    if (SCALE[kind]) g.scale.setScalar(SCALE[kind]);

    // burning overlay: flickering translucent orange shell (hidden by default)
    const tall = kind === "zombie" || kind === "skeleton";
    const fire = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, tall ? 2.0 : 1.0, 0.8),
      new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.45 })
    );
    fire.position.y = tall ? 1.0 : 0.5;
    fire.visible = false;
    g.add(fire);
    g.userData.fire = fire;
    return g;
  }

  // hit test AABBs (half-width, height) per kind
  const HITBOX = {
    chicken: [0.3, 1.0], dog: [0.4, 1.2], zombie: [0.4, 2.0],
    sheep: [0.42, 1.3], cow: [0.45, 1.4], skeleton: [0.4, 2.0], spider: [0.6, 1.0],
    deer: [0.4, 1.8], elephant: [1.0, 2.8], giraffe: [0.6, 4.2],
    lion: [0.45, 1.3], dragon: [1.1, 2.6], snake: [0.45, 0.6],
    monkey: [0.3, 1.2],
  };

  class Mobs {
    constructor(scene) {
      this.scene = scene;
      this.map = new Map(); // id -> {group, kind, target:{p,yaw}, burning, phase}
    }

    // apply a full server snapshot: add new, update existing, drop missing
    sync(list) {
      const seen = new Set();
      for (const m of list) {
        seen.add(m.i);
        let e = this.map.get(m.i);
        if (!e) {
          const group = makeMob(m.k);
          group.position.set(m.p[0], m.p[1], m.p[2]);
          this.scene.add(group);
          e = { group, kind: m.k, target: { p: new THREE.Vector3(), yaw: 0 },
                phase: Math.random() * 7, callT: 3 + Math.random() * 10 };
          this.map.set(m.i, e);
        }
        e.target.p.set(m.p[0], m.p[1], m.p[2]);
        e.target.yaw = m.y || 0;
        e.burning = !!m.b;
      }
      for (const id of [...this.map.keys()])
        if (!seen.has(id)) this.removeMob(id);
    }

    removeMob(id) {
      const e = this.map.get(id);
      if (!e) return;
      this.scene.remove(e.group);
      e.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        // skins are cached & shared across mobs — never dispose those
        if (o.material && !o.material.userData?.shared && !Array.isArray(o.material))
          o.material.dispose();
      });
      this.map.delete(id);
    }

    die(id) {
      MC.sfx.break();
      this.removeMob(id);
    }

    update(dt, now) {
      const k = Math.min(1, dt * 10);
      for (const e of this.map.values()) {
        const px = e.group.position.x, pz = e.group.position.z;
        e.group.position.lerp(e.target.p, k);
        // smooth the speed: raw per-frame movement sawtooths at the 10 Hz
        // snapshot rate, which made the leg animation jitter
        const instSpeed = Math.hypot(e.group.position.x - px, e.group.position.z - pz) / Math.max(dt, 1e-4);
        const prev = e.speed === undefined ? instSpeed : e.speed;
        e.speed = prev + (instSpeed - prev) * Math.min(1, dt * 5);
        const speed = e.speed;
        let dy = e.target.yaw - e.group.rotation.y;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        e.group.rotation.y += dy * k;

        // limb animation driven by the interpolated motion
        const ud = e.group.userData;
        e.phase += dt * Math.min(12, 4 + speed * 3);
        const amp = Math.min(0.7, speed * 0.3);
        if (ud.legs && !ud.spider)
          ud.legs.forEach((l, i) => {
            const ph = e.phase + (i % 2) * Math.PI;
            l.rotation.x = Math.sin(ph) * amp;
            const knee = l.userData.knee;   // shin folds backwards while the thigh lifts
            if (knee) knee.rotation.x = -Math.max(0, Math.sin(ph + 0.8)) * amp * 1.2;
          });
        if (ud.spider)
          ud.legs.forEach((l, i) => {
            l.rotation.y = Math.sin(e.phase * 1.4 + i * 1.7) * Math.min(0.25, 0.06 + speed * 0.08);
          });
        if (ud.arms)
          ud.arms.forEach((a, i) => {
            a.rotation.x = a.userData.base + Math.sin(e.phase + i * Math.PI) * amp * 0.35;
          });
        if (ud.tail)
          ud.tail.rotation.y = Math.sin(now * 0.009 + e.phase) * 0.45;
        if (ud.ears) {
          // elephants flap their big ears now and then (~1s every ~7s)
          const cyc = (now * 0.001 + e.phase) % 7;
          const flap = cyc < 1.0 ? Math.sin(now * 0.03) * 0.4 : 0;
          ud.ears[0].rotation.z = flap;
          ud.ears[1].rotation.z = -flap;
        }
        if (ud.snake)
          ud.snake.forEach((s, i) => {
            s.position.x = Math.sin(e.phase * 1.6 + i * 1.1) * Math.min(0.16, 0.05 + speed * 0.04);
          });
        if (ud.tailX)   // elephant trunk swings gently fore/aft
          ud.tailX.rotation.x = Math.sin(now * 0.004 + e.phase) * 0.25;
        if (ud.wings) {
          const flap = ud.alwaysFlap ? Math.sin(now * 0.012) * 0.7
                     : speed > 1.5 ? Math.sin(now * 0.04) * 0.9 : 0.08;
          ud.wings[0].rotation.z = flap;
          ud.wings[1].rotation.z = -flap;
        }

        const fire = ud.fire;
        fire.visible = !!e.burning;
        if (fire.visible) fire.material.opacity = 0.3 + 0.25 * Math.abs(Math.sin(now * 0.02));

        // ambient calls, volume by distance to the player
        e.callT -= dt;
        if (e.callT <= 0) {
          e.callT = 5 + Math.random() * 12;
          if (MC.player) {
            const p = MC.player.pos;
            const d = Math.hypot(e.group.position.x - p.x, e.group.position.z - p.z);
            MC.sfx.mob(e.kind, d);
          }
        }
      }
    }

    // Ray/AABB test against all mobs; returns {id, dist} of the closest hit.
    raycast(origin, dir, maxDist) {
      let best = null;
      for (const [id, e] of this.map) {
        const [hw, h] = HITBOX[e.kind] || HITBOX.zombie;
        const p = e.group.position;
        const tmin = [(p.x - hw - origin.x) / dir.x, (p.y - origin.y) / dir.y, (p.z - hw - origin.z) / dir.z];
        const tmax = [(p.x + hw - origin.x) / dir.x, (p.y + h - origin.y) / dir.y, (p.z + hw - origin.z) / dir.z];
        let lo = -Infinity, hi = Infinity;
        for (let a = 0; a < 3; a++) {
          lo = Math.max(lo, Math.min(tmin[a], tmax[a]));
          hi = Math.min(hi, Math.max(tmin[a], tmax[a]));
        }
        if (hi >= lo && lo >= 0 && lo <= maxDist && (!best || lo < best.dist))
          best = { id, dist: lo };
      }
      return best;
    }

    count() { return this.map.size; }
  }

  MC.Mobs = Mobs;
})();
