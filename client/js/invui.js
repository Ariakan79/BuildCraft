// Inventory menu (E): three tabs — Inventory, Crafting (recipe book),
// Blocks (creative palette). Mouse: left click = take/place/swap stack,
// right click = split stack / drop single, shift click = quick move.
(function () {
  const $ = (id) => document.getElementById(id);

  const invui = {
    open: false,
    tab: "inv",
    cursor: null,   // stack currently held on the mouse
    chest: null,    // {x,y,z, slots[27]} while a chest is open

    toggle(open) {
      this.open = open === undefined ? !this.open : open;
      $("invmenu").style.display = this.open ? "flex" : "none";
      if (this.open) {
        document.exitPointerLock();
        this.render();
      } else {
        // drop the cursor stack back into the inventory
        if (this.cursor) {
          const left = MC.inv.add(this.cursor.id, this.cursor.n);
          this.cursor = null;
          if (left > 0) MC.ui.addChat(null, "Some items were lost (inventory full).", true);
        }
        if (this.chest) {
          this.sendChest();
          this.chest = null;
        }
        this.renderCursor();
        if (MC.player && MC.player.enabled) MC.lockPointer();
      }
      MC.ui.setPaused(false);
    },

    // ---- chest storage ------------------------------------------------------
    openChest(x, y, z) {
      MC.net.send({ t: "chest_open", x, y, z });   // server replies with "chest"
    },

    onChestData(m) {
      const slots = new Array(27).fill(null);
      (m.s || []).slice(0, 27).forEach((e, i) => {
        if (Array.isArray(e) && e.length >= 2)
          slots[i] = { id: e[0], n: e[1], ...(e.length > 2 ? { dur: e[2] } : {}) };
      });
      this.chest = { x: m.x, y: m.y, z: m.z, slots };
      this.tab = "inv";
      this.toggle(true);
    },

    sendChest() {
      if (!this.chest) return;
      MC.net.send({
        t: "chest_set", x: this.chest.x, y: this.chest.y, z: this.chest.z,
        s: this.chest.slots.map((s) => s ? (s.dur !== undefined ? [s.id, s.n, s.dur] : [s.id, s.n]) : 0),
      });
    },

    // add a stack to the chest, stacking first; returns leftover count
    chestAdd(stack) {
      const slots = this.chest.slots;
      let n = stack.n;
      const max = MC.items.maxStack(stack.id);
      if (stack.dur === undefined)
        for (const s of slots) {
          if (!n) break;
          if (s && s.id === stack.id && s.dur === undefined && s.n < max) {
            const take = Math.min(max - s.n, n);
            s.n += take; n -= take;
          }
        }
      for (let i = 0; i < slots.length && n; i++)
        if (!slots[i]) { slots[i] = { ...stack, n }; n = 0; }
      return n;
    },

    clickChest(i, button, shift) {
      const slots = this.chest.slots;
      const s = slots[i];
      const max = s ? MC.items.maxStack(s.id) : 0;
      if (shift && button === 0 && s && !this.cursor) {
        const left = MC.inv.add(s.id, s.n);   // move into the inventory
        if (s.dur !== undefined && left === 0) {
          // re-attach durability to the transferred tool
          const slot = MC.inv.slots.find((v) => v && v.id === s.id && v.dur === undefined);
          if (slot) slot.dur = s.dur;
        }
        slots[i] = left > 0 ? { ...s, n: left } : null;
        MC.inv.changed();
      } else if (button === 0) {
        if (!this.cursor) { slots[i] = null; this.cursor = s; }
        else if (!s) { slots[i] = this.cursor; this.cursor = null; }
        else if (s.id === this.cursor.id && max > 1 && s.n < max) {
          const take = Math.min(max - s.n, this.cursor.n);
          s.n += take; this.cursor.n -= take;
          if (this.cursor.n === 0) this.cursor = null;
        } else { slots[i] = this.cursor; this.cursor = s; }
      } else if (button === 2) {
        if (!this.cursor && s) {
          const take = Math.ceil(s.n / 2);
          this.cursor = { ...s, n: take };
          s.n -= take;
          if (s.n === 0) slots[i] = null;
        } else if (this.cursor && (!s || (s.id === this.cursor.id && s.n < max))) {
          if (!s) slots[i] = { ...this.cursor, n: 1 };
          else s.n += 1;
          this.cursor.n -= 1;
          if (this.cursor.n === 0) this.cursor = null;
        }
      }
      this.sendChestSoon();
      this.render();
    },

    sendChestSoon() {
      clearTimeout(this._chestTimer);
      this._chestTimer = setTimeout(() => this.sendChest(), 400);
    },

    setTab(tab) {
      this.tab = tab;
      this.render();
    },

    // ---- slot interaction ---------------------------------------------------
    clickSlot(i, button, shift) {
      const inv = MC.inv;
      const s = inv.slots[i];
      const max = s ? MC.items.maxStack(s.id) : 0;

      if (shift && button === 0 && s && !this.cursor) {
        if (this.chest) {
          // shift-click with a chest open moves the stack into the chest
          const left = this.chestAdd(s);
          inv.slots[i] = left > 0 ? { ...s, n: left } : null;
          inv.changed();
          this.sendChestSoon();
        } else {
          inv.quickMove(i);
        }
      } else if (button === 0) {
        if (!this.cursor) {
          inv.slots[i] = null;
          this.cursor = s;
        } else if (!s) {
          inv.slots[i] = this.cursor;
          this.cursor = null;
        } else if (s.id === this.cursor.id && max > 1 && s.n < max) {
          const take = Math.min(max - s.n, this.cursor.n);
          s.n += take;
          this.cursor.n -= take;
          if (this.cursor.n === 0) this.cursor = null;
        } else {
          inv.slots[i] = this.cursor;
          this.cursor = s;
        }
        inv.changed();
      } else if (button === 2) {
        if (!this.cursor && s) {
          // split: pick up half (rounded up)
          const take = Math.ceil(s.n / 2);
          this.cursor = { ...s, n: take };
          s.n -= take;
          if (s.n === 0) inv.slots[i] = null;
        } else if (this.cursor && (!s || (s.id === this.cursor.id && s.n < max))) {
          // drop a single item
          if (!s) inv.slots[i] = { ...this.cursor, n: 1 };
          else s.n += 1;
          this.cursor.n -= 1;
          if (this.cursor.n === 0) this.cursor = null;
        }
        inv.changed();
      }
      this.render();
    },

    clickPalette(id, button) {
      const def = MC.items.get(id);
      const make = (n) => def && def.dur ? { id, n: 1, dur: def.dur } : { id, n };
      if (button === 0) this.cursor = make(MC.items.maxStack(id));
      else if (button === 2) {
        if (this.cursor && this.cursor.id === id)
          this.cursor.n = Math.min(this.cursor.n + 1, MC.items.maxStack(id));
        else this.cursor = make(1);
      }
      this.renderCursor();
    },

    // ---- rendering ----------------------------------------------------------
    slotEl(stack, onclick) {
      const div = document.createElement("div");
      div.className = "islot";
      if (stack) {
        const img = MC.items.icon(stack.id);
        const c = img.cloneNode();
        c.getContext("2d").drawImage(img, 0, 0);
        div.append(c);
        if (stack.n > 1) {
          const n = document.createElement("span");
          n.className = "count";
          n.textContent = stack.n;
          div.append(n);
        }
        if (stack.dur !== undefined) {
          const def = MC.items.get(stack.id);
          const bar = document.createElement("div");
          bar.className = "durbar";
          bar.style.width = Math.max(4, (stack.dur / def.dur) * 80) + "%";
          bar.style.background = stack.dur / def.dur > 0.4 ? "#5c5" : "#e73";
          div.append(bar);
        }
        div.title = MC.items.name(stack.id);
      }
      div.addEventListener("mousedown", (e) => {
        e.preventDefault();
        onclick(e.button, e.shiftKey);
      });
      return div;
    },

    render() {
      if (!this.open) return;
      $("tab-items").style.display = MC.creative ? "" : "none";
      if (!MC.creative && this.tab === "items") this.tab = "inv";
      for (const t of ["inv", "craft", "blocks", "items"]) {
        $("tab-" + t).classList.toggle("active", this.tab === t);
        $("pane-" + t).style.display = this.tab === t ? "block" : "none";
      }
      this.renderInvGrids();
      if (this.tab === "craft") this.renderCraft();
      if (this.tab === "blocks") this.renderPalette();
      if (this.tab === "items") this.renderItems();
      this.renderCursor();
      MC.ui.renderHotbar();
    },

    renderInvGrids() {
      const storage = $("invstorage"), hot = $("invhotbar");
      storage.innerHTML = ""; hot.innerHTML = "";
      $("chestwrap").style.display = this.chest ? "block" : "none";
      if (this.chest) {
        const grid = $("chestgrid");
        grid.innerHTML = "";
        for (let i = 0; i < 27; i++)
          grid.append(this.slotEl(this.chest.slots[i], (b, sh) => this.clickChest(i, b, sh)));
      }
      for (let i = 9; i < 36; i++)
        storage.append(this.slotEl(MC.inv.slots[i], (b, sh) => this.clickSlot(i, b, sh)));
      for (let i = 0; i < 9; i++) {
        const el = this.slotEl(MC.inv.slots[i], (b, sh) => this.clickSlot(i, b, sh));
        if (i === MC.player.hotbarIndex) el.classList.add("sel");
        hot.append(el);
      }
    },

    renderCraft() {
      const list = $("craftlist");
      list.innerHTML = "";
      const ctx = { bench: MC.crafting.nearBlock(12), furnace: MC.crafting.nearBlock(17) };
      if (MC.creative) {
        $("benchstate").textContent = "Creative — all recipes available, no materials needed";
        $("benchstate").className = "bench ok";
      } else {
        $("benchstate").textContent =
          `${ctx.bench ? "✓" : "✗"} Workbench (⚒) · ${ctx.furnace ? "✓" : "✗"} Furnace (🔥)` +
          (ctx.bench && ctx.furnace ? " — all recipes available" : " — stand near one to unlock its recipes");
        $("benchstate").className = ctx.bench && ctx.furnace ? "bench ok" : "bench";
      }

      for (const r of MC.crafting.RECIPES) {
        const row = document.createElement("div");
        const ok = MC.crafting.canCraft(r, ctx);
        row.className = "recipe" + (ok ? "" : " locked");

        const out = document.createElement("div");
        out.className = "rout";
        const ic = MC.items.icon(r.out[0]).cloneNode();
        ic.getContext("2d").drawImage(MC.items.icon(r.out[0]), 0, 0);
        out.append(ic);
        const name = document.createElement("span");
        name.textContent = (r.out[1] > 1 ? r.out[1] + "× " : "") + MC.items.name(r.out[0]);
        out.append(name);

        const ing = document.createElement("div");
        ing.className = "ring";
        ing.textContent = r.in.map(([id, n]) =>
          `${n}× ${MC.items.name(id)} (${MC.inv.count(id)})`).join(" + ")
          + (r.bench ? "  ⚒" : "") + (r.furnace ? "  🔥" : "");

        const btn = document.createElement("button");
        btn.textContent = "Craft";
        btn.disabled = !ok;
        btn.addEventListener("click", () => {
          const err = MC.crafting.craft(r);
          if (err) MC.ui.addChat(null, err, true);
          this.render();
        });

        row.append(out, ing, btn);
        list.append(row);
      }
    },

    paletteSlot(id, onmousedown) {
      const div = document.createElement("div");
      div.className = "islot";
      const img = MC.items.icon(id);
      const c = img.cloneNode();
      c.getContext("2d").drawImage(img, 0, 0);
      div.append(c);
      div.title = MC.items.name(id);
      div.addEventListener("mousedown", (e) => {
        e.preventDefault();
        onmousedown(e.button);
      });
      return div;
    },

    renderPalette() {
      const grid = $("palettegrid");
      grid.innerHTML = "";
      // creative additionally offers the water source block
      const ids = MC.creative ? [...MC.items.PALETTE, 20] : MC.items.PALETTE;
      for (const id of ids)
        grid.append(this.paletteSlot(id, (b) => this.clickPalette(id, b)));
    },

    // creative items tab: every click drops one full stack into the inventory
    renderItems() {
      const grid = $("itemsgrid");
      grid.innerHTML = "";
      for (const id of MC.items.ITEM_IDS)
        grid.append(this.paletteSlot(id, () => {
          const left = MC.inv.add(id, MC.items.maxStack(id));
          if (left > 0) MC.ui.addChat(null, "Inventory full!", true);
          this.render();
        }));
    },

    renderCursor() {
      const el = $("invcursor");
      if (!this.cursor) { el.style.display = "none"; return; }
      el.style.display = "block";
      el.innerHTML = "";
      const img = MC.items.icon(this.cursor.id);
      const c = img.cloneNode();
      c.getContext("2d").drawImage(img, 0, 0);
      el.append(c);
      if (this.cursor.n > 1) {
        const n = document.createElement("span");
        n.className = "count";
        n.textContent = this.cursor.n;
        el.append(n);
      }
    },

    bind() {
      document.addEventListener("mousemove", (e) => {
        if (!this.cursor) return;
        const el = $("invcursor");
        el.style.left = e.clientX + 4 + "px";
        el.style.top = e.clientY + 4 + "px";
      });
      $("tab-inv").addEventListener("click", () => this.setTab("inv"));
      $("tab-craft").addEventListener("click", () => this.setTab("craft"));
      $("tab-blocks").addEventListener("click", () => this.setTab("blocks"));
      $("tab-items").addEventListener("click", () => this.setTab("items"));
      $("invmenu").addEventListener("contextmenu", (e) => e.preventDefault());
    },
  };

  MC.invui = invui;
})();
