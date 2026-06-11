"""Python half of the heightAt/biomeAt parity test (see parity_sample.js)."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))
from terrain import Terrain

for seed in [1, 12345, 987654321, 2147483647]:
    t = Terrain(seed)
    for x in range(-300, 301, 7):
        for z in range(-300, 301, 7):
            cave = 1 if t.cave_at(x, 8 + ((x + z) & 31), z) else 0
            print(f"{seed},{x},{z},{t.height_at(x, z)},{t.biome_at(x, z)},{t.tree_at(x, z)},{cave}")
