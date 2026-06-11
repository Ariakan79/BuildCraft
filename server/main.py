#!/usr/bin/env python3
"""
BuildCraft game server.

A single asyncio process that:
  * speaks the game protocol over WebSocket on /ws
  * serves the static client for convenience (nginx does this in production)
  * persists the world (seed + block edits) to data/world.json

The server is authoritative for block edits, player presence and chat.
Terrain itself is generated client-side from the shared seed, so the server
only ever stores the *diff* against the generated world.
"""

import asyncio
import json
import logging
import math
import mimetypes
import os
import random
import signal
import time
from http import HTTPStatus
from pathlib import Path

from websockets.asyncio.server import serve
from websockets.datastructures import Headers
from websockets.http11 import Response

from mobs import KINDS, MobManager
from terrain import Terrain

ROOT = Path(__file__).resolve().parent
CLIENT_DIR = (ROOT.parent / "client").resolve()
DATA_DIR = ROOT / "data"
WORLD_FILE = DATA_DIR / "world.json"

HOST = os.environ.get("BUILDCRAFT_HOST", os.environ.get("MC2_HOST", "0.0.0.0"))
PORT = int(os.environ.get("BUILDCRAFT_PORT", os.environ.get("MC2_PORT", "8080")))

WORLD_HEIGHT = 96
DAY_LENGTH = 600            # must match client config.js
# no sea water/bedrock/derived flow water; 19 = fire (lighter), 20 = water source,
# 24/25 = flowers, 26-29 door parts, 30/31 trapdoor, 32 window, 33 chest,
# 34-37 roof slopes, 38/40 bed foot/head, 39 torch, 41 spruce leaves,
# 42 cactus, 43 dry grass, 44-46 grass tufts/fern, 47/48 gold/diamond ore,
# 49 ladder
PLACEABLE = set(range(0, 10)) | set(range(12, 18)) | {19, 20} | set(range(24, 50))
FIRE_ID = 19
FIRE_MAX_AGE = 12           # seconds before the server extinguishes a fire edit
MAX_PLAYERS = 32
TICK_RATE = 10              # position broadcasts per second

# item ids the client may claim to hold (client items.js) + melee damage
VALID_ITEMS = PLACEABLE | set(range(100, 125))   # ...120 gold, 121 diamond, 122-124 diamond tools

# kind -> [(item, min, max), ...] sent privately to the killer
MOB_DROPS = {
    "sheep":    [(116, 1, 2), (118, 1, 1)],
    "cow":      [(118, 1, 2)],
    "chicken":  [(118, 1, 1)],
    "deer":     [(118, 1, 2)],
    "monkey":   [(117, 0, 1)],
    "lion":     [(118, 1, 1)],
    "elephant": [(118, 2, 3)],
    "giraffe":  [(118, 1, 2)],
}
ITEM_DAMAGE = {101: 2, 102: 3, 103: 3, 104: 4, 105: 2, 106: 2, 107: 5, 108: 8,
               111: 4, 112: 5, 113: 3, 114: 10, 122: 5, 123: 6, 124: 14}
HAND_DAMAGE = 2

log = logging.getLogger("buildcraft")


class World:
    def __init__(self):
        self.seed = random.randrange(1, 2**31)
        self.edits: dict[str, int] = {}
        self.fire_times: dict[str, float] = {}   # fire edit key -> placement time
        self.inventories: dict[str, list] = {}   # player name (lower) -> slots
        self.chests: dict[str, list] = {}        # "x,y,z" -> chest slots
        self.spawns: dict[str, list] = {}        # player name (lower) -> bed spawn [x,y,z]
        self.hmap = None                         # optional real-world heightmap
        self.hmap_meta = None
        self.dirty = False
        self.t0 = time.monotonic()
        self.time_offset = DAY_LENGTH * 0.3   # start mid-morning

    def world_time(self) -> float:
        return self.time_offset + (time.monotonic() - self.t0)

    def set_block(self, x: int, y: int, z: int, block_id: int) -> bool:
        if not (1 <= y < WORLD_HEIGHT) or abs(x) > 100_000 or abs(z) > 100_000:
            return False
        if block_id not in PLACEABLE:
            return False
        key = f"{x},{y},{z}"
        self.edits[key] = block_id
        if block_id == FIRE_ID:
            self.fire_times[key] = time.monotonic()
        else:
            self.fire_times.pop(key, None)
        if block_id != 33:                # breaking/replacing a chest voids it
            self.chests.pop(key, None)
        self.dirty = True
        return True

    def load(self):
        # optional real-world heightmap (tools/build_map.py); when present,
        # both sides replace noise heightAt with lookups into this raster
        meta_file, bin_file = DATA_DIR / "map.json", DATA_DIR / "map.bin"
        if meta_file.exists() and bin_file.exists():
            meta = json.loads(meta_file.read_text())
            data = bin_file.read_bytes()
            if len(data) == meta["w"] * meta["h"]:
                self.hmap_meta = meta
                self.hmap = {**meta, "data": data}
                log.info("heightmap loaded: %dx%d blocks", meta["w"], meta["h"])
                # optional land-use overlay (tools/build_overlay.py): forests,
                # roads, water, buildings rasterized in the same geometry
                ov_file = DATA_DIR / "overlay.bin"
                if ov_file.exists():
                    ov = ov_file.read_bytes()
                    if len(ov) == meta["w"] * meta["h"]:
                        self.hmap["overlay"] = ov
                        self.hmap_meta = {**meta, "overlay": True}
                        log.info("land-use overlay loaded")
                    else:
                        log.warning("overlay.bin size mismatch — ignoring")
            else:
                log.warning("map.bin size mismatch — ignoring heightmap")
        if WORLD_FILE.exists():
            data = json.loads(WORLD_FILE.read_text())
            self.seed = data["seed"]
            self.edits = data.get("edits", {})
            self.inventories = data.get("inventories", {})
            self.chests = data.get("chests", {})
            self.spawns = data.get("spawns", {})
            self.time_offset = data.get("time", self.time_offset)
            # fires that survived a restart start aging now
            now = time.monotonic()
            self.fire_times = {k: now for k, v in self.edits.items() if v == FIRE_ID}
            log.info("world loaded: seed=%s, %d edits", self.seed, len(self.edits))
        else:
            log.info("new world: seed=%s", self.seed)
            self.save()

    def save(self):
        DATA_DIR.mkdir(exist_ok=True)
        tmp = WORLD_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps({
            "seed": self.seed,
            "edits": self.edits,
            "inventories": self.inventories,
            "chests": self.chests,
            "spawns": self.spawns,
            "time": self.world_time(),
        }))
        tmp.replace(WORLD_FILE)
        self.dirty = False


world = World()
players: dict = {}          # websocket -> player state dict
next_id = 1
speed_overrides: dict = {}  # lowercased name -> admin /speed multiplier
terrain: Terrain | None = None      # created after world.load() (needs seed)
mobman: MobManager | None = None


def sun_elevation() -> float:
    tod = (world.world_time() % DAY_LENGTH) / DAY_LENGTH
    return math.sin(tod * math.tau)


def player_public(p: dict) -> dict:
    return {"id": p["id"], "name": p["name"], "p": p["p"], "r": p["r"]}


async def broadcast(msg: dict, exclude=None):
    raw = json.dumps(msg)
    await asyncio.gather(
        *(ws.send(raw) for ws in list(players) if ws is not exclude),
        return_exceptions=True,
    )


def sanitize_name(raw) -> str:
    name = "".join(ch for ch in str(raw) if ch.isprintable()).strip()[:16]
    if not name:
        name = f"Player{random.randrange(100, 999)}"
    taken = {p["name"] for p in players.values()}
    base, n = name, 2
    while name in taken:
        name = f"{base}{n}"
        n += 1
    return name


async def handle_player(ws):
    global next_id

    # handshake: first message must be hello
    try:
        raw = await asyncio.wait_for(ws.recv(), timeout=10)
        hello = json.loads(raw)
        assert hello.get("t") == "hello"
    except Exception:
        await ws.close(1002, "expected hello")
        return

    if len(players) >= MAX_PLAYERS:
        await ws.send(json.dumps({"t": "sys", "text": "Server is full."}))
        await ws.close(1013, "server full")
        return

    player = {
        "id": next_id,
        "name": sanitize_name(hello.get("name", "")),
        "p": [0.5, WORLD_HEIGHT - 4, 0.5],
        "r": [0, 0],
        "moved": False,
        "creative": False,
        "block_budget": 60.0,
        "chat_budget": 5.0,
        "budget_t": time.monotonic(),
    }
    next_id += 1
    players[ws] = player
    log.info("join: %s (id=%d, %d online)", player["name"], player["id"], len(players))

    await ws.send(json.dumps({
        "t": "init",
        "id": player["id"],
        "seed": world.seed,
        "time": world.world_time(),
        "edits": world.edits,
        "inv": world.inventories.get(player["name"].lower()),
        "spawn": world.spawns.get(player["name"].lower()),
        "map": world.hmap_meta,
        "players": [player_public(p) for p in players.values()],
    }))
    await broadcast({"t": "join", "player": player_public(player)}, exclude=ws)
    # re-apply an admin /speed override across reconnects (in-memory only)
    mult = speed_overrides.get(player["name"].lower())
    if mult:
        await ws.send(json.dumps({"t": "speed", "mult": mult}))

    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
            await handle_message(ws, player, msg)
    except Exception as e:
        log.debug("connection error for %s: %s", player["name"], e)
    finally:
        players.pop(ws, None)
        log.info("leave: %s (%d online)", player["name"], len(players))
        await broadcast({"t": "leave", "id": player["id"]})
        # last player left: persist immediately so a hard kill loses nothing
        if not players and world.dirty:
            world.save()
            log.info("world saved (last player left)")


def refill_budgets(player: dict):
    now = time.monotonic()
    dt = now - player["budget_t"]
    player["budget_t"] = now
    player["block_budget"] = min(60.0, player["block_budget"] + dt * 30)
    player["chat_budget"] = min(5.0, player["chat_budget"] + dt * 1.0)


async def handle_message(ws, player: dict, msg: dict):
    t = msg.get("t")

    if t == "move":
        p, r = msg.get("p"), msg.get("r")
        if (isinstance(p, list) and len(p) == 3 and all(isinstance(v, (int, float)) for v in p)
                and isinstance(r, list) and len(r) == 2):
            player["p"] = [float(p[0]), float(p[1]), float(p[2])]
            player["r"] = [float(r[0]), float(r[1])]
            player["moved"] = True

    elif t == "block":
        refill_budgets(player)
        if player["block_budget"] < 1:
            return
        player["block_budget"] -= 1
        try:
            x, y, z, bid = int(msg["x"]), int(msg["y"]), int(msg["z"]), int(msg["id"])
        except (KeyError, ValueError, TypeError):
            return
        if world.set_block(x, y, z, bid):
            await broadcast({"t": "block", "x": x, "y": y, "z": z, "id": bid}, exclude=ws)

    elif t == "chat":
        refill_budgets(player)
        if player["chat_budget"] < 1:
            return
        player["chat_budget"] -= 1
        text = str(msg.get("text", ""))[:200].strip()
        if text:
            log.info("chat <%s> %s", player["name"], text)
            await broadcast({"t": "chat", "from": player["name"], "text": text})

    elif t == "hit":
        try:
            mob_id = int(msg["id"])
            item = int(msg.get("item", 0))
        except (KeyError, ValueError, TypeError):
            return
        dmg = ITEM_DAMAGE.get(item, HAND_DAMAGE)
        px, py, pz = player["p"]
        result = mobman.hit(mob_id, px, py, pz, dmg)
        if result and result[0] == "died":
            await broadcast({"t": "mob_die", "id": mob_id})
            for item, lo, hi in MOB_DROPS.get(result[1], []):
                n = random.randint(lo, hi)
                if n > 0:
                    await ws.send(json.dumps({"t": "drop", "id": item, "n": n}))

    elif t == "inv":
        slots = msg.get("s")
        if not isinstance(slots, list) or len(slots) > 36:
            return
        clean = []
        for e in slots[:36]:
            if (isinstance(e, list) and 2 <= len(e) <= 3
                    and isinstance(e[0], int) and e[0] in VALID_ITEMS
                    and isinstance(e[1], int) and 1 <= e[1] <= 64
                    and (len(e) < 3 or isinstance(e[2], (int, float)))):
                clean.append(e)
            else:
                clean.append(0)
        world.inventories[player["name"].lower()] = clean
        world.dirty = True

    elif t == "sleep":
        # using a bed sets the player's personal spawn point (and the client
        # skips the night via the regular /time path)
        try:
            x, y, z = int(msg["x"]), int(msg["y"]), int(msg["z"])
        except (KeyError, ValueError, TypeError):
            return
        if abs(x) > 100_000 or abs(z) > 100_000 or not (1 <= y < WORLD_HEIGHT):
            return
        world.spawns[player["name"].lower()] = [x + 0.5, y + 1.0, z + 0.5]
        world.dirty = True
        await ws.send(json.dumps({"t": "spawn_set", "p": world.spawns[player["name"].lower()]}))

    elif t == "chest_open":
        try:
            x, y, z = int(msg["x"]), int(msg["y"]), int(msg["z"])
        except (KeyError, ValueError, TypeError):
            return
        key = f"{x},{y},{z}"
        await ws.send(json.dumps(
            {"t": "chest", "x": x, "y": y, "z": z, "s": world.chests.get(key, [])}))

    elif t == "chest_set":
        try:
            x, y, z = int(msg["x"]), int(msg["y"]), int(msg["z"])
        except (KeyError, ValueError, TypeError):
            return
        slots = msg.get("s")
        if not isinstance(slots, list) or len(slots) > 27:
            return
        clean = []
        for e in slots[:27]:
            if (isinstance(e, list) and 2 <= len(e) <= 3
                    and isinstance(e[0], int) and e[0] in VALID_ITEMS
                    and isinstance(e[1], int) and 1 <= e[1] <= 64
                    and (len(e) < 3 or isinstance(e[2], (int, float)))):
                clean.append(e)
            else:
                clean.append(0)
        world.chests[f"{x},{y},{z}"] = clean
        world.dirty = True

    elif t == "cmd":
        text = str(msg.get("text", ""))[:200].strip()
        if text:
            log.info("cmd <%s> %s", player["name"], text)
            reply = await handle_command(ws, player, text)
            if reply:
                await ws.send(json.dumps({"t": "con", "text": reply}))


# --- admin commands -----------------------------------------------------------
# NOTE: every player may use the console for now — fine for a friends server.

TIME_NAMES = {"day": 0.25, "noon": 0.25, "sunrise": 0.02, "sunset": 0.52,
              "night": 0.75, "midnight": 0.75}


async def handle_command(ws, player: dict, text: str) -> str:
    if not text.startswith("/"):
        return "Commands start with / — try /help"
    parts = text[1:].split()
    cmd, args = parts[0].lower(), parts[1:]

    if cmd == "help":
        return (
            "Admin commands:\n"
            "/help                     this list\n"
            "/time <day|night|sunrise|sunset|0..1>  set world time\n"
            "/tp <x> <y> <z>           teleport to coordinates\n"
            "/tp <player>              teleport to a player\n"
            "/tp <player> <x> <y> <z>  teleport another player\n"
            "/players                  list online players\n"
            "/spawn <kind> [count]     spawn mobs (chicken/dog/sheep/cow/zombie/skeleton/spider)\n"
            "/creative [on|off] [player]  toggle creative mode (fast breaking, no damage)\n"
            "/speed <mult> [player]    movement speed multiplier (0.25-10, 1 = normal)\n"
            "/mobs <on|off>            enable/disable natural mob spawning\n"
            "/butcher                  remove all mobs\n"
            "/clear                    wipe ALL player edits (reset terrain)\n"
            "/kick <player>            disconnect a player\n"
            "/say <message>            broadcast as [SERVER]\n"
            "/seed                     show the world seed\n"
            "/save                     save the world now"
        )

    if cmd == "time":
        if not args:
            tod = (world.world_time() % DAY_LENGTH) / DAY_LENGTH
            return f"Current time of day: {tod:.2f} (0=sunrise 0.25=noon 0.5=sunset 0.75=midnight)"
        try:
            tod = TIME_NAMES.get(args[0].lower(), None)
            if tod is None:
                tod = float(args[0]) % 1.0
        except ValueError:
            return f"Unknown time '{args[0]}'. Use day/night/sunrise/sunset or 0..1."
        world.time_offset = tod * DAY_LENGTH - (time.monotonic() - world.t0)
        await broadcast({"t": "time", "time": world.world_time()})
        return f"Time set to {tod:.2f}."

    if cmd == "tp":
        if len(args) == 4:
            # /tp <player> <x> <y> <z>: teleport someone else
            target_ws = next((w for w, p in players.items()
                              if p["name"].lower() == args[0].lower()), None)
            if not target_ws:
                return f"Player '{args[0]}' not found."
            try:
                x, y, z = float(args[1]), float(args[2]), float(args[3])
            except ValueError:
                return "Usage: /tp <player> <x> <y> <z>"
            await target_ws.send(json.dumps({"t": "teleport", "p": [x, y, z]}))
            return f"Teleported {players[target_ws]['name']} to {x:.0f} {y:.0f} {z:.0f}."
        if len(args) == 3:
            try:
                x, y, z = float(args[0]), float(args[1]), float(args[2])
            except ValueError:
                return "Usage: /tp <x> <y> <z> or /tp <player>"
            await ws.send(json.dumps({"t": "teleport", "p": [x, y, z]}))
            return f"Teleported to {x:.0f} {y:.0f} {z:.0f}."
        if len(args) == 1:
            target = next((p for p in players.values()
                           if p["name"].lower() == args[0].lower()), None)
            if not target:
                return f"Player '{args[0]}' not found."
            if target is player:
                return "That's you."
            await ws.send(json.dumps({"t": "teleport", "p": target["p"]}))
            return f"Teleported to {target['name']}."
        return "Usage: /tp <x> <y> <z> or /tp <player>"

    if cmd == "players":
        return "Online: " + ", ".join(
            f"{p['name']} (id {p['id']}, {p['p'][0]:.0f}/{p['p'][1]:.0f}/{p['p'][2]:.0f})"
            for p in players.values())

    if cmd == "spawn":
        if not args or args[0] not in KINDS:
            return f"Usage: /spawn <{'|'.join(KINDS)}> [count]"
        count = max(1, min(20, int(args[1]) if len(args) > 1 and args[1].isdigit() else 1))
        n = mobman.spawn_at(args[0], player["p"][0], player["p"][1], player["p"][2], count)
        return f"Spawned {n} {args[0]}(s)." if n else "No valid spawn spot found (blocked or deep water)."

    if cmd == "creative":
        target_ws, target = ws, player
        state_args = [a for a in args if a in ("on", "off")]
        name_args = [a for a in args if a not in ("on", "off")]
        if name_args:
            target_ws = next((w for w, p in players.items()
                              if p["name"].lower() == name_args[0].lower()), None)
            if not target_ws:
                return f"Player '{name_args[0]}' not found."
            target = players[target_ws]
        on = (state_args[0] == "on") if state_args else not target["creative"]
        target["creative"] = on
        await target_ws.send(json.dumps({"t": "mode", "creative": on}))
        who = "you" if target is player else target["name"]
        return f"Creative mode {'enabled' if on else 'disabled'} for {who}."

    if cmd == "speed":
        target_ws, target = ws, player
        mult = None
        for a in args:
            try:
                mult = max(0.25, min(10.0, float(a)))
            except ValueError:
                target_ws = next((w for w, p in players.items()
                                  if p["name"].lower() == a.lower()), None)
                if not target_ws:
                    return f"Player '{a}' not found."
                target = players[target_ws]
        if mult is None:
            return "Usage: /speed <mult> [player]  (e.g. /speed 3 Ar, /speed 1 = normal)"
        if mult == 1:
            speed_overrides.pop(target["name"].lower(), None)
        else:
            speed_overrides[target["name"].lower()] = mult
        await target_ws.send(json.dumps({"t": "speed", "mult": mult}))
        who = "you" if target is player else target["name"]
        return f"Movement speed of {who} set to {mult:g}x."

    if cmd == "mobs":
        if args and args[0] in ("on", "off"):
            mobman.enabled = args[0] == "on"
            return f"Natural mob spawning {'enabled' if mobman.enabled else 'disabled'}."
        return f"Mob spawning is {'on' if mobman.enabled else 'off'}. Usage: /mobs <on|off>"

    if cmd == "butcher":
        n = len(mobman.mobs)
        mobman.mobs.clear()
        return f"Removed {n} mob(s)."

    if cmd == "clear":
        n = len(world.edits)
        world.edits.clear()
        world.dirty = True
        await broadcast({"t": "wipe"})
        await broadcast({"t": "sys", "text": f"{player['name']} reset the world ({n} edits wiped)."})
        return f"Wiped {n} edits."

    if cmd == "kick":
        if not args:
            return "Usage: /kick <player>"
        target_ws = next((w for w, p in players.items()
                          if p["name"].lower() == args[0].lower()), None)
        if not target_ws:
            return f"Player '{args[0]}' not found."
        name = players[target_ws]["name"]
        await target_ws.close(4000, "kicked")
        return f"Kicked {name}."

    if cmd == "say":
        if not args:
            return "Usage: /say <message>"
        await broadcast({"t": "chat", "from": "[SERVER]", "text": " ".join(args)})
        return ""

    if cmd == "seed":
        return f"World seed: {world.seed}"

    if cmd == "save":
        world.save()
        return f"World saved ({len(world.edits)} edits)."

    return f"Unknown command '/{cmd}' — try /help"


async def game_ticker():
    interval = 1 / TICK_RATE
    had_mobs = False
    while True:
        await asyncio.sleep(interval)
        if not players:
            continue

        # relay player positions
        if len(players) >= 2:
            moved = [player_public(p) for p in players.values() if p["moved"]]
            if moved:
                for p in players.values():
                    p["moved"] = False
                await broadcast({"t": "moves", "pl": moved})

        # simulate mobs
        elev = sun_elevation()
        attacks, deaths, fires, throws = mobman.tick(
            interval, list(players.values()),
            is_night=elev < -0.05, is_day=elev > 0.05,
        )
        for player_id, pos in throws:   # monkey banana: heals as food
            target_ws = next((w for w, p in players.items() if p["id"] == player_id), None)
            if target_ws:
                try:
                    await target_ws.send(json.dumps({"t": "throw", "id": 117, "n": 1, "p": pos}))
                except Exception:
                    pass
        for mob_id in deaths:
            await broadcast({"t": "mob_die", "id": mob_id})
        for (fx, fy, fz) in fires:   # dragon fire breath (ages out like any fire)
            if world.set_block(fx, fy, fz, FIRE_ID):
                await broadcast({"t": "block", "x": fx, "y": fy, "z": fz, "id": FIRE_ID})
        for player_id, dmg, from_pos in attacks:
            target_ws = next((w for w, p in players.items() if p["id"] == player_id), None)
            if target_ws and not players[target_ws]["creative"]:
                try:
                    await target_ws.send(json.dumps(
                        {"t": "hurt", "dmg": dmg, "from": [from_pos[0], from_pos[1]]}))
                except Exception:
                    pass

        # broadcast snapshots while mobs exist (plus one final empty one)
        if mobman.mobs or had_mobs:
            await broadcast({"t": "mobs", "l": mobman.snapshot()})
        had_mobs = bool(mobman.mobs)


async def autosaver():
    while True:
        await asyncio.sleep(15)
        if world.dirty:
            world.save()
            log.info("world saved (%d edits)", len(world.edits))


async def fire_ticker():
    """Extinguish fire edits the owning client never cleaned up (disconnect)."""
    while True:
        await asyncio.sleep(2)
        now = time.monotonic()
        expired = [k for k, t0 in world.fire_times.items() if now - t0 > FIRE_MAX_AGE]
        for k in expired:
            world.fire_times.pop(k, None)
            if world.edits.get(k) == FIRE_ID:
                world.edits[k] = 0
                world.dirty = True
                x, y, z = map(int, k.split(","))
                await broadcast({"t": "block", "x": x, "y": y, "z": z, "id": 0})


# --- static files (dev convenience; nginx serves these in production) --------

def serve_static(connection, request):
    path = request.path.split("?", 1)[0]
    if path == "/ws":
        return None  # continue with the WebSocket handshake
    if path == "/healthz":
        return connection.respond(HTTPStatus.OK, "ok\n")
    if path in ("/map.bin", "/overlay.bin"):
        target = DATA_DIR / path.lstrip("/")
        if not target.is_file():
            return connection.respond(HTTPStatus.NOT_FOUND, "no map\n")
        body = target.read_bytes()
        headers = Headers([
            ("Content-Type", "application/octet-stream"),
            ("Content-Length", str(len(body))),
            ("Cache-Control", "no-cache"),
        ])
        return Response(HTTPStatus.OK, "OK", headers, body)

    if path == "/":
        path = "/index.html"
    target = (CLIENT_DIR / path.lstrip("/")).resolve()
    if not target.is_relative_to(CLIENT_DIR) or not target.is_file():
        return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")

    body = target.read_bytes()
    ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    headers = Headers([
        ("Content-Type", ctype),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-cache"),
    ])
    return Response(HTTPStatus.OK, "OK", headers, body)


async def main():
    global terrain, mobman
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    world.load()
    terrain = Terrain(world.seed, world.hmap)
    mobman = MobManager(terrain, world)

    stop = asyncio.get_running_loop().create_future()
    for sig in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(sig, lambda: stop.done() or stop.set_result(None))

    asyncio.create_task(game_ticker())
    asyncio.create_task(autosaver())
    asyncio.create_task(fire_ticker())

    async with serve(handle_player, HOST, PORT, process_request=serve_static, max_size=64 * 1024):
        log.info("BuildCraft server on http://%s:%d (client + /ws)", HOST, PORT)
        await stop

    world.save()
    log.info("world saved, bye")


if __name__ == "__main__":
    asyncio.run(main())
