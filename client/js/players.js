// Remote players: blocky avatars with name tags, interpolated movement.
(function () {
  function nameSprite(name) {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    ctx.font = "bold 28px sans-serif";
    const w = Math.ceil(ctx.measureText(name).width) + 20;
    c.width = w; c.height = 40;
    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.fillRect(0, 0, w, 40);
    ctx.font = "bold 28px sans-serif";
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, w / 2, 21);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(w / 40 * 0.5, 0.5, 1);
    sprite.position.y = 2.25;
    return sprite;
  }

  function avatar(id, name) {
    // per-player color from id hash
    const hue = (MC.noise.hash2(7, id, 13) * 360) | 0;
    const skin = new THREE.Color(`hsl(${hue}, 55%, 55%)`);
    const dark = skin.clone().multiplyScalar(0.7);
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshLambertMaterial({ color: 0xd8a987 })
    );
    head.position.y = 1.55;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.75, 0.28),
      new THREE.MeshLambertMaterial({ color: skin })
    );
    body.position.y = 0.93;
    const legs = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.56, 0.26),
      new THREE.MeshLambertMaterial({ color: dark })
    );
    legs.position.y = 0.28;

    const g = new THREE.Group();
    head.castShadow = body.castShadow = legs.castShadow = true;
    g.add(head, body, legs, nameSprite(name));
    g.userData.head = head;
    return g;
  }

  class RemotePlayers {
    constructor(scene) {
      this.scene = scene;
      this.map = new Map(); // id -> {group, target:{p,yaw,pitch}, name}
    }

    add(p) {
      if (this.map.has(p.id)) this.remove(p.id);
      const group = avatar(p.id, p.name);
      group.position.set(p.p[0], p.p[1], p.p[2]);
      this.scene.add(group);
      this.map.set(p.id, {
        group, name: p.name,
        target: { p: new THREE.Vector3(p.p[0], p.p[1], p.p[2]), yaw: p.r ? p.r[0] : 0, pitch: p.r ? p.r[1] : 0 },
      });
    }

    remove(id) {
      const e = this.map.get(id);
      if (!e) return;
      this.scene.remove(e.group);
      e.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      this.map.delete(id);
    }

    updateState(p) {
      const e = this.map.get(p.id);
      if (!e) return;
      e.target.p.set(p.p[0], p.p[1], p.p[2]);
      e.target.yaw = p.r[0];
      e.target.pitch = p.r[1];
    }

    update(dt) {
      const k = Math.min(1, dt * 12); // smoothing factor
      for (const e of this.map.values()) {
        e.group.position.lerp(e.target.p, k);
        // shortest-path yaw interpolation
        let dy = e.target.yaw - e.group.rotation.y;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        e.group.rotation.y += dy * k;
        e.group.userData.head.rotation.x = -(e.target.pitch || 0) * 0.8;
      }
    }

    count() { return this.map.size; }
  }

  MC.RemotePlayers = RemotePlayers;
})();
