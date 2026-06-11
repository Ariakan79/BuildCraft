// Recipe book. bench recipes need a placed workbench (id 12) within reach,
// furnace recipes a placed furnace (id 17).
// Progression: punch logs -> planks -> sticks -> workbench -> wood tools ->
// (pickaxe) -> cobblestone -> stone tools + furnace -> smelt iron -> iron tools.
(function () {
  // in: [itemId, count][]  out: [itemId, count]
  const RECIPES = [
    { out: [5, 4],   in: [[6, 1]] },
    { out: [100, 4], in: [[5, 2]] },
    { out: [12, 1],  in: [[5, 4]] },
    { out: [101, 1], in: [[5, 3], [100, 2]], bench: true },
    { out: [103, 1], in: [[5, 3], [100, 2]], bench: true },
    { out: [105, 1], in: [[5, 1], [100, 2]], bench: true },
    { out: [107, 1], in: [[5, 2], [100, 1]], bench: true },
    { out: [102, 1], in: [[4, 3], [100, 2]], bench: true },
    { out: [104, 1], in: [[4, 3], [100, 2]], bench: true },
    { out: [106, 1], in: [[4, 1], [100, 2]], bench: true },
    { out: [108, 1], in: [[4, 2], [100, 1]], bench: true },
    { out: [17, 1],  in: [[4, 8]],           bench: true },               // furnace
    { out: [39, 4],  in: [[100, 1], [109, 1]] },                          // torches
    { out: [38, 1],  in: [[116, 3], [5, 3]],  bench: true },              // bed (wool from sheep)
    { out: [26, 1],  in: [[5, 6]],            bench: true },              // door
    { out: [30, 2],  in: [[5, 4]],            bench: true },              // trapdoors
    { out: [33, 1],  in: [[5, 8]],            bench: true },              // chest
    { out: [34, 4],  in: [[5, 3]],            bench: true },              // roof slopes
    { out: [32, 2],  in: [[9, 2], [100, 2]],  bench: true },              // windows
    { out: [119, 1], in: [[118, 1]],          furnace: true },            // cook meat
    { out: [9, 1],   in: [[8, 2]],            furnace: true },            // smelt glass
    { out: [110, 1], in: [[16, 1], [109, 1]], furnace: true },            // smelt iron
    { out: [13, 4],  in: [[4, 4], [109, 1]],  furnace: true },            // bricks
    { out: [115, 1], in: [[110, 1], [109, 1]], bench: true },             // lighter
    { out: [111, 1], in: [[110, 3], [100, 2]], bench: true },
    { out: [112, 1], in: [[110, 3], [100, 2]], bench: true },
    { out: [113, 1], in: [[110, 1], [100, 2]], bench: true },
    { out: [114, 1], in: [[110, 2], [100, 1]], bench: true },
    { out: [49, 3],  in: [[100, 7]],           bench: true },              // ladders
    { out: [120, 1], in: [[47, 1], [109, 1]],  furnace: true },            // smelt gold
    { out: [122, 1], in: [[121, 3], [100, 2]], bench: true },              // diamond tools
    { out: [123, 1], in: [[121, 3], [100, 2]], bench: true },
    { out: [124, 1], in: [[121, 2], [100, 1]], bench: true },
  ];

  function nearBlock(blockId) {
    const p = MC.player.pos;
    const cx = Math.floor(p.x), cy = Math.floor(p.y), cz = Math.floor(p.z);
    for (let y = cy - 2; y <= cy + 3; y++)
      for (let z = cz - 4; z <= cz + 4; z++)
        for (let x = cx - 4; x <= cx + 4; x++)
          if (MC.world.getBlock(x, y, z) === blockId) return true;
    return false;
  }

  function canCraft(recipe, ctx) {
    if (MC.creative) return true;   // creative: everything, no materials
    if (recipe.bench && !ctx.bench) return false;
    if (recipe.furnace && !ctx.furnace) return false;
    return recipe.in.every(([id, n]) => MC.inv.count(id) >= n);
  }

  // Craft once. Returns null on success or a human-readable error.
  function craft(recipe) {
    if (!MC.creative) {
      if (recipe.bench && !nearBlock(12)) return "You need to stand near a workbench.";
      if (recipe.furnace && !nearBlock(17)) return "You need to stand near a furnace.";
      for (const [id, n] of recipe.in)
        if (MC.inv.count(id) < n) return "Not enough materials.";
      for (const [id, n] of recipe.in) MC.inv.consume(id, n);
    }
    const left = MC.inv.add(recipe.out[0], recipe.out[1]);
    if (left > 0) {
      // no space: refund what didn't fit
      if (!MC.creative) for (const [id, n] of recipe.in) MC.inv.add(id, n);
      MC.inv.consume(recipe.out[0], recipe.out[1] - left);
      return "Inventory is full.";
    }
    MC.sfx.place();
    return null;
  }

  MC.crafting = { RECIPES, nearBlock, canCraft, craft };
})();
