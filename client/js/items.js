// Item registry: blocks (placeable) + tools/materials (ids >= 100).
// Also: per-block breaking rules and procedural pixel icons for the UI.
(function () {
  const B = MC.blocks;

  // tool stats: class matches a block's preferred tool, speed is the mining
  // multiplier, dur is total uses, dmg is melee damage (server-validated)
  // tier: 1 wood, 2 stone, 3 iron — gates ores via BREAK.minTier
  const ITEMS = {
    100: { name: "Stick",         kind: "material", stack: 64 },
    101: { name: "Wood Pickaxe",  kind: "tool", stack: 1, class: "pickaxe", tier: 1, speed: 2.5, dur: 60,  dmg: 2 },
    102: { name: "Stone Pickaxe", kind: "tool", stack: 1, class: "pickaxe", tier: 2, speed: 4,   dur: 132, dmg: 3 },
    103: { name: "Wood Axe",      kind: "tool", stack: 1, class: "axe",     tier: 1, speed: 2.5, dur: 60,  dmg: 3 },
    104: { name: "Stone Axe",     kind: "tool", stack: 1, class: "axe",     tier: 2, speed: 4,   dur: 132, dmg: 4 },
    105: { name: "Wood Shovel",   kind: "tool", stack: 1, class: "shovel",  tier: 1, speed: 2.5, dur: 60,  dmg: 2 },
    106: { name: "Stone Shovel",  kind: "tool", stack: 1, class: "shovel",  tier: 2, speed: 4,   dur: 132, dmg: 2 },
    107: { name: "Wood Sword",    kind: "tool", stack: 1, class: "sword",   tier: 1, speed: 1,   dur: 60,  dmg: 5 },
    108: { name: "Stone Sword",   kind: "tool", stack: 1, class: "sword",   tier: 2, speed: 1,   dur: 132, dmg: 8 },
    109: { name: "Coal",          kind: "material", stack: 64 },
    110: { name: "Iron Ingot",    kind: "material", stack: 64 },
    111: { name: "Iron Pickaxe",  kind: "tool", stack: 1, class: "pickaxe", tier: 3, speed: 6,   dur: 250, dmg: 4 },
    112: { name: "Iron Axe",      kind: "tool", stack: 1, class: "axe",     tier: 3, speed: 6,   dur: 250, dmg: 5 },
    113: { name: "Iron Shovel",   kind: "tool", stack: 1, class: "shovel",  tier: 3, speed: 6,   dur: 250, dmg: 3 },
    114: { name: "Iron Sword",    kind: "tool", stack: 1, class: "sword",   tier: 3, speed: 1,   dur: 250, dmg: 10 },
    115: { name: "Lighter",       kind: "tool", stack: 1, class: "lighter", tier: 1, speed: 1,   dur: 64,  dmg: 1 },
    116: { name: "Wool",          kind: "material", stack: 64 },   // dropped by sheep
    // food: heal = instant hearts, food = hunger points restored
    117: { name: "Banana",        kind: "food", stack: 16, heal: 4, food: 3 },
    118: { name: "Raw Meat",      kind: "food", stack: 16, heal: 0, food: 3 },
    119: { name: "Cooked Meat",   kind: "food", stack: 16, heal: 2, food: 8 },
    120: { name: "Gold Ingot",    kind: "material", stack: 64 },
    121: { name: "Diamond",       kind: "material", stack: 64 },
    122: { name: "Diamond Pickaxe", kind: "tool", stack: 1, class: "pickaxe", tier: 4, speed: 8, dur: 600, dmg: 5 },
    123: { name: "Diamond Axe",     kind: "tool", stack: 1, class: "axe",     tier: 4, speed: 8, dur: 600, dmg: 6 },
    124: { name: "Diamond Sword",   kind: "tool", stack: 1, class: "sword",   tier: 4, speed: 1, dur: 600, dmg: 14 },
  };

  const BLOCK_NAMES = {
    1: "Grass", 2: "Dirt", 3: "Stone", 4: "Cobblestone", 5: "Planks",
    6: "Log", 7: "Leaves", 8: "Sand", 9: "Glass", 12: "Workbench",
    13: "Brick", 14: "Snow Grass", 15: "Coal Ore", 16: "Iron Ore", 17: "Furnace",
    18: "Falling Water", 19: "Fire", 20: "Water Source",
    21: "Water", 22: "Water", 23: "Water",
    24: "Poppy", 25: "Dandelion",
    26: "Door", 27: "Door", 28: "Door (open)", 29: "Door (open)",
    30: "Trapdoor", 31: "Trapdoor (open)", 32: "Window", 33: "Chest",
    34: "Roof", 35: "Roof", 36: "Roof", 37: "Roof", 38: "Bed", 39: "Torch", 40: "Bed",
    41: "Spruce Leaves", 42: "Cactus", 43: "Dry Grass",
    44: "Grass Tuft", 45: "Dry Tuft", 46: "Fern",
    47: "Gold Ore", 48: "Diamond Ore", 49: "Ladder",
  };

  // blocks offered in the creative "Blocks" tab (tools must be crafted)
  const PALETTE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 24, 25, 26, 30, 32, 33, 34, 38, 39, 41, 42, 43, 44, 45, 46, 47, 48, 49];

  // breaking rules: hard = seconds by hand, tool = preferred tool class,
  // needsTool = no drop without the right tool (of at least minTier),
  // drops = item id (null = nothing)
  const BREAK = {
    1:  { hard: 0.9,  tool: "shovel",  drops: 2 },
    2:  { hard: 0.75, tool: "shovel",  drops: 2 },
    3:  { hard: 5,    tool: "pickaxe", needsTool: true, drops: 4 },
    4:  { hard: 5,    tool: "pickaxe", needsTool: true, drops: 4 },
    5:  { hard: 2.2,  tool: "axe",     drops: 5 },
    6:  { hard: 2.5,  tool: "axe",     drops: 6 },
    7:  { hard: 0.35, drops: null },
    8:  { hard: 0.75, tool: "shovel",  drops: 8 },
    9:  { hard: 0.5,  drops: null },
    12: { hard: 2.2,  tool: "axe",     drops: 12 },
    13: { hard: 6,    tool: "pickaxe", needsTool: true, drops: 13 },
    14: { hard: 0.9,  tool: "shovel",  drops: 2 },
    15: { hard: 5.5,  tool: "pickaxe", needsTool: true, drops: 109 },
    16: { hard: 6,    tool: "pickaxe", needsTool: true, minTier: 2, drops: 16 },
    17: { hard: 5,    tool: "pickaxe", needsTool: true, drops: 17 },
    20: { hard: 0.4,  drops: null },   // break a water source to remove it
    24: { hard: 0.05, drops: 24 },     // flowers pick instantly
    25: { hard: 0.05, drops: 25 },
    26: { hard: 2,    tool: "axe", drops: 26 },   // doors drop as one item
    27: { hard: 2,    tool: "axe", drops: 26 },
    28: { hard: 2,    tool: "axe", drops: 26 },
    29: { hard: 2,    tool: "axe", drops: 26 },
    30: { hard: 1.6,  tool: "axe", drops: 30 },
    31: { hard: 1.6,  tool: "axe", drops: 30 },
    32: { hard: 0.5,  drops: 32 },
    33: { hard: 2.2,  tool: "axe", drops: 33 },
    34: { hard: 2,    tool: "axe", drops: 34 },
    35: { hard: 2,    tool: "axe", drops: 34 },
    36: { hard: 2,    tool: "axe", drops: 34 },
    37: { hard: 2,    tool: "axe", drops: 34 },
    38: { hard: 1,    drops: 38 },
    39: { hard: 0.05, drops: 39 },     // torches pop instantly
    40: { hard: 1,    drops: 38 },     // bed head drops the bed item
    41: { hard: 0.35, drops: null },
    42: { hard: 0.6,  drops: 42 },
    43: { hard: 0.9,  tool: "shovel", drops: 2 },
    44: { hard: 0.05, drops: 44 },     // grass tufts pick instantly
    45: { hard: 0.05, drops: 45 },
    46: { hard: 0.05, drops: 46 },
    47: { hard: 6,    tool: "pickaxe", needsTool: true, minTier: 2, drops: 47 },
    48: { hard: 7,    tool: "pickaxe", needsTool: true, minTier: 3, drops: 121 },
    49: { hard: 0.6,  drops: 49 },
  };

  // --- pixel icons (8x8 art, scaled to 16) ---------------------------------
  // H = head (tier color), S = stick/handle, G = guard
  const ART = {
    stick: [
      "........",
      "......S.",
      ".....S..",
      "....S...",
      "...S....",
      "..S.....",
      ".S......",
      "........",
    ],
    pickaxe: [
      "..HHHH..",
      ".H....H.",
      "H.....H.",
      ".....H..",
      "....S...",
      "...S....",
      "..S.....",
      ".S......",
    ],
    axe: [
      "..HHH...",
      ".HHHHS..",
      ".HH.S...",
      "....S...",
      "...S....",
      "...S....",
      "..S.....",
      ".S......",
    ],
    shovel: [
      "...HH...",
      "..HHHH..",
      "..HHHH..",
      "...SS...",
      "...S....",
      "..S.....",
      "..S.....",
      ".S......",
    ],
    sword: [
      ".....HH.",
      "....HHH.",
      "...HHH..",
      "..HHH...",
      ".GHH....",
      "G.G.....",
      ".S......",
      "S.......",
    ],
    coal: [
      "........",
      "..HHH...",
      ".HHHHH..",
      ".HHHHHH.",
      "..HHHHH.",
      ".HHHHH..",
      "..HHH...",
      "........",
    ],
    ingot: [
      "........",
      "........",
      "...HHHH.",
      "..HHHHH.",
      ".HHHHH..",
      ".HHHH...",
      "........",
      "........",
    ],
    lighter: [
      "....H...",
      "...HH...",
      "...HHH..",
      "..HHH...",
      "..SSS...",
      ".SSSSS..",
      ".SSSSS..",
      "..SSS...",
    ],
    banana: [
      "....S...",
      "...HH...",
      "..HHH...",
      ".HHH....",
      ".HHH....",
      ".HHHH...",
      "..HHHH..",
      "...HHH..",
    ],
    meat: [
      "........",
      ".HHHH...",
      "HHHHHH..",
      "HHHHHHS.",
      ".HHHHSS.",
      "..HHS...",
      "...S....",
      "........",
    ],
  };
  const TIER_COLOR = { wood: "#a8824e", stone: "#9a9a9a", iron: "#dcdcdc", diamond: "#6fe3da" };
  const STICK_COLOR = "#6b4a2a";

  const iconCache = new Map();

  function drawArt(art, head) {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const ctx = c.getContext("2d");
    const colors = { H: head, S: STICK_COLOR, G: "#555" };
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) {
        const ch = art[y][x];
        if (colors[ch]) {
          ctx.fillStyle = colors[ch];
          ctx.fillRect(x * 2, y * 2, 2, 2);
        }
      }
    return c;
  }

  // 16x16 canvas icon for any item id (block top face or pixel art)
  function icon(id) {
    let c = iconCache.get(id);
    if (c) return c;
    if (id < 100) {
      c = document.createElement("canvas");
      c.width = c.height = 16;
      const tile = B.get(id).tex[2];
      const sx = (tile % B.COLS) * B.TILE, sy = Math.floor(tile / B.COLS) * B.TILE;
      c.getContext("2d").drawImage(B.atlasCanvas, sx, sy, B.TILE, B.TILE, 0, 0, 16, 16);
    } else if (id === 100) {
      c = drawArt(ART.stick, STICK_COLOR);
    } else if (id === 109) {
      c = drawArt(ART.coal, "#222");
    } else if (id === 110) {
      c = drawArt(ART.ingot, "#dcdcdc");
    } else if (id === 115) {
      c = drawArt(ART.lighter, "#ffb02e");
    } else if (id === 116) {
      c = drawArt(ART.coal, "#f2f0e8");   // wool ball
    } else if (id === 117) {
      c = drawArt(ART.banana, "#f2d23c");
    } else if (id === 118) {
      c = drawArt(ART.meat, "#c4524a");
    } else if (id === 119) {
      c = drawArt(ART.meat, "#8a5430");
    } else if (id === 120) {
      c = drawArt(ART.ingot, "#f2cf4a");
    } else if (id === 121) {
      c = drawArt(ART.coal, "#6fe3da");
    } else {
      const def = ITEMS[id];
      const tier = def.name.startsWith("Stone") ? "stone"
        : def.name.startsWith("Iron") ? "iron"
        : def.name.startsWith("Diamond") ? "diamond" : "wood";
      c = drawArt(ART[def.class], TIER_COLOR[tier]);
    }
    iconCache.set(id, c);
    return c;
  }

  MC.items = {
    get(id) {
      if (ITEMS[id]) return ITEMS[id];
      const b = B.get(id);
      if (b && id !== 0) return { name: BLOCK_NAMES[id] || b.name, kind: "block", stack: 64, block: true };
      return null;
    },
    name: (id) => (ITEMS[id] ? ITEMS[id].name : BLOCK_NAMES[id] || "?"),
    isBlock: (id) => id < 100 && !!B.get(id),
    breakInfo: (id) => BREAK[id] || null,
    maxStack: (id) => (ITEMS[id] ? ITEMS[id].stack : 64),
    PALETTE,
    ITEM_IDS: Object.keys(ITEMS).map(Number),  // creative-mode palette extras
    icon,
  };
})();
