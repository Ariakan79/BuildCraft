// Player inventory: 36 slots (0-8 = hotbar, 9-35 = storage), stacks up to 64.
// Slot format: null or {id, n, dur?} (dur only on tools).
(function () {
  const SIZE = 36;

  class Inventory {
    constructor() {
      this.slots = new Array(SIZE).fill(null);
      this.onChange = null;
    }

    changed() { if (this.onChange) this.onChange(); }

    newStack(id, n) {
      const def = MC.items.get(id);
      const s = { id, n };
      if (def && def.kind === "tool") s.dur = def.dur;
      return s;
    }

    // Add items; returns the amount that did NOT fit.
    add(id, n) {
      const max = MC.items.maxStack(id);
      if (max > 1) {
        for (const s of this.slots) {
          if (n <= 0) break;
          if (s && s.id === id && s.n < max) {
            const take = Math.min(max - s.n, n);
            s.n += take; n -= take;
          }
        }
      }
      for (let i = 0; i < SIZE && n > 0; i++) {
        if (!this.slots[i]) {
          const take = Math.min(max, n);
          this.slots[i] = this.newStack(id, take);
          n -= take;
        }
      }
      this.changed();
      return n;
    }

    count(id) {
      let n = 0;
      for (const s of this.slots) if (s && s.id === id) n += s.n;
      return n;
    }

    // Remove n items of id from anywhere; returns true on success.
    consume(id, n) {
      if (this.count(id) < n) return false;
      for (let i = 0; i < SIZE && n > 0; i++) {
        const s = this.slots[i];
        if (s && s.id === id) {
          const take = Math.min(s.n, n);
          s.n -= take; n -= take;
          if (s.n === 0) this.slots[i] = null;
        }
      }
      this.changed();
      return true;
    }

    consumeSlot(i, n) {
      const s = this.slots[i];
      if (!s) return;
      s.n -= n;
      if (s.n <= 0) this.slots[i] = null;
      this.changed();
    }

    // shift-click: move a stack between hotbar and storage
    quickMove(i) {
      const s = this.slots[i];
      if (!s) return;
      const [from, to] = i < 9 ? [i, [9, SIZE]] : [i, [0, 9]];
      const max = MC.items.maxStack(s.id);
      for (let j = to[0]; j < to[1] && s.n > 0; j++) {        // merge first
        const t = this.slots[j];
        if (t && t.id === s.id && t.n < max && max > 1) {
          const take = Math.min(max - t.n, s.n);
          t.n += take; s.n -= take;
        }
      }
      if (s.n > 0) {
        for (let j = to[0]; j < to[1]; j++) {
          if (!this.slots[j]) { this.slots[j] = s; this.slots[from] = null; break; }
        }
      } else {
        this.slots[from] = null;
      }
      this.changed();
    }

    serialize() {
      return this.slots.map((s) => s ? (s.dur !== undefined ? [s.id, s.n, s.dur] : [s.id, s.n]) : 0);
    }

    load(data) {
      if (!Array.isArray(data)) return;
      for (let i = 0; i < SIZE; i++) {
        const e = data[i];
        this.slots[i] = Array.isArray(e) && MC.items.get(e[0])
          ? { id: e[0], n: e[1], ...(e.length > 2 ? { dur: e[2] } : {}) }
          : null;
      }
      this.changed();
    }
  }

  MC.Inventory = Inventory;
})();
