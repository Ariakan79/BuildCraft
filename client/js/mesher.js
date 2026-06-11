// Chunk meshing: culled faces, per-vertex ambient occlusion, two passes
// (solid + alpha-tested cutouts in one geometry, blended water in another).
(function () {
  const { CHUNK, HEIGHT } = MC.CFG;
  const B = MC.blocks;

  // Faces: normal, 4 corners (CCW from outside), face index into tex[] table.
  // Corner order matches uv order (u0v0, u1v0, u1v1, u0v1).
  const FACES = [
    { n: [1, 0, 0],  v: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], t: 0 }, // +x
    { n: [-1, 0, 0], v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], t: 1 }, // -x
    { n: [0, 1, 0],  v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], t: 2 }, // top
    { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], t: 3 }, // bottom
    { n: [0, 0, 1],  v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], t: 4 }, // +z
    { n: [0, 0, -1], v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], t: 5 }, // -z
  ];
  // Minecraft-style directional shading per face (x sides, top, bottom, z sides).
  const FACE_LIGHT = [0.8, 0.8, 1.0, 0.55, 0.7, 0.7];
  const AO_LEVELS = [0.55, 0.7, 0.85, 1.0];

  const solidMat = new THREE.MeshLambertMaterial({
    map: B.texture, vertexColors: true, alphaTest: 0.4,
  });
  const waterMat = new THREE.MeshLambertMaterial({
    map: B.texture, vertexColors: true, transparent: true,
    depthWrite: false, side: THREE.DoubleSide,
  });

  // Baked torch light rides in the "tl" vertex attribute and is added as
  // emissive light on the raw texel — independent of ambient/sun, so caves
  // are genuinely lit around torches even at night.
  function torchEmissivePatch(shader) {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "attribute float tl;\nvarying float vTl;\n#include <common>")
      .replace("#include <begin_vertex>", "vTl = tl;\n#include <begin_vertex>");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "varying float vTl;\n#include <common>")
      .replace("#include <map_fragment>", "#include <map_fragment>\n\tvec3 mc2Texel = diffuseColor.rgb;")
      .replace("gl_FragColor = vec4( outgoingLight, diffuseColor.a );",
               "outgoingLight += vTl * vec3(1.0, 0.82, 0.55) * mc2Texel;\n\tgl_FragColor = vec4( outgoingLight, diffuseColor.a );");
  }
  solidMat.onBeforeCompile = torchEmissivePatch;
  waterMat.onBeforeCompile = torchEmissivePatch;

  function occludes(id) {
    const d = B.get(id);
    return !!(d && d.solid);
  }

  // Which side an open door/trapdoor folds against: double doors swing away
  // from their partner door, otherwise against the first solid neighbour
  // (the frame). Derived from world data only, so identical on every client.
  const PANEL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];   // +x, -x, +z, -z
  function panelSide(world, wx, wy, wz, id) {
    const baseY = (id === 27 || id === 29) ? wy - 1 : wy;   // door tops follow their bottom half
    if (id === 28 || id === 29) {
      for (let i = 0; i < 4; i++) {
        const nb = world.getBlock(wx + PANEL_DIRS[i][0], baseY, wz + PANEL_DIRS[i][1]);
        if (nb >= 26 && nb <= 29) return i ^ 1;   // opposite side: swing outward
      }
    }
    for (let i = 0; i < 4; i++) {
      const nb = world.getBlock(wx + PANEL_DIRS[i][0], baseY, wz + PANEL_DIRS[i][1]);
      if (B.isSolid(nb) && !(nb >= 26 && nb <= 29)) return i;
    }
    return 1;
  }

  // axis-aligned sub-box with all six faces (door/trapdoor panels)
  function pushBox(bucket, uvr, lx, y, lz, X0, X1, Y0, Y1, Z0, Z1, lightMul = 1, tlv = 0) {
    const quads = [
      [[X1, Y0, Z1], [X1, Y0, Z0], [X1, Y1, Z0], [X1, Y1, Z1], 0.8],
      [[X0, Y0, Z0], [X0, Y0, Z1], [X0, Y1, Z1], [X0, Y1, Z0], 0.8],
      [[X0, Y1, Z1], [X1, Y1, Z1], [X1, Y1, Z0], [X0, Y1, Z0], 1.0],
      [[X0, Y0, Z0], [X1, Y0, Z0], [X1, Y0, Z1], [X0, Y0, Z1], 0.55],
      [[X0, Y0, Z1], [X1, Y0, Z1], [X1, Y1, Z1], [X0, Y1, Z1], 0.7],
      [[X1, Y0, Z0], [X0, Y0, Z0], [X0, Y1, Z0], [X1, Y1, Z0], 0.7],
    ];
    const us = [[uvr.u0, uvr.v0], [uvr.u1, uvr.v0], [uvr.u1, uvr.v1], [uvr.u0, uvr.v1]];
    for (const q of quads) {
      const base = bucket.pos.length / 3;
      for (let i = 0; i < 4; i++) {
        bucket.pos.push(lx + q[i][0], y + q[i][1], lz + q[i][2]);
        bucket.uv.push(us[i][0], us[i][1]);
        bucket.col.push(q[4] * lightMul, q[4] * lightMul, q[4] * lightMul);
        bucket.tl.push(tlv);
      }
      bucket.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  // AO for one face vertex. p = block cell, n = face normal,
  // corner = vertex position (0|1 per axis) used to pick the sample side.
  function vertexAO(world, p, n, corner) {
    const axisN = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
    const a1 = axisN === 0 ? 1 : 0;
    const a2 = axisN === 2 ? 1 : 2;
    const base = [p[0] + n[0], p[1] + n[1], p[2] + n[2]];
    const s1 = corner[a1] === 1 ? 1 : -1;
    const s2 = corner[a2] === 1 ? 1 : -1;

    const cell = (da1, da2) => {
      const c = base.slice();
      c[a1] += da1; c[a2] += da2;
      return occludes(world.getBlock(c[0], c[1], c[2])) ? 1 : 0;
    };
    const side1 = cell(s1, 0), side2 = cell(0, s2);
    if (side1 && side2) return 0;
    return 3 - (side1 + side2 + cell(s1, s2));
  }

  function buildChunkMesh(world, cx, cz) {
    const data = world.ensureChunk(cx, cz);
    const x0 = cx * CHUNK, z0 = cz * CHUNK;

    // sky light: cells with no solid block above are lit by the sky; caves
    // and roofed interiors fall to a dim factor so torches actually matter.
    // cached per column for the duration of this mesh build
    const skyTop = new Map();
    const topSolidY = (wx, wz) => {
      const k = wx + "," + wz;
      let v = skyTop.get(k);
      if (v === undefined) {
        v = 0;
        for (let yy = HEIGHT - 1; yy >= 0; yy--)
          if (B.isSolid(world.getBlock(wx, yy, wz))) { v = yy; break; }
        skyTop.set(k, v);
      }
      return v;
    };
    const SKY_DIM = 0.35;
    const skyFactor = (wx, wy, wz) => (wy > topSolidY(wx, wz) ? 1 : SKY_DIM);

    // torch/fire light is baked into the vertex colors as MAX with the sky
    // light (so it actually illuminates dark caves — point lights only add
    // flicker on top). Sources: torch (39) and fire (19) edits near the chunk.
    const TORCH_R = 9;
    const torches = [];
    for (const [k, id] of world.edits) {
      if (id !== 39 && id !== 19) continue;
      const [tx, ty, tz] = k.split(",").map(Number);
      if (tx >= x0 - TORCH_R - 1 && tx < x0 + CHUNK + TORCH_R + 1 &&
          tz >= z0 - TORCH_R - 1 && tz < z0 + CHUNK + TORCH_R + 1)
        torches.push([tx + 0.5, ty + 0.5, tz + 0.5]);
    }
    // light through walls is heavily dampened (simple voxel line-of-sight)
    const occluded = (x0, y0, z0, s) => {
      const dx = s[0] - x0, dy = s[1] - y0, dz = s[2] - z0;
      const steps = Math.ceil(Math.sqrt(dx * dx + dy * dy + dz * dz));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (B.isSolid(world.getBlock(Math.floor(x0 + dx * t),
                                     Math.floor(y0 + dy * t),
                                     Math.floor(z0 + dz * t))))
          return true;
      }
      return false;
    };
    const torchAt = (wx, wy, wz) => {
      let t = 0;
      for (const s of torches) {
        const cx2 = wx + 0.5, cy2 = wy + 0.5, cz2 = wz + 0.5;
        const dx = cx2 - s[0], dy = cy2 - s[1], dz = cz2 - s[2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d >= TORCH_R) continue;
        let v = 1 - d / TORCH_R;
        if (occluded(cx2, cy2, cz2, s)) v *= 0.2;
        t = Math.max(t, v);
      }
      return t;
    };

    const out = {
      solid: { pos: [], uv: [], col: [], tl: [], idx: [] },
      water: { pos: [], uv: [], col: [], tl: [], idx: [] },
    };

    for (let y = 0; y < HEIGHT; y++) {
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          const id = data[lx + lz * CHUNK + y * CHUNK * CHUNK];
          if (id === 0) continue;
          const def = B.get(id);
          const wx = x0 + lx, wz = z0 + lz;

          if (def.panel) {
            const side = panelSide(world, wx, y, wz, id);
            const t = 0.1;   // leaf thickness
            // closed (mid): thin leaf centered across the opening, spanning
            // the axis of the frame; open: leaf flat against a side wall
            const dims = def.mid
              ? (side < 2 ? [0, 1, 0.5 - t / 2, 0.5 + t / 2] : [0.5 - t / 2, 0.5 + t / 2, 0, 1])
              : side === 0 ? [1 - t, 1, 0, 1] : side === 1 ? [0, t, 0, 1]
              : side === 2 ? [0, 1, 1 - t, 1] : [0, 1, 0, t];
            pushBox(out.solid, B.tileUV(def.tex[0]), lx, y, lz,
                    dims[0], dims[1], 0, 1, dims[2], dims[3],
                    skyFactor(wx, y, wz), torchAt(wx, y, wz));
            continue;
          }

          if (def.slope !== undefined) {
            // roof wedge: full quad on the high side, sloped top, two
            // triangular flanks. def.slope rotates the high edge N/E/S/W.
            const d = def.slope;
            const rot = (px, pz) =>
              d === 0 ? [px, pz] : d === 1 ? [1 - pz, px] : d === 2 ? [1 - px, 1 - pz] : [pz, 1 - px];
            const uvr = B.tileUV(def.tex[0]);
            const bucket = out.solid;
            const A = [0, 0, 0], Bv = [1, 0, 0], Cv = [1, 0, 1], D = [0, 0, 1], E = [0, 1, 0], F = [1, 1, 0];
            const faces = [
              { v: [D, Cv, F, E], light: 0.95 },   // sloped top
              { v: [Bv, A, E, F], light: 0.7 },    // high back wall
              { v: [A, Bv, Cv, D], light: 0.55 },  // bottom
              { v: [A, D, E], light: 0.8 },        // flanks
              { v: [Bv, F, Cv], light: 0.8 },
            ];
            const us = [[uvr.u0, uvr.v0], [uvr.u1, uvr.v0], [uvr.u1, uvr.v1], [uvr.u0, uvr.v1]];
            const slopeSky = skyFactor(wx, y + 1, wz);
            const slopeTl = torchAt(wx, y + 1, wz);
            for (const face of faces) {
              const base = bucket.pos.length / 3;
              face.v.forEach((vv, i) => {
                const [rx, rz] = rot(vv[0], vv[2]);
                bucket.pos.push(lx + rx, y + vv[1], lz + rz);
                bucket.uv.push(us[i][0], us[i][1]);
                const lt = face.light * slopeSky;
                bucket.col.push(lt, lt, lt);
                bucket.tl.push(slopeTl);
              });
              if (face.v.length === 4)
                bucket.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
              else
                bucket.idx.push(base, base + 1, base + 2);
            }
            continue;
          }

          if (def.cross) {
            // plants: two crossed upright quads, indexed with both windings
            // so they are visible from every side without a DoubleSide material
            const uvr = B.tileUV(def.tex[0]);
            const bucket = out.solid;
            // torches glow on their own; other sprites follow the cell light
            const crossLt = 0.95 * (id === 39 ? 1 : skyFactor(wx, y, wz));
            const crossTl = id === 39 ? 1 : torchAt(wx, y, wz);
            for (const [ax, az, bx, bz] of [[0.14, 0.14, 0.86, 0.86], [0.86, 0.14, 0.14, 0.86]])
              for (const flip of [false, true]) {   // own vertices per side -> clean normals
                const base = bucket.pos.length / 3;
                bucket.pos.push(lx + ax, y, lz + az,  lx + bx, y, lz + bz,
                                lx + bx, y + 1, lz + bz,  lx + ax, y + 1, lz + az);
                bucket.uv.push(uvr.u0, uvr.v0, uvr.u1, uvr.v0, uvr.u1, uvr.v1, uvr.u0, uvr.v1);
                for (let i = 0; i < 4; i++) {
                  bucket.col.push(crossLt, crossLt, crossLt);
                  bucket.tl.push(crossTl);
                }
                if (flip) bucket.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
                else bucket.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
              }
            continue;
          }

          for (let f = 0; f < 6; f++) {
            const face = FACES[f];
            const nb = world.getBlock(wx + face.n[0], y + face.n[1], wz + face.n[2]);

            let draw;
            const nbDef = B.get(nb);
            if (def.fluid) draw = !nbDef || (!nbDef.opaque && !nbDef.fluid);
            else if (def.cutout) draw = !B.isOpaque(nb) && nb !== id;
            else draw = !B.isOpaque(nb) && !(B.get(nb) && B.get(nb).cutout && nb === id);
            if (!draw) continue;

            const bucket = def.fluid ? out.water : out.solid;
            const uvr = B.tileUV(def.tex[face.t]);
            const uvs = [[uvr.u0, uvr.v0], [uvr.u1, uvr.v0], [uvr.u1, uvr.v1], [uvr.u0, uvr.v1]];
            const light = FACE_LIGHT[f] * skyFactor(wx + face.n[0], y + face.n[1], wz + face.n[2]);
            const tlv = torchAt(wx + face.n[0], y + face.n[1], wz + face.n[2]);
            const baseIndex = bucket.pos.length / 3;
            const ao = [0, 0, 0, 0];

            for (let i = 0; i < 4; i++) {
              const c = face.v[i];
              // minY/maxY squeeze the block vertically (trapdoor plate, bed)
              const by0 = def.minY || 0, by1 = def.maxY !== undefined ? def.maxY : 1;
              let vy = y + by0 + c[1] * (by1 - by0);
              // open water surfaces sit at the block's level height (surf)
              if (def.fluid && c[1] === 1 && face.n[1] >= 0) {
                const above = B.get(world.getBlock(wx, y + 1, wz));
                if (!above || !above.fluid) vy -= 1 - (def.surf !== undefined ? def.surf : 0.88);
              }
              bucket.pos.push(lx + c[0], vy, lz + c[2]);
              bucket.uv.push(uvs[i][0], uvs[i][1]);
              let bright = light;
              if (!def.fluid) {
                ao[i] = vertexAO(world, [wx, y, wz], face.n, c);
                bright *= AO_LEVELS[ao[i]];
              }
              bucket.col.push(bright, bright, bright);
              bucket.tl.push(tlv);
            }

            // flip the quad diagonal when AO is anisotropic
            if (ao[0] + ao[2] > ao[1] + ao[3])
              bucket.idx.push(baseIndex, baseIndex + 1, baseIndex + 2,
                              baseIndex, baseIndex + 2, baseIndex + 3);
            else
              bucket.idx.push(baseIndex + 1, baseIndex + 2, baseIndex + 3,
                              baseIndex + 1, baseIndex + 3, baseIndex);
          }
        }
      }
    }

    const group = new THREE.Group();
    group.position.set(x0, 0, z0);
    for (const [name, mat] of [["solid", solidMat], ["water", waterMat]]) {
      const b = out[name];
      if (b.idx.length === 0) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
      g.setAttribute("tl", new THREE.Float32BufferAttribute(b.tl, 1));
      g.setIndex(b.idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = name === "solid";   // water receives but never casts
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    group.updateMatrixWorld(true);
    return group;
  }

  function disposeChunkMesh(group) {
    for (const child of group.children) child.geometry.dispose();
  }

  MC.mesher = { buildChunkMesh, disposeChunkMesh };
})();
