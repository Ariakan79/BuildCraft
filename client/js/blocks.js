// Block registry + procedurally drawn texture atlas (no image assets).
// Atlas layout: 8 x 4 tiles of 16 px each.
(function () {
  const TILE = 16, COLS = 8, ROWS = 6;

  // tex: tile index per face in order [+x, -x, top, bottom, +z, -z]
  // solid: blocks movement | opaque: culls neighbour faces
  // cutout: rendered with alpha-test (leaves, glass) | fluid: water
  const BLOCKS = {
    0:  { name: "air",     solid: false, opaque: false },
    1:  { name: "grass",   solid: true,  opaque: true,  tex: [1, 1, 0, 2, 1, 1] },
    2:  { name: "dirt",    solid: true,  opaque: true,  tex: [2, 2, 2, 2, 2, 2] },
    3:  { name: "stone",   solid: true,  opaque: true,  tex: [3, 3, 3, 3, 3, 3] },
    4:  { name: "cobble",  solid: true,  opaque: true,  tex: [4, 4, 4, 4, 4, 4] },
    5:  { name: "plank",   solid: true,  opaque: true,  tex: [5, 5, 5, 5, 5, 5] },
    6:  { name: "log",     solid: true,  opaque: true,  tex: [6, 6, 7, 7, 6, 6] },
    7:  { name: "leaves",  solid: true,  opaque: false, cutout: true, tex: [8, 8, 8, 8, 8, 8] },
    8:  { name: "sand",    solid: true,  opaque: true,  tex: [9, 9, 9, 9, 9, 9] },
    9:  { name: "glass",   solid: true,  opaque: false, cutout: true, tex: [10, 10, 10, 10, 10, 10] },
    10: { name: "water",   solid: false, opaque: false, fluid: true,  surf: 0.88, tex: [11, 11, 11, 11, 11, 11] },
    11: { name: "bedrock", solid: true,  opaque: true,  unbreakable: true, tex: [12, 12, 12, 12, 12, 12] },
    12: { name: "workbench", solid: true, opaque: true, tex: [14, 14, 13, 5, 14, 14] },
    13: { name: "brick",      solid: true, opaque: true, tex: [15, 15, 15, 15, 15, 15] },
    14: { name: "snow grass", solid: true, opaque: true, tex: [17, 17, 16, 2, 17, 17] },
    15: { name: "coal ore",   solid: true, opaque: true, tex: [18, 18, 18, 18, 18, 18] },
    16: { name: "iron ore",   solid: true, opaque: true, tex: [19, 19, 19, 19, 19, 19] },
    17: { name: "furnace",    solid: true, opaque: true, tex: [21, 21, 4, 4, 21, 20] },
    18: { name: "falling water", solid: false, opaque: false, fluid: true, surf: 1,    tex: [22, 22, 22, 22, 22, 22] },
    19: { name: "fire",       solid: false, opaque: false, cutout: true, tex: [23, 23, 23, 23, 23, 23] },
    // water sources emit flow; levels 3..1 weaken away from the source/fall
    20: { name: "water source",  solid: false, opaque: false, fluid: true, surf: 0.88, tex: [11, 11, 11, 11, 11, 11] },
    21: { name: "water level 1", solid: false, opaque: false, fluid: true, surf: 0.25, tex: [22, 22, 22, 22, 22, 22] },
    22: { name: "water level 2", solid: false, opaque: false, fluid: true, surf: 0.45, tex: [22, 22, 22, 22, 22, 22] },
    23: { name: "water level 3", solid: false, opaque: false, fluid: true, surf: 0.65, tex: [22, 22, 22, 22, 22, 22] },
    // flowers: walk-through decoration, targetable so they can be picked,
    // rendered as a single upright cross sprite instead of a cube
    24: { name: "poppy",      solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [24, 24, 24, 24, 24, 24] },
    25: { name: "dandelion",  solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [25, 25, 25, 25, 25, 25] },
    // doors (two blocks tall): closed = thin leaf centered across the opening,
    // open = thin leaf swung against a side wall — never a full cube
    26: { name: "door",          solid: true,  opaque: false, panel: true, mid: true, tex: [27, 27, 27, 27, 27, 27] },
    27: { name: "door top",      solid: true,  opaque: false, panel: true, mid: true, tex: [26, 26, 26, 26, 26, 26] },
    // open doors swing flat against a side wall (panel side derived from
    // neighbours in the mesher: double doors swing outward, away from each other)
    28: { name: "door open",     solid: false, opaque: false, panel: true, targetable: true, tex: [27, 27, 27, 27, 27, 27] },
    29: { name: "door top open", solid: false, opaque: false, panel: true, targetable: true, tex: [26, 26, 26, 26, 26, 26] },
    // trapdoor: closed renders as a plate flush with the block top
    30: { name: "trapdoor",      solid: true,  opaque: false, minY: 0.85, tex: [28, 28, 28, 28, 28, 28] },
    31: { name: "trapdoor open", solid: false, opaque: false, panel: true, targetable: true, tex: [28, 28, 28, 28, 28, 28] },
    32: { name: "window",        solid: true,  opaque: false, cutout: true, tex: [32, 32, 32, 32, 32, 32] },
    33: { name: "chest",         solid: true,  opaque: true,  tex: [30, 30, 31, 31, 30, 29] },
    // roof slopes (one per facing; placement picks the variant)
    34: { name: "roof",   solid: true, opaque: false, slope: 0, tex: [33, 33, 33, 33, 33, 33] },
    35: { name: "roof e", solid: true, opaque: false, slope: 1, tex: [33, 33, 33, 33, 33, 33] },
    36: { name: "roof s", solid: true, opaque: false, slope: 2, tex: [33, 33, 33, 33, 33, 33] },
    37: { name: "roof w", solid: true, opaque: false, slope: 3, tex: [33, 33, 33, 33, 33, 33] },
    // bed: two blocks long (foot 38 + head 40), half height; right click
    // skips the night
    38: { name: "bed",      solid: true, opaque: false, maxY: 0.5, tex: [35, 35, 37, 5, 35, 35] },
    40: { name: "bed head", solid: true, opaque: false, maxY: 0.5, tex: [35, 35, 34, 5, 35, 35] },
    // torch: flat cross sprite with an animated flame + flickering light
    39: { name: "torch", solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [36, 36, 36, 36, 36, 36] },
    // biome blocks: taiga spruce, desert cactus, savanna dry grass
    41: { name: "spruce leaves", solid: true, opaque: false, cutout: true, tex: [38, 38, 38, 38, 38, 38] },
    42: { name: "cactus",        solid: true, opaque: true,  tex: [39, 39, 39, 39, 39, 39] },
    43: { name: "dry grass",     solid: true, opaque: true,  tex: [41, 41, 40, 2, 41, 41] },
    // decorative grass tufts (walk-through cross sprites, biome-specific)
    44: { name: "grass tuft", solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [42, 42, 42, 42, 42, 42] },
    45: { name: "dry tuft",   solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [43, 43, 43, 43, 43, 43] },
    46: { name: "fern",       solid: false, opaque: false, cutout: true, cross: true, targetable: true, tex: [44, 44, 44, 44, 44, 44] },
    // deep ores + ladders for the caves
    47: { name: "gold ore",    solid: true, opaque: true, tex: [45, 45, 45, 45, 45, 45] },
    48: { name: "diamond ore", solid: true, opaque: true, tex: [46, 46, 46, 46, 46, 46] },
    49: { name: "ladder", solid: false, opaque: false, cutout: true, panel: true, targetable: true, tex: [47, 47, 47, 47, 47, 47] },
  };

  const HOTBAR = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  // --- atlas drawing -------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const canvas = document.createElement("canvas");
  canvas.width = COLS * TILE;
  canvas.height = ROWS * TILE;
  const ctx = canvas.getContext("2d");

  function tilePainter(index) {
    const ox = (index % COLS) * TILE, oy = Math.floor(index / COLS) * TILE;
    const rng = mulberry32(1337 + index * 101);
    return {
      rng,
      px(x, y, c) { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, 1, 1); },
      fill(c) { ctx.fillStyle = c; ctx.fillRect(ox, oy, TILE, TILE); },
      clear() { ctx.clearRect(ox, oy, TILE, TILE); },
      speckle(colors, density) {
        for (let y = 0; y < TILE; y++)
          for (let x = 0; x < TILE; x++)
            if (rng() < density) this.px(x, y, colors[(rng() * colors.length) | 0]);
      },
    };
  }

  function drawAtlas() {
    // 0 grass top
    let t = tilePainter(0);
    t.fill("#5d9c3f");
    t.speckle(["#6cab4c", "#549238", "#7bbf58", "#4e8a33"], 0.6);

    // 1 grass side
    t = tilePainter(1);
    t.fill("#7a5530");
    t.speckle(["#6e4b28", "#8a6138", "#64431f"], 0.5);
    for (let x = 0; x < TILE; x++) {
      const depth = 2 + ((t.rng() * 3) | 0);
      for (let y = 0; y < depth; y++)
        t.px(x, y, ["#5d9c3f", "#6cab4c", "#549238"][(t.rng() * 3) | 0]);
    }

    // 2 dirt
    t = tilePainter(2);
    t.fill("#7a5530");
    t.speckle(["#6e4b28", "#8a6138", "#64431f", "#83592f"], 0.55);

    // 3 stone
    t = tilePainter(3);
    t.fill("#8a8a8a");
    t.speckle(["#7f7f7f", "#949494", "#767676", "#9d9d9d"], 0.5);

    // 4 cobblestone: rounded blobs separated by dark mortar
    t = tilePainter(4);
    t.fill("#5a5a5a");
    const stones = [[1, 1, 6, 6], [9, 1, 6, 5], [1, 9, 5, 6], [8, 8, 7, 7], [7, 0, 1, 6]];
    for (const [sx, sy, w, h] of stones) {
      for (let y = sy; y < sy + h && y < TILE; y++)
        for (let x = sx; x < sx + w && x < TILE; x++) {
          const edge = x === sx || y === sy || x === sx + w - 1 || y === sy + h - 1;
          t.px(x, y, edge ? "#6e6e6e" : ["#8d8d8d", "#838383", "#979797"][(t.rng() * 3) | 0]);
        }
    }

    // 5 planks
    t = tilePainter(5);
    t.fill("#a8824e");
    t.speckle(["#9d7745", "#b38c56", "#a07b48"], 0.4);
    for (const y of [0, 4, 8, 12]) for (let x = 0; x < TILE; x++) t.px(x, y, "#7d5c32");
    for (const [x, y0] of [[4, 1], [11, 5], [2, 9], [13, 13]])
      for (let y = y0; y < y0 + 3; y++) t.px(x, y, "#84623a");

    // 6 log side
    t = tilePainter(6);
    t.fill("#6b4a2a");
    for (let x = 0; x < TILE; x++) {
      const shade = ["#5d3f22", "#75522f", "#6b4a2a", "#503619"][(x * 7) % 4];
      for (let y = 0; y < TILE; y++) if (t.rng() < 0.8) t.px(x, y, shade);
    }

    // 7 log top: rings
    t = tilePainter(7);
    t.fill("#b08d57");
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) t.px(x, y, "#6b4a2a");
        else if (((d | 0) % 2) === 0) t.px(x, y, "#9d7b48");
      }

    // 8 leaves (with transparent holes -> cutout)
    t = tilePainter(8);
    t.clear();
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++)
        if (t.rng() > 0.12)
          t.px(x, y, ["#3e7a28", "#4c8c33", "#356b21", "#57a03b"][(t.rng() * 4) | 0]);

    // 9 sand
    t = tilePainter(9);
    t.fill("#dbcf9c");
    t.speckle(["#d2c590", "#e4d8a8", "#c9bc85", "#e8dfb5"], 0.55);

    // 10 glass: border + a few glints, mostly transparent
    t = tilePainter(10);
    t.clear();
    for (let i = 0; i < TILE; i++) {
      t.px(i, 0, "#cfe6ee"); t.px(i, 15, "#cfe6ee");
      t.px(0, i, "#cfe6ee"); t.px(15, i, "#cfe6ee");
    }
    for (const [x, y] of [[3, 3], [4, 4], [5, 5], [11, 9], [12, 10]])
      t.px(x, y, "rgba(220,240,250,.7)");

    // 11 water (semi-transparent, drawn in the blended pass)
    t = tilePainter(11);
    ctx.fillStyle = "rgba(40, 92, 196, .62)";
    ctx.fillRect((11 % COLS) * TILE, Math.floor(11 / COLS) * TILE, TILE, TILE);
    for (let i = 0; i < 26; i++) {
      const x = (t.rng() * TILE) | 0, y = (t.rng() * TILE) | 0;
      t.px(x, y, "rgba(90, 140, 230, .65)");
    }

    // 12 bedrock
    t = tilePainter(12);
    t.fill("#3a3a3a");
    t.speckle(["#2c2c2c", "#4a4a4a", "#222", "#555"], 0.6);

    // 13 workbench top: plank base with a dark crafting grid
    t = tilePainter(13);
    t.fill("#a8824e");
    t.speckle(["#9d7745", "#b38c56"], 0.35);
    for (const v of [0, 5, 10, 15]) {
      for (let i = 0; i < TILE; i++) { t.px(i, v, "#5d4426"); t.px(v, i, "#5d4426"); }
    }

    // 14 workbench side: planks with tool silhouettes
    t = tilePainter(14);
    t.fill("#96743f");
    t.speckle(["#8a6a38", "#a07c46"], 0.35);
    for (let i = 0; i < TILE; i++) { t.px(i, 0, "#5d4426"); t.px(i, 15, "#6b4f2c"); }
    for (const [x, y] of [[4, 5], [5, 6], [6, 7], [7, 8], [4, 7], [3, 8]]) t.px(x, y, "#444");
    for (const [x, y] of [[11, 5], [11, 6], [11, 7], [11, 8], [10, 4], [12, 4]]) t.px(x, y, "#777");

    // 15 brick: red bricks with light mortar (offset rows)
    t = tilePainter(15);
    t.fill("#9c4a3a");
    t.speckle(["#a85544", "#8f4033", "#a34e3d"], 0.4);
    for (const y of [0, 4, 8, 12]) for (let x = 0; x < TILE; x++) t.px(x, y, "#cfc0b4");
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 4 : 0;
      for (const x of [(off + 0) % 16, (off + 8) % 16])
        for (let y = row * 4 + 1; y < row * 4 + 4; y++) t.px(x, y, "#cfc0b4");
    }

    // 16 snow top
    t = tilePainter(16);
    t.fill("#eef3f5");
    t.speckle(["#e2e9ee", "#f8fbfc", "#d8e2e8"], 0.5);

    // 17 snow side: dirt with snow cap
    t = tilePainter(17);
    t.fill("#7a5530");
    t.speckle(["#6e4b28", "#8a6138", "#64431f"], 0.5);
    for (let x = 0; x < TILE; x++) {
      const depth = 2 + ((t.rng() * 3) | 0);
      for (let y = 0; y < depth; y++)
        t.px(x, y, ["#eef3f5", "#e2e9ee", "#f8fbfc"][(t.rng() * 3) | 0]);
    }

    // 18 coal ore: stone with black nuggets
    t = tilePainter(18);
    t.fill("#8a8a8a");
    t.speckle(["#7f7f7f", "#949494", "#767676"], 0.5);
    for (const [x, y] of [[3, 3], [4, 3], [3, 4], [10, 6], [11, 6], [11, 7], [5, 11], [6, 11], [6, 12], [12, 12], [13, 12]])
      t.px(x, y, ["#1c1c1c", "#2a2a2a"][(t.rng() * 2) | 0]);

    // 19 iron ore: stone with tan nuggets
    t = tilePainter(19);
    t.fill("#8a8a8a");
    t.speckle(["#7f7f7f", "#949494", "#767676"], 0.5);
    for (const [x, y] of [[4, 2], [5, 2], [4, 3], [11, 5], [12, 5], [12, 6], [3, 10], [3, 11], [4, 11], [10, 12], [11, 12], [11, 13]])
      t.px(x, y, ["#d8af93", "#c79a7b", "#e3bb9e"][(t.rng() * 3) | 0]);

    // 20 furnace front: cobble with a dark mouth + ember glow
    t = tilePainter(20);
    t.fill("#6e6e6e");
    t.speckle(["#636363", "#7a7a7a", "#585858"], 0.5);
    for (let y = 8; y < 14; y++)
      for (let x = 4; x < 12; x++) t.px(x, y, "#1a1a1a");
    for (const [x, y] of [[6, 12], [8, 13], [9, 11], [7, 11], [10, 12]])
      t.px(x, y, ["#ff8c2a", "#ffb13d", "#e85d1a"][(t.rng() * 3) | 0]);

    // 21 furnace side
    t = tilePainter(21);
    t.fill("#6e6e6e");
    t.speckle(["#636363", "#7a7a7a", "#585858", "#828282"], 0.55);
    for (let i = 0; i < TILE; i++) { t.px(i, 0, "#4a4a4a"); t.px(i, 15, "#4a4a4a"); }

    // 26 door top (window pane) / 27 door bottom (handle)
    for (const [tile, withWindow] of [[26, true], [27, false]]) {
      t = tilePainter(tile);
      t.fill("#9d7745");
      t.speckle(["#93703f", "#a87f4c"], 0.35);
      for (const x of [0, 5, 10, 15]) for (let y = 0; y < TILE; y++) t.px(x, y, "#6f5430");
      for (let x = 0; x < TILE; x++) { t.px(x, 0, "#6f5430"); t.px(x, 15, "#6f5430"); }
      if (withWindow) {
        for (let y = 4; y < 9; y++) for (let x = 6; x < 10; x++) t.px(x, y, "#bcd8e4");
      } else {
        t.px(12, 6, "#2e2e2e"); t.px(12, 7, "#444"); t.px(13, 6, "#2e2e2e");
      }
    }

    // 28 trapdoor: planks with cross bracing
    t = tilePainter(28);
    t.fill("#8a6a3c");
    t.speckle(["#7f6136", "#957444"], 0.4);
    for (let i = 0; i < TILE; i++) {
      t.px(i, 0, "#5d4426"); t.px(i, 15, "#5d4426");
      t.px(0, i, "#5d4426"); t.px(15, i, "#5d4426");
      t.px(i, i, "#6b4f2c"); t.px(i, 15 - i, "#6b4f2c");
    }

    // 29 chest front (latch) / 30 chest side / 31 chest top
    for (const tile of [29, 30, 31]) {
      t = tilePainter(tile);
      t.fill("#a07a42");
      t.speckle(["#956f3b", "#ab8449"], 0.4);
      for (let i = 0; i < TILE; i++) {
        t.px(i, 0, "#5d4426"); t.px(i, 15, "#5d4426");
        t.px(0, i, "#5d4426"); t.px(15, i, "#5d4426");
      }
      if (tile !== 31) for (let x = 0; x < TILE; x++) t.px(x, 6, "#6b4f2c");
      if (tile === 29) {
        for (const [x, y] of [[7, 5], [8, 5], [7, 6], [8, 6], [7, 7], [8, 7]]) t.px(x, y, "#c9c9c9");
        t.px(7, 8, "#8a8a8a"); t.px(8, 8, "#8a8a8a");
      }
    }

    // 32 window: wooden frame with glass + cross bar
    t = tilePainter(32);
    t.clear();
    for (let i = 0; i < TILE; i++) {
      for (const v of [0, 1, 14, 15]) { t.px(i, v, "#8a6a3c"); t.px(v, i, "#8a6a3c"); }
      t.px(i, 7, "#8a6a3c"); t.px(i, 8, "#8a6a3c");
      t.px(7, i, "#8a6a3c"); t.px(8, i, "#8a6a3c");
    }
    for (const [x, y] of [[3, 3], [4, 4], [11, 11], [12, 10], [11, 4], [4, 11]])
      t.px(x, y, "rgba(220,240,250,.75)");

    // 33 roof tiles: dark red shingle rows
    t = tilePainter(33);
    t.fill("#8c3b2e");
    t.speckle(["#823527", "#984236", "#7a3023"], 0.45);
    for (const y of [0, 4, 8, 12]) for (let x = 0; x < TILE; x++) t.px(x, y, "#5e241a");
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 4 : 0;
      for (const x of [(off + 0) % 16, (off + 8) % 16])
        for (let y = row * 4 + 1; y < row * 4 + 4; y++) t.px(x, y, "#5e241a");
    }

    // 34 bed top: red blanket with a white pillow end
    t = tilePainter(34);
    t.fill("#b13a31");
    t.speckle(["#a53329", "#bd463c"], 0.4);
    for (let y = 0; y < 5; y++)
      for (let x = 1; x < 15; x++) t.px(x, y, ["#eceae2", "#f6f4ee"][(x + y) % 2]);
    for (let i = 0; i < TILE; i++) { t.px(0, i, "#7a241d"); t.px(15, i, "#7a241d"); }

    // 37 bed foot top: plain blanket
    t = tilePainter(37);
    t.fill("#b13a31");
    t.speckle(["#a53329", "#bd463c"], 0.4);
    for (let i = 0; i < TILE; i++) { t.px(0, i, "#7a241d"); t.px(15, i, "#7a241d"); }
    for (let x = 2; x < 14; x += 4) for (let y = 6; y < 10; y++) t.px(x, y, "#8e2b22");

    // 35 bed side: wooden frame with the blanket showing on top
    t = tilePainter(35);
    t.fill("#8a6a3c");
    t.speckle(["#7f6136", "#957444"], 0.4);
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < TILE; x++) t.px(x, y, ["#b13a31", "#a53329"][(x + y) % 2]);
    for (let i = 0; i < TILE; i++) t.px(i, 15, "#5d4426");

    // 38 spruce leaves: dense dark needles
    t = tilePainter(38);
    t.clear();
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++)
        if (t.rng() > 0.08)
          t.px(x, y, ["#1f4a26", "#2a5c31", "#193d20", "#33683a"][(t.rng() * 4) | 0]);

    // 39 cactus: ribbed green with pale spines
    t = tilePainter(39);
    t.fill("#3e7d33");
    t.speckle(["#367029", "#46893b"], 0.4);
    for (const x of [2, 7, 12]) for (let y = 0; y < TILE; y++) t.px(x, y, "#2c5e22");
    for (const [x, y] of [[4, 2], [10, 5], [5, 9], [14, 3], [9, 12], [1, 13], [13, 14]])
      t.px(x, y, "#dbe8c8");

    // 40 dry grass top / 41 dry grass side (savanna)
    t = tilePainter(40);
    t.fill("#b3a04a");
    t.speckle(["#a89343", "#c2af54", "#9c8a3e", "#bfa94e"], 0.6);

    t = tilePainter(41);
    t.fill("#7a5530");
    t.speckle(["#6e4b28", "#8a6138", "#64431f"], 0.5);
    for (let x = 0; x < TILE; x++) {
      const depth = 2 + ((t.rng() * 3) | 0);
      for (let y = 0; y < depth; y++)
        t.px(x, y, ["#b3a04a", "#a89343", "#c2af54"][(t.rng() * 3) | 0]);
    }

    // 45 gold ore / 46 diamond ore: stone with bright nuggets
    for (const [tile, colors] of [
      [45, ["#f2cf4a", "#e0b83a", "#fadf6e"]],
      [46, ["#6fe3da", "#4ec4bc", "#a3f2ec"]],
    ]) {
      t = tilePainter(tile);
      t.fill("#8a8a8a");
      t.speckle(["#7f7f7f", "#949494", "#767676"], 0.5);
      for (const [x, y] of [[3, 3], [4, 3], [4, 4], [10, 5], [11, 5], [11, 6], [5, 10], [6, 10], [6, 11], [12, 12], [12, 13], [11, 12]])
        t.px(x, y, colors[(t.rng() * colors.length) | 0]);
    }

    // 47 ladder: two rails + rungs on transparent ground
    t = tilePainter(47);
    t.clear();
    for (let y = 0; y < TILE; y++) { t.px(2, y, "#8a6a3c"); t.px(3, y, "#7d5f35"); t.px(12, y, "#8a6a3c"); t.px(13, y, "#7d5f35"); }
    for (const ry of [2, 6, 10, 14])
      for (let x = 4; x < 12; x++) { t.px(x, ry, "#9c7a45"); t.px(x, ry - 1, "#8a6a3c"); }

    // 42 green grass tuft / 43 dry tuft / 44 jungle fern: sparse blades
    for (const [tile, colors] of [
      [42, ["#4c8c33", "#5d9c3f", "#3e7a28", "#6cab4c"]],
      [43, ["#b3a04a", "#c2af54", "#9c8a3e", "#8a7a36"]],
      [44, ["#2f6b22", "#3e7a28", "#27581c", "#4c8c33"]],
    ]) {
      t = tilePainter(tile);
      t.clear();
      const blades = tile === 44 ? 9 : 7;
      for (let b = 0; b < blades; b++) {
        const bx = 1 + ((t.rng() * 14) | 0);
        const hgt = (tile === 44 ? 7 : 5) + ((t.rng() * 6) | 0);
        const lean = t.rng() < 0.5 ? -1 : 1;
        for (let i = 0; i < hgt; i++) {
          const x = bx + (i > hgt / 2 ? lean : 0);
          if (x >= 0 && x < TILE)
            t.px(x, 15 - i, colors[(t.rng() * colors.length) | 0]);
        }
      }
    }

    // 24 poppy / 25 dandelion: stem + blossom on transparent ground
    for (const [tile, petal, core] of [[24, "#d3372c", "#7a1d14"], [25, "#f2d23c", "#caa629"]]) {
      t = tilePainter(tile);
      t.clear();
      for (let y = 8; y < 15; y++) t.px(7 + (y % 2 ? 0 : 1), y, "#3e7a28"); // stem
      t.px(5, 9, "#4c8c33"); t.px(6, 10, "#4c8c33");                        // leaf
      for (const [x, y] of [[6, 4], [7, 4], [8, 4], [5, 5], [6, 5], [7, 5], [8, 5], [9, 5],
                            [5, 6], [6, 6], [8, 6], [9, 6], [6, 7], [7, 7], [8, 7]])
        t.px(x, y, petal);
      t.px(7, 6, core);
    }
  }

  // --- animated tiles: water 11, flowing water 22, fire 23 -----------------
  // Redrawn a few times per second onto the atlas canvas and re-uploaded via
  // texture.needsUpdate — every face mapped to these tiles animates for free.
  function drawAnimatedTiles(frame) {
    const at = (i) => [(i % COLS) * TILE, Math.floor(i / COLS) * TILE];

    // 11: still water — slow drifting glints
    let [ox, oy] = at(11);
    ctx.clearRect(ox, oy, TILE, TILE);
    ctx.fillStyle = "rgba(40, 92, 196, .62)";
    ctx.fillRect(ox, oy, TILE, TILE);
    let rng = mulberry32(1337 + 11 * 101);
    ctx.fillStyle = "rgba(90, 140, 230, .65)";
    for (let i = 0; i < 26; i++) {
      const x = (rng() * TILE) | 0, y = (rng() * TILE) | 0;
      const drift = i % 2 ? frame : -frame;
      ctx.fillRect(ox + (((x + drift) % TILE) + TILE) % TILE, oy + y, 1, 1);
    }

    // 22: flowing water — brighter, foam streaks racing downward
    [ox, oy] = at(22);
    ctx.clearRect(ox, oy, TILE, TILE);
    ctx.fillStyle = "rgba(52, 110, 212, .68)";
    ctx.fillRect(ox, oy, TILE, TILE);
    rng = mulberry32(4242);
    for (let s = 0; s < 10; s++) {
      const col = (rng() * TILE) | 0, len = 3 + ((rng() * 5) | 0), start = (rng() * TILE) | 0;
      ctx.fillStyle = s % 3 ? "rgba(150, 190, 245, .7)" : "rgba(225, 240, 255, .85)";
      for (let i = 0; i < len; i++)
        ctx.fillRect(ox + col, oy + (start + i + frame * 2) % TILE, 1, 1);
    }

    // 36: torch — static stick, flickering flame tip
    [ox, oy] = at(36);
    ctx.clearRect(ox, oy, TILE, TILE);
    for (let y = 6; y < 16; y++) {
      ctx.fillStyle = y % 2 ? "#8a6a3c" : "#7d5f35";
      ctx.fillRect(ox + 7, oy + y, 2, 1);
    }
    {
      const rng = mulberry32(555 + frame * 17);
      for (let y = 1; y < 7; y++)
        for (let x = 5; x < 11; x++) {
          const cx = Math.abs(x - 7.5), cy = y - 4;
          if (cx * cx + cy * cy * 0.7 > 6 || rng() < 0.25) continue;
          ctx.fillStyle = y >= 5 ? "rgba(255, 228, 110, .95)"
                        : y >= 3 ? "rgba(255, 150, 40, .92)"
                        : "rgba(220, 70, 16, .85)";
          ctx.fillRect(ox + x, oy + y, 1, 1);
        }
    }

    // 23: fire — flickering flame columns (alpha above alphaTest 0.4)
    [ox, oy] = at(23);
    ctx.clearRect(ox, oy, TILE, TILE);
    rng = mulberry32(777 + frame * 13);
    for (let x = 0; x < TILE; x++) {
      const hgt = 7 + ((rng() * 9) | 0);
      for (let dy = 0; dy < hgt; dy++) {
        if (rng() < 0.18) continue;
        const t = dy / hgt; // 0 at the base, 1 at the tip
        ctx.fillStyle = t < 0.35 ? "rgba(255, 224, 96, .95)"
                      : t < 0.7 ? "rgba(255, 140, 32, .92)"
                      : "rgba(214, 56, 12, .88)";
        ctx.fillRect(ox + x, oy + TILE - 1 - dy, 1, 1);
      }
    }
  }

  let animFrame = -1;
  function animate(now) {
    const frame = (now / 140) | 0;
    if (frame === animFrame) return;
    animFrame = frame;
    drawAnimatedTiles(frame);
    texture.needsUpdate = true;
  }

  drawAtlas();
  drawAnimatedTiles(0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;

  // UV rect for a tile; inset by half a texel against bleeding.
  function tileUV(index) {
    const c = index % COLS, r = Math.floor(index / COLS);
    const e = 0.5 / (COLS * TILE);
    return {
      u0: c / COLS + e,
      u1: (c + 1) / COLS - e,
      v0: 1 - (r + 1) / ROWS + e,
      v1: 1 - r / ROWS - e,
    };
  }

  MC.blocks = {
    BLOCKS, HOTBAR, atlasCanvas: canvas, texture, tileUV, TILE, COLS, animate,
    isSolid: (id) => !!(BLOCKS[id] && BLOCKS[id].solid),
    isOpaque: (id) => !!(BLOCKS[id] && BLOCKS[id].opaque),
    get: (id) => BLOCKS[id],
  };
})();
