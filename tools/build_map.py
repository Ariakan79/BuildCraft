#!/usr/bin/env python3
"""
Build a real-world heightmap for BuildCraft from DGM GeoTIFF tiles
(e.g. NRW open data: opengeodata.nrw.de, dgm1_tiff, EPSG:25832, 1 m raster).

Usage:
    server/.venv/bin/python tools/build_map.py /path/to/dgm1_32_*.tif

Requires: pip install tifffile imagecodecs numpy (into server/.venv).

Output: server/data/map.bin (uint8 block heights, row-major z*w+x) and
server/data/map.json (meta). When both exist, client and server replace the
noise-based heightAt with lookups into this shared raster — the world becomes
the real terrain. Delete both files to return to seed-based generation.

Scaling: 4 m per block horizontally and vertically (true proportions).
The 2nd height percentile (e.g. a lake surface) is mapped to block 20,
two below the engine's water level of 22 — so real lakes become water.
"""

import json
import re
import sys
from pathlib import Path

import numpy as np
import tifffile

DOWNSAMPLE = 4          # 4x4 m -> 1 block
SEA_BLOCK = 20          # block height assigned to the lowest terrain (p2)
BLOCK_MIN, BLOCK_MAX = 2, 88
OUT_DIR = Path(__file__).resolve().parent.parent / "server" / "data"

TILE_RE = re.compile(r"dgm1_32_(\d+)_(\d+)_1_")


def main(paths):
    tiles = {}
    for p in map(Path, paths):
        m = TILE_RE.search(p.name)
        if not m:
            print(f"skip (no tile coords in name): {p.name}")
            continue
        e, n = int(m.group(1)), int(m.group(2))
        tiles[(e, n)] = p
    if not tiles:
        sys.exit("no tiles")

    es = sorted({e for e, _ in tiles})
    ns = sorted({n for _, n in tiles})
    km = 1000 // DOWNSAMPLE                     # blocks per tile edge
    w, h = len(es) * km, len(ns) * km
    grid = np.full((h, w), np.nan, dtype=np.float32)

    for (e, n), p in tiles.items():
        a = tifffile.imread(p).astype(np.float32)
        a[a < -1000] = np.nan                   # nodata guard
        # mean-downsample 1000x1000 -> km x km
        a = a[:1000, :1000].reshape(km, DOWNSAMPLE, km, DOWNSAMPLE).mean(axis=(1, 3))
        gx = es.index(e) * km
        gz = (len(ns) - 1 - ns.index(n)) * km   # north at the top (row 0)
        grid[gz:gz + km, gx:gx + km] = a
        print(f"tile E{e} N{n} -> grid ({gx},{gz})")

    vmin = float(np.nanpercentile(grid, 2))
    blocks = np.round(SEA_BLOCK + (grid - vmin) / DOWNSAMPLE)
    blocks = np.clip(np.nan_to_num(blocks, nan=12), BLOCK_MIN, BLOCK_MAX).astype(np.uint8)

    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / "map.bin").write_bytes(blocks.tobytes())
    meta = {"w": w, "h": h, "ox": -(w // 2), "oz": -(h // 2)}
    (OUT_DIR / "map.json").write_text(json.dumps(meta))
    print(f"map: {w}x{h} blocks, base elevation {vmin:.1f} m -> block {SEA_BLOCK}")
    print(f"block heights: min {blocks.min()}, max {blocks.max()}")
    print(f"wrote {OUT_DIR / 'map.bin'} ({blocks.nbytes} bytes) and map.json")


if __name__ == "__main__":
    main(sys.argv[1:])
