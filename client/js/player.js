// Local player: pointer-lock look, WASD movement, AABB collision physics,
// swimming, flying, and block interaction via voxel raycast.
(function () {
  const C = MC.CFG;

  class Player {
    constructor(world, camera, canvas) {
      this.world = world;
      this.camera = camera;
      this.canvas = canvas;

      this.pos = new THREE.Vector3(0.5, 40, 0.5); // feet position (center x/z)
      this.vel = new THREE.Vector3();
      this.yaw = 0;
      this.pitch = 0;
      this.onGround = false;
      this.flying = false;
      this.inWater = false;

      this.keys = {};
      this.hp = 20;
      this.hunger = 20;
      this.starveT = 0;
      this.lastHurt = 0;
      this.lastRegen = 0;
      this.hotbarIndex = 0;
      this.target = null;        // raycast result {x,y,z, px,py,pz}
      this.mouseDown = 0;        // 0 none, 1 left, 2 right
      this.lastAction = 0;
      this.mining = null;        // {x,y,z, progress 0..1}
      this.locked = false;
      this.enabled = false;      // set true once the game starts

      this.highlight = this.makeHighlight();
      this.lastJumpPress = 0;

      this.bindInput();
    }

    makeHighlight() {
      const g = new THREE.BoxGeometry(1.002, 1.002, 1.002);
      const e = new THREE.EdgesGeometry(g);
      const m = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 });
      const lines = new THREE.LineSegments(e, m);
      lines.visible = false;
      return lines;
    }

    bindInput() {
      const canvas = this.canvas;

      canvas.addEventListener("click", () => {
        if (this.enabled && !this.locked) MC.lockPointer();
      });
      // keyboard lock (Chrome): while playing, capture system-reserved
      // shortcuts too (ctrl+W — only effective in element fullscreen).
      // Released once the player is neither locked in nor fullscreen, so
      // the browser behaves normally again after Esc.
      const syncKeyboardLock = () => {
        if (!navigator.keyboard || !navigator.keyboard.lock) return;
        if (this.locked || (document.fullscreenElement && this.enabled))
          navigator.keyboard.lock().catch(() => {});
        else
          navigator.keyboard.unlock();
      };
      document.addEventListener("pointerlockchange", () => {
        this.locked = document.pointerLockElement === canvas;
        MC.ui && MC.ui.setPaused(this.enabled && !this.locked);
        if (!this.locked) this.keys = {};
        syncKeyboardLock();
      });
      // fullscreen transitions can briefly drop the pointer lock — re-assert
      document.addEventListener("fullscreenchange", syncKeyboardLock);

      document.addEventListener("mousemove", (e) => {
        if (!this.locked) return;
        this.yaw -= e.movementX * 0.0024;
        this.pitch -= e.movementY * 0.0024;
        this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
      });

      document.addEventListener("keydown", (e) => {
        // while playing, keys belong to the game: block browser shortcuts
        // (F5 reload, ctrl+S/D/F, quick-find "/", space scroll, tab focus...)
        // until the player leaves via Esc. Typing into inputs stays normal.
        const uiOpen = MC.ui && (MC.ui.chatOpen || MC.ui.consoleOpen || MC.ui.keymenuOpen || (MC.invui && MC.invui.open));
        const typing = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
        if ((this.locked || (this.enabled && uiOpen)) && !typing) e.preventDefault();
        // with keyboard.lock active, Esc reaches us as an event: leave the game
        if (e.code === "Escape" && this.locked) {
          document.exitPointerLock();
          return;
        }
        // game-managed fullscreen — ALWAYS intercept F11: keyboard.lock can
        // only capture ctrl+W inside element fullscreen, never in the
        // browser's own F11 fullscreen
        if (e.code === "F11") {
          e.preventDefault();
          if (document.fullscreenElement) {
            document.exitFullscreen();
          } else {
            document.documentElement.requestFullscreen()
              .then(() => { if (this.enabled) MC.lockPointer(); })  // stay in game
              .catch(() => {});
          }
          return;
        }
        if (uiOpen) return;
        this.keys[e.code] = true;
        if (e.code === MC.binds.code("fly") && this.locked) {
          this.flying = !this.flying;
          this.vel.y = 0;
        }
        if (e.code.startsWith("Digit")) {
          const n = parseInt(e.code.slice(5), 10);
          if (n >= 1 && n <= 9) this.setHotbar(n - 1);
        }
        if (e.code === MC.binds.code("jump")) {
          // double-tap jump toggles flying (creative style)
          const now = performance.now();
          if (now - this.lastJumpPress < 280) { this.flying = !this.flying; this.vel.y = 0; }
          this.lastJumpPress = now;
          e.preventDefault();
        }
      });
      document.addEventListener("keyup", (e) => { this.keys[e.code] = false; });

      document.addEventListener("wheel", (e) => {
        if (!this.locked) return;
        const dir = e.deltaY > 0 ? 1 : -1;
        this.setHotbar((this.hotbarIndex + dir + 9) % 9);
      });

      document.addEventListener("mousedown", (e) => {
        if (!this.locked) return;
        if (e.button === 0) {
          MC.swingArm && MC.swingArm();   // fists swing even into thin air
          // attacks happen per click; mining starts when no mob was hit
          if (this.tryAttackMob()) return;
          this.mouseDown = 1;
        } else if (e.button === 2) {
          this.mouseDown = 2;
          this.lastAction = 0; // place immediately
        }
      });
      document.addEventListener("mouseup", () => { this.mouseDown = 0; this.mining = null; });
      document.addEventListener("contextmenu", (e) => e.preventDefault());
    }

    setHotbar(i) {
      this.hotbarIndex = i;
      this.mining = null;
      MC.ui && MC.ui.renderHotbar();
    }

    heldStack() { return MC.inv ? MC.inv.slots[this.hotbarIndex] : null; }

    heldTool() {
      const s = this.heldStack();
      if (!s) return null;
      const def = MC.items.get(s.id);
      return def && def.kind === "tool" ? { ...def, slot: this.hotbarIndex } : null;
    }

    key(action) { return !!this.keys[MC.binds.code(action)]; }

    eye() {
      const sneakDrop = this.sneaking ? 0.3 : 0;
      return new THREE.Vector3(this.pos.x, this.pos.y + C.EYE_HEIGHT - sneakDrop, this.pos.z);
    }

    lookDir() {
      return new THREE.Vector3(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      );
    }

    // Voxel DDA raycast. Returns the first solid block hit and the cell in
    // front of it (for placement), or null.
    raycast() {
      const o = this.eye(), d = this.lookDir();
      let x = Math.floor(o.x), y = Math.floor(o.y), z = Math.floor(o.z);
      const stepX = d.x > 0 ? 1 : -1, stepY = d.y > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
      const tDeltaX = Math.abs(1 / d.x), tDeltaY = Math.abs(1 / d.y), tDeltaZ = Math.abs(1 / d.z);
      let tMaxX = tDeltaX * (d.x > 0 ? (x + 1 - o.x) : (o.x - x));
      let tMaxY = tDeltaY * (d.y > 0 ? (y + 1 - o.y) : (o.y - y));
      let tMaxZ = tDeltaZ * (d.z > 0 ? (z + 1 - o.z) : (o.z - z));
      let px = x, py = y, pz = z;

      for (let i = 0; i < C.REACH * 3; i++) {
        const t = Math.min(tMaxX, tMaxY, tMaxZ);
        if (t > C.REACH) return null;
        px = x; py = y; pz = z;
        if (tMaxX <= tMaxY && tMaxX <= tMaxZ) { x += stepX; tMaxX += tDeltaX; }
        else if (tMaxY <= tMaxZ) { y += stepY; tMaxY += tDeltaY; }
        else { z += stepZ; tMaxZ += tDeltaZ; }
        const id = this.world.getBlock(x, y, z);
        const def = MC.blocks.get(id);
        if (MC.blocks.isSolid(id) || (def && def.targetable)) return { x, y, z, px, py, pz, id };
      }
      return null;
    }

    aabbCollides(px, py, pz) {
      const w = C.PLAYER_HALF_W, h = C.PLAYER_HEIGHT;
      const x0 = Math.floor(px - w), x1 = Math.floor(px + w);
      const y0 = Math.floor(py), y1 = Math.floor(py + h);
      const z0 = Math.floor(pz - w), z1 = Math.floor(pz + w);
      for (let by = y0; by <= y1; by++)
        for (let bz = z0; bz <= z1; bz++)
          for (let bx = x0; bx <= x1; bx++)
            if (MC.blocks.isSolid(this.world.getBlock(bx, by, bz))) return true;
      return false;
    }

    update(dt, now) {
      if (!this.enabled) return;
      dt = Math.min(dt, 0.05);

      const headY = this.pos.y + C.EYE_HEIGHT;
      this.inWater = this.world.isWaterAt(this.pos.x, this.pos.y + 0.4, this.pos.z);
      const headInWater = this.world.isWaterAt(this.pos.x, headY, this.pos.z);

      // --- desired horizontal movement from keys, rotated by yaw
      let fx = 0, fz = 0;
      if (this.key("forward")) fz -= 1;
      if (this.key("back")) fz += 1;
      if (this.key("left")) fx -= 1;
      if (this.key("right")) fx += 1;
      const len = Math.hypot(fx, fz) || 1;
      fx /= len; fz /= len;
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      const wishX = fx * cos + fz * sin;
      const wishZ = fz * cos - fx * sin;

      this.sneaking = this.key("sneak") && !this.flying;
      const sprint = this.key("sprint") && !this.sneaking;
      let speed = (this.flying ? C.FLY_SPEED : sprint ? C.SPRINT_SPEED : C.WALK_SPEED)
                  * (this.speedMult || 1);   // admin /speed multiplier
      if (this.sneaking) speed *= 0.35;
      if (this.inWater && !this.flying) speed *= 0.6;

      if (!this.knock) this.knock = new THREE.Vector3();
      this.vel.x = wishX * speed + this.knock.x;
      this.vel.z = wishZ * speed + this.knock.z;
      this.knock.multiplyScalar(Math.max(0, 1 - 6 * dt));

      // --- vertical
      const onLadder = !this.flying &&
        (this.world.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y + 0.4), Math.floor(this.pos.z)) === 49 ||
         this.world.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y + 1.4), Math.floor(this.pos.z)) === 49);
      if (this.flying) {
        this.vel.y = 0;
        if (this.key("jump")) this.vel.y = speed;
        if (this.key("sneak")) this.vel.y = -speed;
      } else if (onLadder) {
        // climb up while pushing forward or jumping, hold sneak to rest,
        // otherwise slide down gently
        if (this.key("forward") || this.key("jump")) this.vel.y = 3.2;
        else if (this.key("sneak")) this.vel.y = 0;
        else this.vel.y = -2;
      } else if (this.inWater) {
        this.vel.y -= C.GRAVITY * 0.3 * dt;
        this.vel.y = Math.max(this.vel.y, -3.2); // sink slowly
        if (this.key("jump")) this.vel.y = C.SWIM_UP;
      } else {
        this.vel.y -= C.GRAVITY * dt;
        if (this.key("jump") && this.onGround) {
          this.vel.y = C.JUMP_SPEED;
          this.onGround = false;
        }
      }

      // --- integrate axis by axis against the voxel grid
      this.onGround = false;
      const move = (axis, amount) => {
        if (amount === 0) return;
        const p = this.pos.clone();
        p[axis] += amount;
        if (!this.aabbCollides(p.x, p.y, p.z)) {
          this.pos[axis] = p[axis];
        } else {
          if (axis === "y") {
            if (amount < 0) this.onGround = true;
            this.vel.y = 0;
          }
          // snap flush against the obstacle
          const w = C.PLAYER_HALF_W;
          if (axis === "x")
            this.pos.x = amount > 0 ? Math.floor(this.pos.x + w + amount) - w - 0.001
                                    : Math.ceil(this.pos.x - w + amount) + w + 0.001;
          else if (axis === "z")
            this.pos.z = amount > 0 ? Math.floor(this.pos.z + w + amount) - w - 0.001
                                    : Math.ceil(this.pos.z - w + amount) + w + 0.001;
          else
            this.pos.y = amount > 0 ? Math.floor(this.pos.y + C.PLAYER_HEIGHT + amount) - C.PLAYER_HEIGHT - 0.001
                                    : Math.ceil(this.pos.y + amount) + 0.001;
          if (this.aabbCollides(this.pos.x, this.pos.y, this.pos.z)) {
            // snapping failed (e.g. inside a freshly placed block) — revert
            this.pos[axis] = p[axis] - amount;
          }
        }
      };
      const preX = this.pos.x, preZ = this.pos.z;
      move("y", this.vel.y * dt);
      move("x", this.vel.x * dt);
      move("z", this.vel.z * dt);

      // footsteps: every ~1.8 blocks walked on solid ground, voiced by the
      // block under the feet; entering water splashes
      if (this.onGround && !this.flying) {
        this.stepDist = (this.stepDist || 0) + Math.hypot(this.pos.x - preX, this.pos.z - preZ);
        if (this.stepDist >= 1.8) {
          this.stepDist = 0;
          MC.sfx.step(this.world.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y - 0.1), Math.floor(this.pos.z)));
        }
      }
      const nowInWater = this.world.isWaterAt(this.pos.x, this.pos.y + 0.4, this.pos.z);
      if (nowInWater && !this._wasInWater) MC.sfx.splash();
      this._wasInWater = nowInWater;

      if (this.pos.y < -10) { // fell out of the world somehow
        const s = this.world.spawnPoint();
        this.pos.set(s.x, s.y, s.z);
        this.vel.set(0, 0, 0);
      }

      // --- camera
      const eye = this.eye();
      this.camera.position.copy(eye);
      this.camera.rotation.set(0, 0, 0);
      this.camera.rotateY(this.yaw);
      this.camera.rotateX(this.pitch);
      MC.underwater = headInWater;

      // --- block targeting + interaction
      this.target = this.raycast();
      if (this.target) {
        this.highlight.visible = true;
        this.highlight.position.set(this.target.x + 0.5, this.target.y + 0.5, this.target.z + 0.5);
      } else {
        this.highlight.visible = false;
      }

      if (this.mouseDown === 2 && this.locked && now - this.lastAction >= C.BREAK_REPEAT_MS) {
        this.placeBlock();
        this.lastAction = now;
      }
      this.updateMining(dt);

      // hunger drains slowly; sprinting is hungry work
      const hungerBefore = Math.ceil(this.hunger);
      this.hunger = Math.max(0, this.hunger - dt * (this.key("sprint") ? 3 : 1) / 40);
      if (Math.ceil(this.hunger) !== hungerBefore) MC.ui.renderHunger();

      // starving: lose a heart every few seconds, down to 1 heart
      if (this.hunger <= 0) {
        this.starveT += dt;
        if (this.starveT >= 4) {
          this.starveT = 0;
          if (this.hp > 2) {
            this.hp -= 1;
            this.lastHurt = now;
            MC.ui.hurtFlash();
            MC.ui.renderHearts();
          }
        }
      } else {
        this.starveT = 0;
      }

      // slow health regeneration: needs food in the belly, costs some of it,
      // and pauses right after taking damage
      if (this.hp < 20 && this.hunger >= 12
          && now - this.lastHurt > 6000 && now - this.lastRegen > 4000) {
        this.hp = Math.min(20, this.hp + 1);
        this.hunger = Math.max(0, this.hunger - 0.5);
        this.lastRegen = now;
        MC.ui.renderHearts();
        MC.ui.renderHunger();
      }
    }

    // per-click melee: returns true if a mob was hit (suppresses mining)
    tryAttackMob() {
      if (!MC.mobs) return false;
      const hit = MC.mobs.raycast(this.eye(), this.lookDir(), C.REACH);
      if (!hit) return false;
      const t = this.target;
      const blockDist = t
        ? this.eye().distanceTo(new THREE.Vector3(t.x + 0.5, t.y + 0.5, t.z + 0.5)) - 0.7
        : Infinity;
      if (hit.dist >= blockDist) return false;
      const held = this.heldStack();
      MC.net.send({ t: "hit", id: hit.id, item: held ? held.id : 0 });
      MC.sfx.place();
      return true;
    }

    // mining time in seconds for a block id with the current tool, or Infinity
    breakTime(id) {
      const def = MC.blocks.get(id);
      if (!def || def.unbreakable || def.fluid) return Infinity;
      const info = MC.items.breakInfo(id);
      if (!info) return Infinity;
      if (MC.creative) return 0.12; // near-instant, regardless of tool
      const tool = this.heldTool();
      const matches = this.toolMatches(tool, info);
      let t = info.hard / (matches ? tool.speed : 1);
      if (info.needsTool && !matches) t = info.hard * 1.6; // slow, and no drop
      return t;
    }

    updateMining(dt) {
      const t = this.target;
      if (this.mouseDown !== 1 || !this.locked || !t) {
        this.mining = null;
        MC.ui.setMining(null);
        return;
      }
      if (!this.mining || this.mining.x !== t.x || this.mining.y !== t.y || this.mining.z !== t.z) {
        this.mining = { x: t.x, y: t.y, z: t.z, progress: 0 };
      }
      const time = this.breakTime(t.id);
      if (time === Infinity) {
        this.mining = null;
        MC.ui.setMining(null);
        return;
      }
      // keep swinging while mining
      const nowMs = performance.now();
      if (!this._lastSwing || nowMs - this._lastSwing > 240) {
        this._lastSwing = nowMs;
        MC.swingArm && MC.swingArm();
      }
      this.mining.progress += dt / time;
      if (this.mining.progress >= 1) {
        this.finishBreak(t);
        this.mining = null;
        MC.ui.setMining(null);
      } else {
        MC.ui.setMining(this.mining.progress);
      }
    }

    toolMatches(tool, info) {
      return !!(tool && info.tool && tool.class === info.tool
        && (!info.minTier || tool.tier >= info.minTier));
    }

    finishBreak(t) {
      const info = MC.items.breakInfo(t.id);
      const tool = this.heldTool();
      const matches = this.toolMatches(tool, info);

      this.world.setBlock(t.x, t.y, t.z, 0);
      MC.net && MC.net.sendBlock(t.x, t.y, t.z, 0);
      // doors come apart as a whole
      if (t.id >= 26 && t.id <= 29) {
        const otherY = (t.id === 27 || t.id === 29) ? t.y - 1 : t.y + 1;
        this.world.setBlock(t.x, otherY, t.z, 0);
        MC.net && MC.net.sendBlock(t.x, otherY, t.z, 0);
      }
      // beds break as a whole (find the other half among the neighbours)
      if (t.id === 38 || t.id === 40) {
        const otherId = t.id === 38 ? 40 : 38;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
          if (this.world.getBlock(t.x + dx, t.y, t.z + dz) === otherId) {
            this.world.setBlock(t.x + dx, t.y, t.z + dz, 0);
            MC.net && MC.net.sendBlock(t.x + dx, t.y, t.z + dz, 0);
            break;
          }
      }
      MC.sfx.break();

      if (MC.creative) return; // no drops, no tool wear (E-menu has the palette)

      // drops go straight into the inventory
      const drop = info.needsTool && !matches ? null : info.drops;
      if (drop !== null && drop !== undefined) {
        const left = MC.inv.add(drop, 1);
        if (left > 0) MC.ui.addChat(null, "Inventory full — item lost!", true);
      }

      // tool durability (any mining tool wears when breaking blocks)
      if (tool && tool.class !== "lighter") {
        const s = MC.inv.slots[tool.slot];
        if (s && s.dur !== undefined) {
          s.dur -= 1;
          if (s.dur <= 0) {
            MC.inv.slots[tool.slot] = null;
            MC.ui.addChat(null, `Your ${MC.items.name(s.id)} broke!`, true);
          }
          MC.inv.changed();
        }
      }
    }

    hurt(dmg, fromPos) {
      if (MC.creative) return; // server filters too; guard against stragglers
      this.hp -= dmg;
      this.lastHurt = performance.now();
      MC.sfx.hurt();
      MC.ui.hurtFlash();
      if (fromPos) {
        const away = new THREE.Vector3(this.pos.x - fromPos[0], 0, this.pos.z - fromPos[1]);
        if (away.lengthSq() > 0.001) {
          away.normalize().multiplyScalar(7);
          if (!this.knock) this.knock = new THREE.Vector3();
          this.knock.add(away);
          if (this.onGround) this.vel.y = 5;
        }
      }
      if (this.hp <= 0) {
        const s = MC.spawn || this.world.spawnPoint();
        this.pos.set(s.x, s.y, s.z);
        this.vel.set(0, 0, 0);
        this.hp = 20;
        this.hunger = 20;
        MC.ui.renderHunger();
        MC.ui.addChat(null, MC.spawn ? "You died! Respawned at your bed." : "You died! Respawned at spawn.", true);
      }
      MC.ui.renderHearts();
    }

    placeBlock() {
      const t = this.target;
      const held = this.heldStack();
      const def = held && MC.items.get(held.id);

      // interactive blocks first: right click toggles doors/trapdoors, chests
      if (t && this.interact(t)) { MC.swingArm && MC.swingArm(); return; }

      // eating needs no block target — works while looking anywhere
      if (held && def && def.kind === "food") {
        if (this.hp >= 20 && this.hunger >= 20) {
          MC.ui.addChat(null, "You are already full.", true);
          return;
        }
        this.hp = Math.min(20, this.hp + (def.heal || 0));
        this.hunger = Math.min(20, this.hunger + (def.food || 0));
        MC.inv.consumeSlot(this.hotbarIndex, 1);
        MC.ui.renderHearts();
        MC.ui.renderHunger();
        MC.swingArm && MC.swingArm();
        MC.sfx.eat();
        return;
      }

      if (!t) return;
      if (def && def.class === "lighter") {
        if (!MC.fire.ignite(t.px, t.py, t.pz)) return;
        if (!MC.creative && held.dur !== undefined) {
          held.dur -= 1;
          if (held.dur <= 0) {
            MC.inv.slots[this.hotbarIndex] = null;
            MC.ui.addChat(null, "Your Lighter broke!", true);
          }
          MC.inv.changed();
        }
        return;
      }

      if (!held || !MC.items.isBlock(held.id)) return;
      const { px, py, pz } = t;
      if (MC.blocks.isSolid(this.world.getBlock(px, py, pz))) return;
      // don't place a block intersecting yourself
      const w = C.PLAYER_HALF_W;
      const overlapX = px + 1 > this.pos.x - w && px < this.pos.x + w;
      const overlapZ = pz + 1 > this.pos.z - w && pz < this.pos.z + w;
      const overlapY = py + 1 > this.pos.y && py < this.pos.y + C.PLAYER_HEIGHT;
      if (overlapX && overlapY && overlapZ) return;

      const put = (x, y, z, id) => {
        this.world.setBlock(x, y, z, id);
        MC.net && MC.net.sendBlock(x, y, z, id);
      };
      if (held.id === 26) {
        // doors are two blocks tall
        if (py + 1 >= MC.CFG.HEIGHT || MC.blocks.isSolid(this.world.getBlock(px, py + 1, pz))) return;
        put(px, py, pz, 26);
        put(px, py + 1, pz, 27);
      } else if (held.id === 38) {
        // beds are two blocks long: head extends away from the player
        const dx = -Math.sin(this.yaw), dz = -Math.cos(this.yaw);
        const hx = px + (Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) : 0);
        const hz = pz + (Math.abs(dx) > Math.abs(dz) ? 0 : Math.sign(dz));
        if (MC.blocks.isSolid(this.world.getBlock(hx, py, hz))) return;
        put(px, py, pz, 38);
        put(hx, py, hz, 40);
      } else if (held.id === 34) {
        // roof slopes: high edge points away from the player
        const dx = -Math.sin(this.yaw), dz = -Math.cos(this.yaw);
        const variant = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : (dz > 0 ? 2 : 0);
        put(px, py, pz, 34 + variant);
      } else {
        put(px, py, pz, held.id);
      }
      if (!MC.creative) MC.inv.consumeSlot(this.hotbarIndex, 1); // creative builds for free
      MC.swingArm && MC.swingArm();
      MC.sfx.place();
    }

    // Right-click interaction with functional blocks. Returns true if handled.
    interact(t) {
      const id = t.id;
      const send = (x, y, z, bid) => {
        this.world.setBlock(x, y, z, bid);
        MC.net && MC.net.sendBlock(x, y, z, bid);
      };
      if (id >= 26 && id <= 29) {            // door: toggle both halves
        const bottomY = (id === 27 || id === 29) ? t.y - 1 : t.y;
        const open = id === 28 || id === 29;
        send(t.x, bottomY, t.z, open ? 26 : 28);
        send(t.x, bottomY + 1, t.z, open ? 27 : 29);
        MC.sfx.door(!open);
        return true;
      }
      if (id === 30 || id === 31) {          // trapdoor
        send(t.x, t.y, t.z, id === 30 ? 31 : 30);
        MC.sfx.door(id === 30);
        return true;
      }
      if (id === 33) {                       // chest
        MC.invui.openChest(t.x, t.y, t.z);
        MC.sfx.chest(true);
        return true;
      }
      if (id === 38 || id === 40) {          // bed: set spawn + sleep at night
        MC.net.send({ t: "sleep", x: t.x, y: t.y, z: t.z });
        MC.sfx.sleep();
        const tod = MC.timeOfDay();
        if (tod > 0.5 && tod < 0.995) {
          MC.net.send({ t: "cmd", text: "/time sunrise" });
          MC.ui.addChat(null, "You sleep... and wake at dawn.", true);
        }
        return true;
      }
      return false;
    }
  }

  MC.Player = Player;
})();
