#!/usr/bin/env python3
"""
Build a land-use / building overlay for a real-world BuildCraft map from the
NRW ALKIS WFS (wfs_nw_alkis_vereinfacht, Datenlizenz DL-DE Zero).

Usage (after tools/build_map.py created server/data/map.json):
    server/.venv/bin/python tools/build_overlay.py --nw 310000 5598000

--nw is the easting/northing (EPSG:25832) of the map's north-west corner,
i.e. min easting / max northing of the DGM tiles used for map.bin.

Downloads ave:Nutzung (land use) and ave:GebaeudeBauwerk (building
footprints) in 1 km chunks (cached in /tmp/wfs_cache), rasterizes the
polygons at block resolution (4 m) and writes server/data/overlay.bin —
one uint8 class per map cell, same row-major z*w+x layout as map.bin:

    0 none   1 forest   2 grove   3 road   4 path   5 water   6 building
"""

import argparse
import json
import sys
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

WFS = "https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht"
GML = "{http://www.opengis.net/gml/3.2}"
AVE = "{http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0}"
CACHE = Path("/tmp/wfs_cache")
OUT_DIR = Path(__file__).resolve().parent.parent / "server" / "data"
RES = 4  # m per block, must match build_map.py DOWNSAMPLE

NONE, FOREST, GROVE, ROAD, PATH, WATER, BUILDING = range(7)
NUTZART_CLASS = {
    "Wald": FOREST,
    "Gehölz": GROVE,
    "Straßenverkehr": ROAD,
    "Weg": PATH,
    "Stehendes Gewässer": WATER,
    "Fließgewässer": WATER,
    "Hafenbecken": WATER,
}
# paint order: later classes overwrite earlier ones
PAINT_ORDER = [FOREST, GROVE, WATER, PATH, ROAD, BUILDING]


def fetch(layer: str, e: int, n: int) -> Path:
    out = CACHE / f"{layer.split(':')[1]}_{e}_{n}.xml"
    if out.exists() and out.stat().st_size > 0:
        return out
    url = (f"{WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES={layer}"
           f"&BBOX={e},{n},{e + 1000},{n + 1000},urn:ogc:def:crs:EPSG::25832")
    with urllib.request.urlopen(url, timeout=120) as r:
        data = r.read()
    out.write_bytes(data)
    return out


def rings_of(poly) -> list[np.ndarray]:
    """Exterior + interior rings of a gml:Polygon as (N,2) float arrays."""
    rings = []
    for pos in poly.iter(f"{GML}posList"):
        dim = int(pos.get("srsDimension", "2"))
        v = np.array(pos.text.split(), dtype=np.float64)
        rings.append(v.reshape(-1, dim)[:, :2])
    return rings


def parse_features(path: Path, tag: str) -> list[tuple[str, list[np.ndarray]]]:
    """[(class hint text, rings of one polygon), ...] — one entry per polygon."""
    out = []
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as ex:
        print(f"  parse error {path.name}: {ex}", file=sys.stderr)
        return out
    for feat in root.iter(f"{AVE}{tag}"):
        if tag == "Nutzung":
            el = feat.find(f"{AVE}nutzart")
            hint = el.text if el is not None else ""
        else:
            el = feat.find(f"{AVE}funktion")
            hint = el.text if el is not None else ""
        for poly in feat.iter(f"{GML}Polygon"):
            rings = rings_of(poly)
            if rings:
                out.append((hint, rings))
    return out


def rasterize(grid: np.ndarray, rings: list[np.ndarray], cls: int,
              e0: float, n0: float):
    """Even-odd scanline fill at block resolution; handles holes."""
    h, w = grid.shape
    # to block coords: col = (E - e0)/RES, row = (n0 - N)/RES
    rs = [np.column_stack(((r[:, 0] - e0) / RES, (n0 - r[:, 1]) / RES)) for r in rings]
    ymin = max(0, int(np.floor(min(r[:, 1].min() for r in rs))))
    ymax = min(h - 1, int(np.ceil(max(r[:, 1].max() for r in rs))))
    edges = []
    for r in rs:
        a, b = r[:-1], r[1:]
        keep = a[:, 1] != b[:, 1]
        edges.append((a[keep], b[keep]))
    for row in range(ymin, ymax + 1):
        y = row + 0.5
        xs = []
        for a, b in edges:
            m = ((a[:, 1] <= y) & (b[:, 1] > y)) | ((b[:, 1] <= y) & (a[:, 1] > y))
            if m.any():
                aa, bb = a[m], b[m]
                xs.append(aa[:, 0] + (y - aa[:, 1]) * (bb[:, 0] - aa[:, 0]) / (bb[:, 1] - aa[:, 1]))
        if not xs:
            continue
        xs = np.sort(np.concatenate(xs))
        for i in range(0, len(xs) - 1, 2):
            c0 = max(0, int(np.ceil(xs[i] - 0.5)))
            c1 = min(w - 1, int(np.floor(xs[i + 1] - 0.5)))
            if c1 >= c0:
                grid[row, c0:c1 + 1] = cls


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--nw", nargs=2, type=int, default=None,
                    metavar=("EASTING", "NORTHING"),
                    help="EPSG:25832 north-west corner of the map "
                         "(default: 'nw' from map.json)")
    args = ap.parse_args()
    meta = json.loads((OUT_DIR / "map.json").read_text())
    w, h = meta["w"], meta["h"]
    if args.nw is None and "nw" not in meta:
        sys.exit("map.json has no 'nw' corner — pass --nw EASTING NORTHING")
    e0, n0 = args.nw if args.nw else meta["nw"]
    CACHE.mkdir(exist_ok=True)

    cells = [(e, n) for e in range(e0, e0 + w * RES, 1000)
             for n in range(n0 - h * RES, n0, 1000)]
    print(f"map {w}x{h} blocks = {w * RES / 1000:.0f}x{h * RES / 1000:.0f} km, "
          f"{len(cells)} WFS chunks x 2 layers")

    jobs = [("ave:Nutzung", e, n) for e, n in cells] + \
           [("ave:GebaeudeBauwerk", e, n) for e, n in cells]
    done = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        for _ in ex.map(lambda j: fetch(*j), jobs):
            done += 1
            if done % 20 == 0:
                print(f"  downloaded {done}/{len(jobs)}")

    # collect polygons per class
    by_class: dict[int, list[list[np.ndarray]]] = {c: [] for c in PAINT_ORDER}
    for e, n in cells:
        for hint, rings in parse_features(CACHE / f"Nutzung_{e}_{n}.xml", "Nutzung"):
            cls = NUTZART_CLASS.get(hint, NONE)
            if cls != NONE:
                by_class[cls].append(rings)
        for hint, rings in parse_features(CACHE / f"GebaeudeBauwerk_{e}_{n}.xml",
                                          "GebaeudeBauwerk"):
            if "Brücke" not in hint:
                by_class[BUILDING].append(rings)

    grid = np.zeros((h, w), dtype=np.uint8)
    names = {FOREST: "forest", GROVE: "grove", ROAD: "road", PATH: "path",
             WATER: "water", BUILDING: "building"}
    for cls in PAINT_ORDER:
        for rings in by_class[cls]:
            rasterize(grid, rings, cls, e0, n0)
        n_cells = int((grid == cls).sum())
        print(f"  {names[cls]:9s} {len(by_class[cls]):6d} polygons "
              f"-> {n_cells:8d} cells ({100 * n_cells / grid.size:.1f}%)")

    (OUT_DIR / "overlay.bin").write_bytes(grid.tobytes())
    print(f"wrote {OUT_DIR / 'overlay.bin'} ({grid.nbytes} bytes)")


if __name__ == "__main__":
    main()
