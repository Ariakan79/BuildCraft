// HUD: hotbar, chat, debug overlay, status, pause hint.
(function () {
  const $ = (id) => document.getElementById(id);

  const ui = {
    chatOpen: false,
    consoleOpen: false,
    keymenuOpen: false,
    listeningRow: null,   // action currently waiting for a new key press

    renderHearts() {
      const el = $("hearts");
      const hp = MC.player ? Math.max(0, MC.player.hp) : 20;
      let html = "";
      for (let i = 0; i < 10; i++)
        html += `<span class="h${i * 2 + 1 >= hp + 1 ? " empty" : ""}">❤</span>`;
      el.innerHTML = html;
    },

    renderHunger() {
      const el = $("hunger");
      const hunger = MC.player ? Math.max(0, Math.ceil(MC.player.hunger)) : 20;
      let html = "";
      for (let i = 0; i < 10; i++)
        html += `<span class="h${i * 2 + 1 >= hunger + 1 ? " empty" : ""}">🍗</span>`;
      el.innerHTML = html;
    },

    hurtFlash() {
      const f = $("hurtflash");
      f.style.transition = "none";
      f.style.opacity = "1";
      requestAnimationFrame(() => {
        f.style.transition = "opacity .4s";
        f.style.opacity = "0";
      });
    },

    // --- key binding menu (F5) ---------------------------------------------
    renderKeymenu() {
      const rows = $("keyrows");
      rows.innerHTML = "";
      for (const action of MC.binds.actions()) {
        const row = document.createElement("div");
        row.className = "row";
        const label = document.createElement("span");
        label.textContent = MC.binds.label(action);
        const btn = document.createElement("button");
        btn.textContent = MC.binds.pretty(MC.binds.code(action));
        btn.addEventListener("click", () => {
          this.listeningRow = action;
          this.renderKeymenu();
        });
        if (this.listeningRow === action) {
          btn.classList.add("listening");
          btn.textContent = "press a key…";
        }
        row.append(label, btn);
        rows.append(row);
      }
    },

    toggleKeymenu(open) {
      this.keymenuOpen = open === undefined ? !this.keymenuOpen : open;
      this.listeningRow = null;
      $("keymenu").style.display = this.keymenuOpen ? "flex" : "none";
      if (this.keymenuOpen) {
        document.exitPointerLock();
        this.renderKeymenu();
      } else if (MC.player && MC.player.enabled) {
        MC.lockPointer();
      }
    },

    // --- admin console (F6) --------------------------------------------------
    toggleConsole(open) {
      this.consoleOpen = open === undefined ? !this.consoleOpen : open;
      $("console").style.display = this.consoleOpen ? "block" : "none";
      if (this.consoleOpen) {
        document.exitPointerLock();
        setTimeout(() => $("consoleinput").focus(), 0);
      } else if (MC.player && MC.player.enabled) {
        MC.lockPointer();
      }
    },

    consolePrint(text, isCmd) {
      const log = $("consolelog");
      const div = document.createElement("div");
      if (isCmd) div.className = "cmd";
      div.textContent = text;
      log.append(div);
      while (log.children.length > 60) log.firstChild.remove();
      log.scrollTop = log.scrollHeight;
    },

    renderHotbar() {
      const bar = $("hotbar");
      bar.innerHTML = "";
      for (let i = 0; i < 9; i++) {
        const stack = MC.inv ? MC.inv.slots[i] : null;
        const slot = document.createElement("div");
        slot.className = "slot" + (i === MC.player.hotbarIndex ? " sel" : "");
        if (stack) {
          const img = MC.items.icon(stack.id);
          const c = img.cloneNode();
          c.getContext("2d").drawImage(img, 0, 0);
          slot.append(c);
          if (stack.n > 1) {
            const n = document.createElement("span");
            n.className = "count";
            n.textContent = stack.n;
            slot.append(n);
          }
          slot.title = MC.items.name(stack.id);
        }
        const key = document.createElement("span");
        key.className = "key";
        key.textContent = i + 1;
        slot.append(key);
        bar.append(slot);
      }
    },

    setMining(progress) {
      const bar = $("mineprog");
      if (progress === null || progress === undefined) {
        bar.style.display = "none";
      } else {
        bar.style.display = "block";
        bar.firstElementChild.style.width = Math.min(100, progress * 100) + "%";
      }
    },

    addChat(from, text, isSystem) {
      const log = $("chatlog");
      const div = document.createElement("div");
      div.className = "msg" + (isSystem ? " sys" : "");
      div.textContent = from ? `<${from}> ${text}` : text;
      log.append(div);
      while (log.children.length > 12) log.firstChild.remove();
      setTimeout(() => div.classList.add("faded"), 9000);
    },

    openChat() {
      this.chatOpen = true;
      const input = $("chatinput");
      input.style.display = "block";
      input.focus();
    },

    closeChat(sendText) {
      const input = $("chatinput");
      if (sendText && input.value.trim()) {
        MC.net.sendChat(input.value.trim());
      }
      input.value = "";
      input.style.display = "none";
      this.chatOpen = false;
      MC.lockPointer();
    },

    setStatus(text, bad) {
      const s = $("status");
      s.textContent = text;
      s.className = bad ? "bad" : "";
    },

    setPaused(paused) {
      const overlayActive = this.chatOpen || this.consoleOpen || this.keymenuOpen
        || (MC.invui && MC.invui.open);
      $("paused").style.display = paused && !overlayActive ? "flex" : "none";
    },

    toggleDebug() {
      const d = $("debug");
      d.style.display = d.style.display === "block" ? "none" : "block";
    },

    updateDebug(fps, chunkCount) {
      const d = $("debug");
      if (d.style.display !== "block") return;
      const p = MC.player.pos;
      d.textContent =
        `fps: ${fps}\n` +
        `pos: ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}\n` +
        `chunk: ${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}  meshes: ${chunkCount}\n` +
        `players online: ${MC.players.count() + 1}  mobs: ${MC.mobs ? MC.mobs.count() : 0}\n` +
        `fly: ${MC.player.flying}  ground: ${MC.player.onGround}  water: ${MC.player.inWater}`;
    },

    bind() {
      document.addEventListener("keydown", (e) => {
        if (!MC.player.enabled) return;

        // capture phase of the key menu: next keypress becomes the binding
        if (this.keymenuOpen) {
          e.preventDefault();
          if (this.listeningRow) {
            if (e.code !== "Escape") MC.binds.set(this.listeningRow, e.code);
            this.listeningRow = null;
            this.renderKeymenu();
          } else if (e.code === "Escape" || e.code === MC.binds.code("keymenu")) {
            this.toggleKeymenu(false);
          }
          return;
        }

        if (this.consoleOpen) {
          if (e.code === "Enter") {
            const input = $("consoleinput");
            const text = input.value.trim();
            if (text) {
              this.consolePrint("> " + text, true);
              MC.net.send({ t: "cmd", text });
            }
            input.value = "";
          }
          if (e.code === "Escape" || e.code === MC.binds.code("console")) {
            e.preventDefault();
            this.toggleConsole(false);
          }
          return;
        }

        if (this.chatOpen) {
          if (e.code === "Enter") this.closeChat(true);
          if (e.code === "Escape") this.closeChat(false);
          return;
        }

        if (MC.invui.open) {
          if (e.code === "Escape" || e.code === MC.binds.code("inventory")) {
            e.preventDefault();
            MC.invui.toggle(false);
          }
          return;
        }

        if (e.code === MC.binds.code("inventory")) {
          e.preventDefault();
          MC.invui.toggle(true);
          return;
        }

        if ((e.code === MC.binds.code("chat") || e.code === "Enter") && MC.player.locked) {
          e.preventDefault();
          document.exitPointerLock();
          setTimeout(() => this.openChat(), 0);
        }
        if (e.code === MC.binds.code("debug")) {
          e.preventDefault();
          this.toggleDebug();
        }
        if (e.code === MC.binds.code("keymenu")) {
          e.preventDefault();     // also stops the browser's F5 page reload
          this.toggleKeymenu(true);
        }
        if (e.code === MC.binds.code("console")) {
          e.preventDefault();
          this.toggleConsole(true);
        }
        // Esc while paused (no menu open): resume the game.
        // While locked, the browser consumes Esc to exit the lock itself, so
        // this only fires on the second press.
        if (e.code === "Escape" && !MC.player.locked) {
          e.preventDefault();
          MC.lockPointer();
        }
      });

      $("keyreset").addEventListener("click", () => {
        MC.binds.resetDefaults();
        this.listeningRow = null;
        this.renderKeymenu();
      });
      $("keyclose").addEventListener("click", () => this.toggleKeymenu(false));
    },
  };

  MC.ui = ui;
})();
