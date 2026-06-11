"""
Server-side mob simulation, ticked at the game tick rate (10 Hz).

Chickens and dogs are passive ambient mobs that spawn near players any time.
Zombies spawn only at night, chase players, attack on contact, and burn once
the sun rises.
"""

import math
import random

from terrain import HEIGHT, WATER_LEVEL

KINDS = {
    #          hp  speed  cap
    "chicken":  (4,  1.3,  8),
    "dog":      (12, 2.2,  5),
    "sheep":    (8,  1.1,  8),
    "cow":      (10, 1.0,  6),
    "zombie":   (20, 2.0, 10),
    "skeleton": (16, 2.3,  8),
    "spider":   (16, 2.6,  6),
    "snake":    (6,  1.8,  5),
    "monkey":   (8,  2.6,  6),
    # biome animals (deer/elephant/giraffe/lion spawn in matching biomes);
    # the dragon only ever spawns via /spawn
    "deer":     (10, 2.4,  6),
    "elephant": (40, 1.0,  4),
    "giraffe":  (24, 1.6,  4),
    "lion":     (26, 2.8,  4),
    "dragon":   (80, 5.0,  2),
}

HOSTILE = {"zombie", "skeleton", "spider", "lion", "snake"}
BURNS_IN_SUN = {"zombie", "skeleton"}          # spiders survive the day
# daytime spawn pools per biome (terrain.biome_at at the spawn spot)
BIOME_DAY_SPAWNS = {
    "meadow":  ["sheep", "sheep", "cow", "cow", "chicken", "chicken"],
    "forest":  ["chicken", "dog", "deer", "deer", "sheep"],
    "taiga":   ["deer", "deer", "dog", "dog", "chicken"],
    "savanna": ["lion", "elephant", "giraffe", "giraffe", "cow"],
    "desert":  ["snake", "snake", "spider"],
    "jungle":  ["monkey", "monkey", "chicken", "snake", "deer"],
}
MONKEY_THROW_RANGE = 12   # monkeys toss bananas at players this close
NIGHT_SPAWNS = ["zombie", "zombie", "skeleton", "spider", "snake"]

# kind -> (damage, attack cooldown s, attack range)
ATTACK = {"zombie": (3, 1.0, 1.4), "skeleton": (2, 0.7, 1.4), "spider": (2, 0.8, 1.6),
          "lion": (4, 1.0, 1.7), "snake": (2, 1.4, 1.2)}
SNAKE_LURK_RANGE = 7    # snakes lie in wait and only strike up close
DRAGON_PREY = ("sheep", "cow")
DRAGON_FIRE_COOLDOWN = 5.0
CHASE_RANGE = 32
DOG_GUARD_RANGE = 12     # dogs attack hostiles within this radius
DOG_BITE_COOLDOWN = 1.0  # a bite deals half the target's max hp -> 2 bites kill
BURN_DPS = 4.0
DESPAWN_DIST = 96


class Mob:
    def __init__(self, mob_id: int, kind: str, x: float, y: float, z: float):
        self.id = mob_id
        self.kind = kind
        self.hp = float(KINDS[kind][0])
        self.x, self.y, self.z = x, y, z
        self.yaw = random.uniform(-math.pi, math.pi)
        self.heading = random.uniform(-math.pi, math.pi)
        self.wander_timer = 0.0
        self.flee_timer = 0.0
        self.attack_cooldown = 0.0
        self.rest_timer = 0.0      # penned-in mobs rest instead of twitching
        self.blocked_strikes = 0.0
        self.state = "ground"      # monkeys: ground/to_tree/climbing/sitting/descending
        self.state_timer = random.uniform(4.0, 10.0)
        self.tree = None
        self.burning = False

    def snapshot(self) -> dict:
        return {
            "i": self.id, "k": self.kind,
            "p": [round(self.x, 2), round(self.y, 2), round(self.z, 2)],
            "y": round(self.yaw, 2), "b": 1 if self.burning else 0,
        }


class MobManager:
    def __init__(self, terrain, world):
        self.terrain = terrain
        self.world = world           # for .edits
        self.mobs: dict[int, Mob] = {}
        self.next_id = 1
        self.enabled = True
        self.spawn_timer = 0.0

    def counts(self) -> dict:
        c = {k: 0 for k in KINDS}
        for m in self.mobs.values():
            c[m.kind] += 1
        return c

    def _floor_near(self, x: int, z: int, y: float) -> float | None:
        """Standing height searching downward from y through air — works in
        caves and tunnels. None if y sits inside rock or there is no floor."""
        edits = self.world.edits
        if self.terrain.is_solid(edits, x, int(y), z):
            return None
        for yy in range(int(y), max(0, int(y) - 12), -1):
            if self.terrain.is_solid(edits, x, yy - 1, z):
                return float(yy)
        return None

    def spawn(self, kind: str, x: float, z: float, y_hint: float | None = None) -> Mob | None:
        """Spawn on the ground; with y_hint (the player's height for /spawn)
        the floor is searched from there, so caves and tunnels work too."""
        edits = self.world.edits
        if y_hint is not None:
            h = self._floor_near(int(x), int(z), y_hint)
            if h is None:
                return None
        else:
            h = self.terrain.ground_at(edits, x, z, HEIGHT - 1)
        hi = int(h)
        # needs two passable cells to stand in (rejects spots inside rock)
        if (self.terrain.is_solid(edits, int(x), hi, int(z))
                or self.terrain.is_solid(edits, int(x), hi + 1, int(z))):
            return None
        # don't spawn swimming in the sea — but caves below sea level are fine
        if h <= WATER_LEVEL and self.terrain.height_at(int(x), int(z)) <= WATER_LEVEL:
            return None
        mob = Mob(self.next_id, kind, x + 0.5, float(h), z + 0.5)
        self.next_id += 1
        self.mobs[mob.id] = mob
        return mob

    def spawn_near(self, kind: str, px: float, pz: float, count: int = 1) -> int:
        spawned = 0
        for _ in range(count * 4):           # a few attempts per requested mob
            if spawned >= count:
                break
            ang = random.uniform(0, math.tau)
            dist = random.uniform(8, 24)
            if self.spawn(kind, int(px + math.cos(ang) * dist), int(pz + math.sin(ang) * dist)):
                spawned += 1
        return spawned

    _AT_OFFSETS = [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1),
                   (1, 1), (-1, -1), (1, -1), (-1, 1)]

    def spawn_at(self, kind: str, px: float, py: float, pz: float, count: int = 1) -> int:
        """/spawn: directly at the player's position (small per-mob offset),
        anchored to the player's height so it works underground too."""
        spawned = 0
        for i in range(count):
            ox, oz = self._AT_OFFSETS[i % len(self._AT_OFFSETS)]
            if self.spawn(kind, int(px) + ox, int(pz) + oz, y_hint=py):
                spawned += 1
        return spawned

    def clear_path(self, x0, y0, z0, x1, y1, z1) -> bool:
        """No solid block between two points (so mobs can't bite through walls)."""
        dx, dy, dz = x1 - x0, y1 - y0, z1 - z0
        steps = max(1, int(math.sqrt(dx * dx + dy * dy + dz * dz) / 0.3))
        for i in range(1, steps):
            t = i / steps
            if self.terrain.is_solid(self.world.edits,
                                     math.floor(x0 + dx * t),
                                     math.floor(y0 + dy * t),
                                     math.floor(z0 + dz * t)):
                return False
        return True

    def natural_spawns(self, players: list, is_night: bool):
        counts = self.counts()
        anchor = random.choice(players)
        ang = random.uniform(0, math.tau)
        dist = random.uniform(24, 44)
        x = int(anchor["p"][0] + math.cos(ang) * dist)
        z = int(anchor["p"][2] + math.sin(ang) * dist)

        if is_night:
            kind = random.choice(NIGHT_SPAWNS)
        else:
            pool = BIOME_DAY_SPAWNS.get(self.terrain.biome_at(x, z))
            if not pool:
                return
            kind = random.choice(pool)
        if counts[kind] < KINDS[kind][2]:
            self.spawn(kind, x, z)

    def hit(self, mob_id: int, px: float, py: float, pz: float, dmg: float) -> tuple[str, str] | None:
        """Player punched a mob. Returns ('died'|'hit', kind) or None."""
        mob = self.mobs.get(mob_id)
        if not mob:
            return None
        if (mob.x - px) ** 2 + (mob.y - py) ** 2 + (mob.z - pz) ** 2 > 9 ** 2:
            return None   # out of plausible reach
        mob.hp -= dmg
        if mob.hp <= 0:
            del self.mobs[mob_id]
            return ("died", mob.kind)
        # knockback + flee away from the attacker
        away = math.atan2(mob.z - pz, mob.x - px)
        mob.x += math.cos(away) * 1.5
        mob.z += math.sin(away) * 1.5
        mob.heading = away
        mob.flee_timer = 3.0
        return ("hit", mob.kind)

    def tick(self, dt: float, players: list, is_night: bool, is_day: bool):
        """Advance the simulation. Returns (attacks, deaths, fires, throws):
        attacks = [(player_id, dmg, (x, z))], deaths = [mob_id],
        fires = [(x, y, z)] cells set ablaze by dragons,
        throws = [(player_id, [x, y, z])] bananas tossed by monkeys."""
        attacks, deaths, fires, throws = [], [], [], []
        if not players:
            return attacks, deaths, fires, throws

        # natural spawning roughly every 2 s
        self.spawn_timer += dt
        if self.enabled and self.spawn_timer >= 2.0:
            self.spawn_timer = 0.0
            self.natural_spawns(players, is_night)

        for mob in list(self.mobs.values()):
            if mob.id not in self.mobs:   # killed by a dog earlier this tick
                continue
            # despawn far from everyone
            nearest, nd = None, float("inf")
            for p in players:
                d = (mob.x - p["p"][0]) ** 2 + (mob.z - p["p"][2]) ** 2
                if d < nd:
                    nd, nearest = d, p
            nd = math.sqrt(nd)
            if nd > DESPAWN_DIST:
                del self.mobs[mob.id]
                continue

            # monkeys roam the jungle floor, climb trees, and toss bananas
            if mob.kind == "monkey":
                mob.attack_cooldown -= dt
                if nd < MONKEY_THROW_RANGE and mob.attack_cooldown <= 0:
                    mob.attack_cooldown = 10 + random.uniform(0, 12)
                    throws.append((nearest["id"], [mob.x, mob.y + 1.0, mob.z]))
                if mob.state == "to_tree" and mob.tree is not None:
                    tx, tz, th = mob.tree
                    dxt, dzt = tx + 0.5 - mob.x, tz + 0.5 - mob.z
                    if math.hypot(dxt, dzt) < 0.9:
                        mob.state = "climbing"
                    else:
                        mob.heading = math.atan2(dzt, dxt)
                        nx = mob.x + math.cos(mob.heading) * 2.2 * dt
                        nz = mob.z + math.sin(mob.heading) * 2.2 * dt
                        ground = self.terrain.ground_at(self.world.edits, nx, nz, mob.y)
                        if ground - mob.y > 1.05:
                            mob.state = "ground"   # path blocked, give up
                            mob.tree = None
                        else:
                            mob.x, mob.z, mob.y = nx, nz, ground
                            mob.yaw = -mob.heading - math.pi / 2
                    continue
                if mob.state == "climbing":
                    tx, tz, th = mob.tree
                    top = self.terrain.height_at(tx, tz) + th + 1
                    mob.y = min(top, mob.y + 2.5 * dt)
                    if mob.y >= top:
                        mob.state = "sitting"
                        mob.state_timer = 6 + random.uniform(0, 12)
                    continue
                if mob.state == "sitting":
                    mob.state_timer -= dt
                    if mob.state_timer <= 0:
                        mob.state = "descending"
                    continue
                if mob.state == "descending":
                    ground = self.terrain.ground_at(self.world.edits, mob.x, mob.z, 0)
                    mob.y = max(ground, mob.y - 2.5 * dt)
                    if mob.y <= ground:
                        mob.state = "ground"
                        mob.state_timer = 6 + random.uniform(0, 10)
                        mob.tree = None
                    continue
                # state "ground": look for a tree to climb every few seconds,
                # otherwise fall through to the regular wander/move logic
                mob.state_timer -= dt
                if mob.state_timer <= 0:
                    mob.state_timer = 6 + random.uniform(0, 10)
                    for dx in range(-8, 9, 2):
                        for dz in range(-8, 9, 2):
                            tx, tz = int(mob.x) + dx, int(mob.z) + dz
                            th = self.terrain.tree_at(tx, tz)
                            if th:
                                mob.tree = (tx, tz, th)
                                mob.state = "to_tree"
                                break
                        if mob.tree:
                            break

            # dragons fly: hunt sheep/cows from the air, breathe fire to eat them
            if mob.kind == "dragon":
                speed = KINDS["dragon"][1]
                mob.attack_cooldown -= dt
                target, td = None, 48.0 ** 2
                for other in self.mobs.values():
                    if other.kind not in DRAGON_PREY:
                        continue
                    d = (mob.x - other.x) ** 2 + (mob.z - other.z) ** 2
                    if d < td:
                        td, target = d, other
                if target is not None:
                    mob.heading = math.atan2(target.z - mob.z, target.x - mob.x)
                    want_y = target.y + 3
                    if td < 4.0 ** 2 and mob.attack_cooldown <= 0:
                        mob.attack_cooldown = DRAGON_FIRE_COOLDOWN
                        bx, by, bz = int(target.x), int(target.y), int(target.z)
                        for fx, fz in ((bx, bz), (bx + 1, bz), (bx, bz + 1)):
                            fires.append((fx, by, fz))
                        del self.mobs[target.id]      # devoured
                        deaths.append(target.id)
                else:
                    # circle lazily high above the area
                    mob.wander_timer -= dt
                    if mob.wander_timer <= 0:
                        mob.wander_timer = random.uniform(2.0, 5.0)
                        mob.heading += random.uniform(-1.2, 1.2)
                    want_y = self.terrain.height_at(int(mob.x), int(mob.z)) + 14
                mob.x += math.cos(mob.heading) * speed * dt
                mob.z += math.sin(mob.heading) * speed * dt
                ground = self.terrain.height_at(int(mob.x), int(mob.z)) + 1
                want_y = max(want_y, ground + 4)
                mob.y += max(-6 * dt, min(6 * dt, want_y - mob.y))
                mob.yaw = -mob.heading - math.pi / 2
                continue

            # undead burn in the sun
            if mob.kind in BURNS_IN_SUN and is_day:
                mob.burning = True
            if mob.burning:
                mob.hp -= BURN_DPS * dt
                if mob.hp <= 0:
                    del self.mobs[mob.id]
                    deaths.append(mob.id)
                    continue

            speed = KINDS[mob.kind][1]

            # --- steering
            # spiders are only aggressive in the dark (like Minecraft);
            # snakes lurk and only chase once the player is close
            aggressive = (mob.kind in HOSTILE
                          and (mob.kind != "spider" or is_night)
                          and (mob.kind != "snake" or nd < SNAKE_LURK_RANGE))
            if mob.flee_timer > 0:
                mob.flee_timer -= dt
                speed *= 1.8
            elif aggressive and nd < CHASE_RANGE:
                mob.heading = math.atan2(nearest["p"][2] - mob.z, nearest["p"][0] - mob.x)
                speed *= 1.3
                mob.attack_cooldown -= dt
                dmg, cooldown, reach = ATTACK[mob.kind]
                dy = abs(nearest["p"][1] - mob.y)
                if (nd < reach and dy < 2.5 and mob.attack_cooldown <= 0
                        and self.clear_path(mob.x, mob.y + 0.8, mob.z,
                                            nearest["p"][0], nearest["p"][1] + 1.2, nearest["p"][2])):
                    mob.attack_cooldown = cooldown
                    attacks.append((nearest["id"], dmg, (mob.x, mob.z)))
            elif mob.kind == "dog":
                # dogs defend players: charge the nearest hostile in range,
                # killing it with two bites; otherwise stay near their human
                target, td = None, DOG_GUARD_RANGE ** 2
                for other in self.mobs.values():
                    if other.kind not in HOSTILE:
                        continue
                    d = (mob.x - other.x) ** 2 + (mob.z - other.z) ** 2
                    if d < td:
                        td, target = d, other
                if target is not None:
                    mob.heading = math.atan2(target.z - mob.z, target.x - mob.x)
                    speed *= 1.6
                    mob.attack_cooldown -= dt
                    if (td < 1.8 ** 2 and abs(target.y - mob.y) < 2.0 and mob.attack_cooldown <= 0
                            and self.clear_path(mob.x, mob.y + 0.5, mob.z,
                                                target.x, target.y + 0.5, target.z)):
                        mob.attack_cooldown = DOG_BITE_COOLDOWN
                        target.hp -= KINDS[target.kind][0] / 2
                        if target.hp <= 0:
                            del self.mobs[target.id]
                            deaths.append(target.id)
                        else:
                            away = math.atan2(target.z - mob.z, target.x - mob.x)
                            target.x += math.cos(away) * 1.2
                            target.z += math.sin(away) * 1.2
                elif 3 < nd < 14:
                    mob.heading = math.atan2(nearest["p"][2] - mob.z, nearest["p"][0] - mob.x)
                else:
                    if nd <= 3:
                        speed = 0   # sit next to the player
                    mob.wander_timer -= dt
                    if mob.wander_timer <= 0:
                        mob.wander_timer = random.uniform(1.5, 5.0)
                        mob.heading = random.uniform(-math.pi, math.pi)
            else:
                mob.wander_timer -= dt
                if mob.wander_timer <= 0:
                    mob.wander_timer = random.uniform(1.5, 5.0)
                    mob.heading = random.uniform(-math.pi, math.pi)
                    if random.random() < 0.35:
                        speed = 0   # idle pause

            # --- movement with 1-block step-up, blocked by walls
            # penned-in mobs settle down: every blocked step earns a growing
            # rest instead of endlessly twitching against the walls
            if mob.rest_timer > 0:
                mob.rest_timer -= dt
                speed = 0
            if speed > 0:
                nx = mob.x + math.cos(mob.heading) * speed * dt
                nz = mob.z + math.sin(mob.heading) * speed * dt
                ground = self.terrain.ground_at(self.world.edits, nx, nz, mob.y)
                if ground - mob.y > 1.05:
                    mob.blocked_strikes = min(6.0, mob.blocked_strikes + 1.0)
                    mob.rest_timer = random.uniform(0.6, 1.2) * mob.blocked_strikes
                    mob.heading = random.uniform(-math.pi, math.pi)
                else:
                    mob.blocked_strikes = max(0.0, mob.blocked_strikes - dt * 0.25)
                    mob.x, mob.z = nx, nz
                    mob.y = ground if ground >= WATER_LEVEL else WATER_LEVEL - 0.3
                    # face the way we walk (zombies face their victim)
                    mob.yaw = -mob.heading - math.pi / 2

        return attacks, deaths, fires, throws

    def snapshot(self) -> list:
        return [m.snapshot() for m in self.mobs.values()]
