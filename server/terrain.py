"""
Python port of the client's deterministic terrain functions (client/js/noise.js
and world.js heightAt). Must stay bit-compatible: mobs are simulated on this
heightmap and must walk on the same ground the clients render.

JS Math.imul / >>> semantics are reproduced with uint32 masking.
"""

import math

M32 = 0xFFFFFFFF
WATER_LEVEL = 22
HEIGHT = 96

# solid block ids — excludes air 0, water 10/18/20-23, fire 19, flowers 24/25,
# open doors/trapdoors 28/29/31; see client blocks.js
SOLID_IDS = {1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17,
             26, 27, 30, 32, 33, 34, 35, 36, 37, 38, 40, 41, 42, 43}


def _hash2(seed: int, x: int, y: int) -> float:
    h = (seed ^ ((x * 374761393) & M32) ^ ((y * 668265263) & M32)) & M32
    h = ((h ^ (h >> 13)) * 1274126177) & M32
    h ^= h >> 16
    return h / 4294967296


def _smooth(t: float) -> float:
    return t * t * (3 - 2 * t)


def _value_noise2(seed: int, x: float, y: float) -> float:
    xi, yi = math.floor(x), math.floor(y)
    u, v = _smooth(x - xi), _smooth(y - yi)
    a = _hash2(seed, xi, yi)
    b = _hash2(seed, xi + 1, yi)
    c = _hash2(seed, xi, yi + 1)
    d = _hash2(seed, xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v


def _fbm2(seed: int, x: float, y: float, octaves: int) -> float:
    amp, freq, total, norm = 0.5, 1.0, 0.0, 0.0
    for i in range(octaves):
        total += amp * _value_noise2(seed + i * 1013, x * freq, y * freq)
        norm += amp
        amp *= 0.5
        freq *= 2
    return total / norm


class Terrain:
    def __init__(self, seed: int):
        self.seed = seed
        self._heights: dict[tuple[int, int], int] = {}

    def height_at(self, x: int, z: int) -> int:
        key = (x, z)
        h = self._heights.get(key)
        if h is None:
            s = self.seed
            continent = _fbm2(s, x * 0.0015, z * 0.0015, 3)
            erosion = _fbm2(s + 3163, x * 0.004, z * 0.004, 3)
            hills = _fbm2(s + 7777, x * 0.02, z * 0.02, 4)
            ridge = 1 - abs(_fbm2(s + 555, x * 0.007, z * 0.007, 4) * 2 - 1)
            ridge = ridge * ridge * ridge
            mfac = max(0.0, min(1.0, (erosion - 0.42) * 4))
            mfac = mfac * mfac * (3 - 2 * mfac)
            h = 20 + (continent - 0.5) * 70 + hills * 12 + ridge * mfac * 58
            cliff = _fbm2(s + 4099, x * 0.005, z * 0.005, 3)
            cf = max(0.0, min(1.0, (cliff - 0.54) / 0.03))
            cf = cf * cf * (3 - 2 * cf)
            h += cf * (8 + mfac * 10) * max(0.0, min(1.0, (h - 25) / 10))
            rv = abs(_fbm2(s + 9001, x * 0.003, z * 0.003, 2) * 2 - 1)
            if rv < 0.085:
                t = 1 - rv / 0.085
                t = t * t * (3 - 2 * t)
                vfloor = WATER_LEVEL - 3
                if h > vfloor:
                    h = h - (h - vfloor) * t * 0.9
            h = max(2, min(HEIGHT - 6, math.floor(h)))
            self._heights[key] = h
            if len(self._heights) > 200_000:   # bound the cache
                self._heights.clear()
        return h

    def biome_at(self, x: int, z: int) -> str:
        """Bit-exact mirror of client world.js biomeAt (temperature+moisture)."""
        t = _fbm2(self.seed + 1717, x * 0.0035, z * 0.0035, 2)
        m = _fbm2(self.seed + 2929, x * 0.0035, z * 0.0035, 2)
        if t < 0.42:
            return "taiga"
        if t > 0.56:
            if m < 0.43:
                return "desert"
            if m < 0.58:
                return "savanna"
            return "jungle"
        return "meadow" if m < 0.51 else "forest"

    _TREE_DENSITY = {"forest": 0.022, "jungle": 0.035, "taiga": 0.018,
                     "meadow": 0.0015, "savanna": 0.003, "desert": 0.0}

    def tree_at(self, x: int, z: int) -> int:
        """Bit-exact mirror of client world.js treeAt: trunk height or 0.
        Lets the server know where tree trunks stand (monkeys climb them)."""
        h = self.height_at(x, z)
        if h <= WATER_LEVEL + 1 or h >= HEIGHT - 14:
            return 0
        density = self._TREE_DENSITY[self.biome_at(x, z)]
        if not density:
            return 0
        v = _hash2(self.seed + 999, x, z)
        if v < 1 - density:
            return 0
        for dx in range(-2, 3):
            for dz in range(-2, 3):
                if dx == 0 and dz == 0:
                    continue
                if _hash2(self.seed + 999, x + dx, z + dz) >= v:
                    return 0
        r = _hash2(self.seed + 4242, x, z)
        biome = self.biome_at(x, z)
        if biome == "jungle":
            return 8 + math.floor(r * 5)
        if biome == "taiga":
            return 6 + math.floor(r * 4)
        if biome == "savanna":
            return 4 + math.floor(r * 2)
        return 5 + math.floor(r * 4)

    def is_solid(self, edits: dict, x: int, y: int, z: int) -> bool:
        """Terrain + player edits; trees are ignored (mobs may clip trunks)."""
        if y < 1:
            return True
        if y >= HEIGHT:
            return False
        edit = edits.get(f"{x},{y},{z}")
        if edit is not None:
            return edit in SOLID_IDS
        return y <= self.height_at(x, z)

    def ground_at(self, edits: dict, x: float, z: float, y_hint: float) -> float:
        """Y of the surface a mob stands on, searching near y_hint."""
        bx, bz = math.floor(x), math.floor(z)
        start = min(HEIGHT - 1, int(y_hint) + 3)
        for y in range(start, max(0, start - 10), -1):
            if self.is_solid(edits, bx, y, bz):
                return y + 1
        return self.height_at(bx, bz) + 1
