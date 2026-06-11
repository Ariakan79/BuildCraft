// Deterministic seeded noise. Every client must produce identical terrain
// from the seed the server hands out, so only integer-hash based noise here.
(function () {
  // 2D integer hash -> [0, 1)
  function hash2(seed, x, y) {
    let h = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function smooth(t) { return t * t * (3 - 2 * t); }

  // Value noise on an integer lattice, bilinear with smoothstep.
  function valueNoise2(seed, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = smooth(xf), v = smooth(yf);
    const a = hash2(seed, xi, yi);
    const b = hash2(seed, xi + 1, yi);
    const c = hash2(seed, xi, yi + 1);
    const d = hash2(seed, xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  // Fractal brownian motion, output in [0, 1].
  function fbm2(seed, x, y, octaves) {
    let amp = 0.5, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * valueNoise2(seed + i * 1013, x * freq, y * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  MC.noise = { hash2, valueNoise2, fbm2 };
})();
