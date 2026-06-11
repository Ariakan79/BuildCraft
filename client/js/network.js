// WebSocket client: connect, sync world state, relay moves/blocks/chat.
(function () {
  class Network {
    constructor() {
      this.ws = null;
      this.id = null;
      this.connected = false;
      this.lastMoveSent = 0;
      this.lastSentState = "";
      this.onInit = null;       // set by main.js
      this.reconnectDelay = 1000;
      this.name = "Player";
    }

    url() {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${location.host}/ws`;
    }

    connect(name) {
      this.name = name;
      MC.ui.setStatus("connecting…", false);
      const ws = new WebSocket(this.url());
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectDelay = 1000;
        this.send({ t: "hello", name: this.name });
      };

      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        this.handle(m);
      };

      ws.onclose = () => {
        const wasConnected = this.connected;
        this.connected = false;
        MC.ui.setStatus("disconnected — reconnecting…", true);
        if (wasConnected && MC.players) {
          for (const id of [...MC.players.map.keys()]) MC.players.remove(id);
        }
        setTimeout(() => this.connect(this.name), this.reconnectDelay);
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 15000);
      };
      ws.onerror = () => ws.close();
    }

    handle(m) {
      switch (m.t) {
        case "init":
          this.id = m.id;
          this.connected = true;
          MC.ui.setStatus("online", false);
          if (this.onInit) this.onInit(m);
          break;
        case "join":
          if (m.player.id !== this.id) {
            MC.players.add(m.player);
            MC.ui.addChat(null, `${m.player.name} joined`, true);
          }
          break;
        case "leave": {
          const e = MC.players.map.get(m.id);
          if (e) MC.ui.addChat(null, `${e.name} left`, true);
          MC.players.remove(m.id);
          break;
        }
        case "moves":
          for (const p of m.pl) if (p.id !== this.id) MC.players.updateState(p);
          break;
        case "block":
          MC.world.setBlock(m.x, m.y, m.z, m.id, true);
          break;
        case "chat":
          MC.ui.addChat(m.from, m.text, false);
          MC.sfx.chat();
          break;
        case "sys":
          MC.ui.addChat(null, m.text, true);
          break;
        case "mobs":
          if (MC.mobs) MC.mobs.sync(m.l);
          break;
        case "mob_die":
          if (MC.mobs) MC.mobs.die(m.id);
          break;
        case "hurt":
          MC.player.hurt(m.dmg, m.from);
          break;
        case "mode":
          MC.creative = !!m.creative;
          MC.ui.addChat(null, MC.creative
            ? "Creative mode enabled — fast breaking, no damage, all items in the E-menu."
            : "Creative mode disabled — back to survival.", true);
          if (MC.invui && MC.invui.open) MC.invui.render();
          break;
        case "speed":
          MC.player.speedMult = m.mult || 1;
          MC.ui.addChat(null, "Movement speed set to " + (m.mult || 1) + "x.", true);
          break;
        case "con":
          MC.ui.consolePrint(m.text, false);
          break;
        case "chest":
          MC.invui.onChestData(m);
          break;
        case "spawn_set":
          MC.spawn = { x: m.p[0], y: m.p[1], z: m.p[2] };
          MC.ui.addChat(null, "Spawn point set to this bed.", true);
          break;
        case "drop":
          if (MC.inv.add(m.id, m.n) === 0)
            MC.ui.addChat(null, `+${m.n} ${MC.items.name(m.id)}`, true);
          break;
        case "throw":   // a monkey tossed something at us
          MC.throwFx && MC.throwFx(m.p);
          if (MC.inv.add(m.id, m.n) === 0)
            MC.ui.addChat(null, `A monkey threw you a ${MC.items.name(m.id)}!`, true);
          break;
        case "time":
          MC.setWorldTime(m.time);
          break;
        case "teleport":
          MC.player.pos.set(m.p[0], m.p[1], m.p[2]);
          MC.player.vel.set(0, 0, 0);
          break;
        case "wipe":
          MC.world.wipeEdits();
          break;
      }
    }

    send(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN)
        this.ws.send(JSON.stringify(obj));
    }

    // Called every frame; throttles + skips if nothing changed.
    sendMove(player, now) {
      if (!this.connected || now - this.lastMoveSent < MC.CFG.MOVE_SEND_MS) return;
      const p = player.pos;
      const state = JSON.stringify({
        p: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)],
        r: [+player.yaw.toFixed(2), +player.pitch.toFixed(2)],
      });
      if (state === this.lastSentState) return;
      this.lastSentState = state;
      this.lastMoveSent = now;
      this.send({ t: "move", ...JSON.parse(state) });
    }

    sendBlock(x, y, z, id) { this.send({ t: "block", x, y, z, id }); }
    sendChat(text) { this.send({ t: "chat", text }); }

    // debounced inventory persistence
    sendInvSoon() {
      clearTimeout(this._invTimer);
      this._invTimer = setTimeout(() => {
        if (MC.inv) this.send({ t: "inv", s: MC.inv.serialize() });
      }, 800);
    }
  }

  MC.Network = Network;
})();
