#!/usr/bin/env python3
"""
Zero-dependency Python 3 async HTTP + RFC 6455 WebSocket multiplayer server
for Age of Empires 2D Web Game (supports up to 10 simultaneous players per lobby).

Runs on port 8842 (binds 0.0.0.0 so friends on LAN can also join):
  - HTTP static files: http://localhost:8842/
  - Health endpoint:   http://localhost:8842/api/health
  - WebSocket:         ws://localhost:8842/ws
"""

import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import struct
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "8843"))
HOST = os.environ.get("HOST", "0.0.0.0")
MAX_PLAYERS = 10

WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

SOCIETY_IDS = [
    "rome", "china", "egypt", "france", "england",
    "mongolia", "greece", "persia", "india", "mali",
]
SOCIETY_NAMES = {
    "rome": "Rome",
    "china": "China",
    "egypt": "Egypt",
    "france": "France",
    "england": "England",
    "mongolia": "Mongolia",
    "greece": "Greece",
    "persia": "Persia",
    "india": "India",
    "mali": "Mali",
    "random": "Random",
}
COLOR_IDS = [
    "blue", "red", "green", "gold", "teal",
    "purple", "orange", "silver", "rose", "azure",
]

MIME_MAP = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}


class Client:
    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        self.reader = reader
        self.writer = writer
        self.room_code: str | None = None
        self.slot: int | None = None
        self.closed = False
        self._send_lock = asyncio.Lock()

    async def send_json(self, obj: dict, droppable: bool = False):
        if self.closed:
            return
        if droppable:
            try:
                if self.writer.transport.get_write_buffer_size() > 65536:
                    return
            except Exception:
                pass
        payload = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        frame = encode_ws_frame(payload, opcode=0x1)
        try:
            async with self._send_lock:
                if self.closed:
                    return
                self.writer.write(frame)
                await self.writer.drain()
        except Exception:
            self.closed = True

    async def send_pong(self, payload: bytes):
        if self.closed:
            return
        frame = encode_ws_frame(payload, opcode=0xA)
        try:
            async with self._send_lock:
                if self.closed:
                    return
                self.writer.write(frame)
                await self.writer.drain()
        except Exception:
            self.closed = True

    async def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.writer.write(encode_ws_frame(b"", opcode=0x8))
            await self.writer.drain()
        except Exception:
            pass
        try:
            self.writer.close()
            await self.writer.wait_closed()
        except Exception:
            pass


class Room:
    def __init__(self, code: str, host_client: Client, host_name: str, settings: dict):
        self.code = code
        self.host_slot = 1
        self.in_game = False
        self.match_seed = None
        self.match_config = None
        self.world_size = settings.get("worldSize", "medium")
        self.game_mode = settings.get("gameMode", "classic") if settings.get("gameMode") in ("classic", "deathmatch", "revolution", "siege") else "classic"
        self.map_type = settings.get("mapType", "hills")
        self.ai_difficulty = settings.get("aiDifficulty", "medium")
        self.fill_ai = bool(settings.get("fillAi", True))
        self.team_mode = bool(settings.get("teamMode", False))
        req_count = int(settings.get("playerCount", 4))
        self.player_count = max(2, min(MAX_PLAYERS, req_count))
        self.revolution_boss_slot = max(1, min(self.player_count, int(settings.get("revolutionBossSlot", 1) or 1)))

        # Slots 1..10
        self.slots: list[dict] = []
        for idx in range(MAX_PLAYERS):
            soc = SOCIETY_IDS[idx % len(SOCIETY_IDS)]
            self.slots.append({
                "slot": idx + 1,
                "name": SOCIETY_NAMES[soc],
                "reservedName": None,
                "customName": False,
                "isHuman": False,
                "ready": False,
                "disconnectedInGame": False,
                "societyId": soc,
                "colorId": COLOR_IDS[idx % len(COLOR_IDS)],
                "team": (idx % 2) + 1,
                "client": None,
            })

        # Assign Host to Slot 1
        host_soc = settings.get("hostSocietyId", "rome")
        if host_soc not in SOCIETY_NAMES:
            host_soc = "rome"
        host_color = settings.get("hostColorId", "blue")
        if host_color not in COLOR_IDS:
            host_color = "blue"

        self._swap_color_to_slot(1, host_color)
        s1 = self.slots[0]
        s1["isHuman"] = True
        s1["ready"] = True
        s1["name"] = (host_name or "Player 1").strip()[:24] or "Player 1"
        s1["reservedName"] = s1["name"]
        s1["customName"] = True
        s1["societyId"] = host_soc
        s1["client"] = host_client
        host_client.room_code = code
        host_client.slot = 1

    def _swap_color_to_slot(self, slot_num: int, color_id: str):
        if color_id not in COLOR_IDS:
            return
        target = self.slots[slot_num - 1]
        if target["colorId"] == color_id:
            return
        for other in self.slots:
            if other["slot"] != slot_num and other["colorId"] == color_id:
                other["colorId"] = target["colorId"]
                break
        target["colorId"] = color_id

    def human_clients(self) -> list[Client]:
        return [s["client"] for s in self.slots if s["client"] is not None and not s["client"].closed]

    def host_client(self) -> Client | None:
        return self.slots[self.host_slot - 1]["client"]

    def max_human_slot(self) -> int:
        highest = 1
        for s in self.slots:
            if s["isHuman"]:
                highest = max(highest, s["slot"])
        return highest

    def human_count(self) -> int:
        return sum(1 for s in self.slots if s["isHuman"])

    def add_guest(self, client: Client, name: str, rejoin_slot: int | None = None) -> tuple[bool, str, int | None, bool]:
        if self.in_game:
            # In-game rejoin: reclaim requested slot, matching disconnected human name, any disconnected human, or open AI slot
            active_slots = (
                {int(p["slot"]) for p in self.match_config.get("players", []) if "slot" in p}
                if isinstance(self.match_config, dict)
                else set(range(1, self.player_count + 1))
            )
            clean_name = (name or "").strip()[:24]
            lower_name = clean_name.lower()
            target = None
            if rejoin_slot and rejoin_slot != self.host_slot and rejoin_slot in active_slots:
                cand = self.slots[rejoin_slot - 1]
                target = cand
            if target is None and lower_name:
                target = next(
                    (
                        s for s in self.slots
                        if s["slot"] != self.host_slot
                        and s["slot"] in active_slots
                        and s.get("disconnectedInGame")
                        and (s.get("reservedName") or s["name"] or "").lower() == lower_name
                    ),
                    None,
                )
            if target is None:
                target = next(
                    (
                        s for s in self.slots
                        if s["slot"] != self.host_slot
                        and s["slot"] in active_slots
                        and s.get("disconnectedInGame")
                    ),
                    None,
                )
            if target is None:
                target = next(
                    (
                        s for s in self.slots
                        if s["slot"] != self.host_slot
                        and s["slot"] in active_slots
                        and not s["isHuman"]
                        and s["client"] is None
                    ),
                    None,
                )
            if target is None:
                return False, "No open player slot left to rejoin this match.", None, False

            slot_num = target["slot"]
            old_client = target["client"]
            if old_client is not None and old_client is not client:
                old_client.room_code = None
                old_client.slot = None
            target["isHuman"] = True
            target["disconnectedInGame"] = False
            if clean_name and not target.get("reservedName"):
                target["name"] = clean_name
                target["reservedName"] = clean_name
            target["client"] = client
            client.room_code = self.code
            client.slot = slot_num
            return True, "", slot_num, True

        free = next((s for s in self.slots if not s["isHuman"]), None)
        if not free:
            return False, f"Lobby is full ({MAX_PLAYERS}/{MAX_PLAYERS} players)", None, False

        slot_num = free["slot"]
        clean_name = (name or f"Player {slot_num}").strip()[:24] or f"Player {slot_num}"
        free["isHuman"] = True
        free["ready"] = False
        free["disconnectedInGame"] = False
        free["name"] = clean_name
        free["reservedName"] = clean_name
        free["customName"] = True
        free["client"] = client
        client.room_code = self.code
        client.slot = slot_num

        if self.player_count < slot_num:
            self.player_count = slot_num

        return True, "", slot_num, False

    def remove_client(self, client: Client) -> dict:
        slot_num = client.slot
        client.room_code = None
        client.slot = None
        if not slot_num or slot_num < 1 or slot_num > MAX_PLAYERS:
            return {"empty": len(self.human_clients()) == 0, "hostLeft": False, "slot": None}

        s = self.slots[slot_num - 1]
        if s["client"] is client:
            s["client"] = None
            s["isHuman"] = False
            if self.in_game:
                s["disconnectedInGame"] = True
                s["reservedName"] = s.get("reservedName") or s["name"]
            else:
                s["disconnectedInGame"] = False
                s["reservedName"] = None
                s["customName"] = False
                s["name"] = SOCIETY_NAMES.get(s["societyId"], "Empire")

        remaining = self.human_clients()
        if not remaining:
            return {"empty": True, "hostLeft": slot_num == self.host_slot, "slot": slot_num}

        host_left = slot_num == self.host_slot
        if host_left and not self.in_game:
            # Promote the lowest-slot remaining human to host while in lobby
            next_host = next((x for x in self.slots if x["isHuman"] and x["client"] is not None), None)
            if next_host:
                self.host_slot = next_host["slot"]
                next_host["ready"] = True
                host_left = False

        return {"empty": False, "hostLeft": host_left, "slot": slot_num}

    def all_humans_ready(self) -> bool:
        for s in self.slots:
            if s["isHuman"] and s["slot"] != self.host_slot and not s.get("ready"):
                return False
        return True

    def serialize(self) -> dict:
        active_limit = self.player_count if self.fill_ai else max(self.max_human_slot(), 2)
        active_limit = max(self.max_human_slot(), min(MAX_PLAYERS, active_limit))
        players_out = []
        ready_count = 0
        human_total = 0
        for s in self.slots[:active_limit]:
            if not self.fill_ai and not s["isHuman"]:
                continue
            is_h = bool(s["isHuman"])
            is_host_slot = s["slot"] == self.host_slot
            is_rdy = True if (not is_h or is_host_slot) else bool(s.get("ready"))
            if is_h:
                human_total += 1
                if is_rdy:
                    ready_count += 1
            players_out.append({
                "slot": s["slot"],
                "name": s["name"],
                "isHuman": is_h,
                "isHost": is_host_slot,
                "ready": is_rdy,
                "societyId": s["societyId"],
                "colorId": s["colorId"],
                "team": s["team"],
            })

        return {
            "code": self.code,
            "hostSlot": self.host_slot,
            "inGame": self.in_game,
            "playerCount": self.player_count,
            "humanCount": self.human_count(),
            "readyCount": ready_count,
            "humanTotal": human_total,
            "allReady": self.all_humans_ready(),
            "maxPlayers": MAX_PLAYERS,
            "worldSize": self.world_size,
            "gameMode": self.game_mode,
            "revolutionBossSlot": max(1, min(self.player_count, self.revolution_boss_slot)),
            "mapType": self.map_type,
            "aiDifficulty": self.ai_difficulty,
            "fillAi": self.fill_ai,
            "teamMode": self.team_mode,
            "players": players_out,
        }

    def summary(self) -> dict:
        host_slot_obj = self.slots[self.host_slot - 1]
        return {
            "code": self.code,
            "hostName": host_slot_obj["name"],
            "worldSize": self.world_size,
            "gameMode": self.game_mode,
            "revolutionBossSlot": max(1, min(self.player_count, self.revolution_boss_slot)),
            "mapType": self.map_type,
            "humanCount": self.human_count(),
            "playerCount": self.player_count,
            "maxPlayers": MAX_PLAYERS,
            "inGame": self.in_game,
            "teamMode": self.team_mode,
            "transport": "ws",
        }

    async def broadcast(self, msg: dict, exclude: Client | None = None, droppable: bool = False):
        tasks = [
            c.send_json(msg, droppable=droppable)
            for c in self.human_clients()
            if c is not exclude
        ]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


ROOMS: dict[str, Room] = {}


def generate_room_code() -> str:
    for _ in range(200):
        code = "".join(random.choice(CODE_ALPHABET) for _ in range(6))
        if code not in ROOMS:
            return code
    return "".join(random.choice(CODE_ALPHABET) for _ in range(7))


# --- RFC 6455 WebSocket Frame Codec ---

def encode_ws_frame(payload: bytes, opcode: int = 0x1) -> bytes:
    header = bytearray()
    header.append(0x80 | (opcode & 0x0F))  # FIN = 1
    length = len(payload)
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload


async def read_ws_frame(reader: asyncio.StreamReader) -> tuple[int, bytes] | None:
    try:
        head = await reader.readexactly(2)
    except (asyncio.IncompleteReadError, ConnectionError, OSError):
        return None

    b1, b2 = head[0], head[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F

    try:
        if length == 126:
            length = struct.unpack("!H", await reader.readexactly(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", await reader.readexactly(8))[0]

        if length > 4 * 1024 * 1024:  # 4 MB safety ceiling
            return None

        mask_key = await reader.readexactly(4) if masked else None
        raw = await reader.readexactly(length) if length > 0 else b""
    except (asyncio.IncompleteReadError, ConnectionError, OSError):
        return None

    if masked and mask_key:
        data = bytes(b ^ mask_key[i & 3] for i, b in enumerate(raw))
    else:
        data = raw

    return opcode, data


# --- Message Handling ---

async def handle_ws_message(client: Client, msg: dict):
    mtype = msg.get("type")

    if mtype == "ping":
        await client.send_json({"type": "pong", "t": msg.get("t")})
        return

    if mtype == "list_lobbies":
        await client.send_json({
            "type": "lobby_list",
            "lobbies": [r.summary() for r in ROOMS.values()],
        })
        return

    if mtype == "create_lobby":
        # Cleanly leave any prior room
        if client.room_code:
            await leave_current_room(client)

        code = generate_room_code()
        room = Room(code, client, msg.get("name", "Player 1"), msg.get("settings") or {})
        ROOMS[code] = room
        await client.send_json({
            "type": "lobby_joined",
            "code": code,
            "mySlot": 1,
            "isHost": True,
            "lobby": room.serialize(),
        })
        return

    if mtype == "join_lobby":
        if client.room_code:
            await leave_current_room(client)

        code = str(msg.get("code", "")).strip().upper()
        room = ROOMS.get(code)
        if not room:
            await client.send_json({"type": "error", "message": f"Lobby '{code}' not found. Check the code and try again."})
            return

        rejoin_slot = None
        if msg.get("rejoinSlot") is not None:
            try:
                rejoin_slot = int(msg.get("rejoinSlot"))
            except Exception:
                rejoin_slot = None

        ok, err, slot_num, is_rejoin = room.add_guest(client, msg.get("name", ""), rejoin_slot=rejoin_slot)
        if not ok:
            await client.send_json({"type": "error", "message": err})
            return

        lobby_data = room.serialize()
        await client.send_json({
            "type": "lobby_joined",
            "code": code,
            "mySlot": slot_num,
            "isHost": slot_num == room.host_slot,
            "rejoin": is_rejoin,
            "lobby": lobby_data,
        })
        if is_rejoin and room.in_game and room.match_config is not None:
            await client.send_json({
                "type": "game_start",
                "seed": room.match_seed,
                "config": room.match_config,
                "hostSlot": room.host_slot,
                "rejoin": True,
            })
            host = room.host_client()
            if host and host is not client:
                await host.send_json({
                    "type": "player_rejoined",
                    "slot": slot_num,
                    "name": room.slots[slot_num - 1]["name"],
                })
        else:
            await room.broadcast({"type": "lobby_state", "lobby": lobby_data}, exclude=client)
        return

    # Commands below require an active room
    room = ROOMS.get(client.room_code or "")
    if not room:
        return

    if mtype == "leave_lobby":
        await leave_current_room(client)
        await client.send_json({"type": "lobby_left"})
        return

    if mtype == "update_player":
        # Human updates their own slot (host updates AI slots, and host can assign Team/Siege role for ANY slot)
        req_slot = int(msg.get("slot") or client.slot or 0)
        if req_slot < 1 or req_slot > MAX_PLAYERS:
            return
        target = room.slots[req_slot - 1]
        is_host = client.slot == room.host_slot
        can_edit_full = req_slot == client.slot or (is_host and not target["isHuman"])
        if not can_edit_full and not (is_host and "team" in msg):
            return

        if can_edit_full and "name" in msg:
            raw_name = str(msg["name"] or "").strip()[:24]
            if target["isHuman"]:
                target["name"] = raw_name or f"Player {req_slot}"
                target["customName"] = True
            else:
                soc_default = SOCIETY_NAMES.get(target["societyId"], "Empire")
                target["name"] = raw_name or soc_default
                target["customName"] = bool(raw_name) and raw_name != soc_default

        if can_edit_full and "societyId" in msg and msg["societyId"] in SOCIETY_NAMES:
            target["societyId"] = msg["societyId"]
            if not target["isHuman"] and not target["customName"]:
                target["name"] = SOCIETY_NAMES[target["societyId"]]

        if can_edit_full and "colorId" in msg and msg["colorId"] in COLOR_IDS:
            room._swap_color_to_slot(req_slot, msg["colorId"])

        if "team" in msg:
            try:
                t_num = int(msg["team"])
                if 1 <= t_num <= 5:
                    target["team"] = t_num
            except Exception:
                pass

        await room.broadcast({"type": "lobby_state", "lobby": room.serialize()})
        return

    if mtype == "update_settings":
        if client.slot != room.host_slot or room.in_game:
            return
        if "playerCount" in msg:
            req_n = int(msg["playerCount"])
            room.player_count = max(max(2, room.max_human_slot()), min(MAX_PLAYERS, req_n))
        if msg.get("worldSize") in ("small", "medium", "big"):
            room.world_size = msg["worldSize"]
        if msg.get("gameMode") in ("classic", "deathmatch", "revolution", "siege"):
            room.game_mode = msg["gameMode"]
            if room.game_mode == "siege":
                active = room.slots[:room.player_count]
                has_def = any(s["team"] != 2 for s in active)
                has_atk = any(s["team"] == 2 for s in active)
                if not has_def or not has_atk:
                    half = max(1, len(active) // 2)
                    for i, s in enumerate(active):
                        s["team"] = 1 if i < half else 2
        if "revolutionBossSlot" in msg:
            req_boss = int(msg["revolutionBossSlot"])
            room.revolution_boss_slot = max(1, min(room.player_count, req_boss))
        if room.revolution_boss_slot > room.player_count:
            room.revolution_boss_slot = 1
        if msg.get("mapType") in ("hills", "mountain", "forest", "rivers", "swamps", "plains"):
            room.map_type = msg["mapType"]
        if msg.get("aiDifficulty") in ("easy", "medium", "hard"):
            room.ai_difficulty = msg["aiDifficulty"]
        if "fillAi" in msg:
            room.fill_ai = bool(msg["fillAi"])
        if "teamMode" in msg:
            room.team_mode = bool(msg["teamMode"])
        if msg.get("randomizeAi"):
            for s in room.slots[:room.player_count]:
                if not s["isHuman"]:
                    pick = random.choice(SOCIETY_IDS)
                    s["societyId"] = pick
                    if not s["customName"]:
                        s["name"] = SOCIETY_NAMES[pick]

        await room.broadcast({"type": "lobby_state", "lobby": room.serialize()})
        return

    if mtype == "set_ready":
        if room.in_game or not client.slot:
            return
        s = room.slots[client.slot - 1]
        if s["slot"] == room.host_slot:
            s["ready"] = True
        else:
            s["ready"] = bool(msg.get("ready"))
        await room.broadcast({"type": "lobby_state", "lobby": room.serialize()})
        return

    if mtype == "start_match":
        if client.slot != room.host_slot or room.in_game:
            return
        if not room.all_humans_ready():
            await client.send_json({
                "type": "error",
                "message": "Waiting for all players to click I'm Ready.",
            })
            return
        seed = msg.get("seed")
        config = msg.get("config")
        if not isinstance(config, dict):
            return
        room.in_game = True
        room.match_seed = seed
        room.match_config = config
        await room.broadcast({
            "type": "game_start",
            "seed": seed,
            "config": config,
            "hostSlot": room.host_slot,
        })
        return

    if mtype == "cmd":
        if not room.in_game:
            return
        host = room.host_client()
        if not host:
            return
        # Authoritatively stamp senderSlot so guests can only command their own empire
        await host.send_json({
            "type": "cmd",
            "senderSlot": client.slot,
            "action": msg.get("action"),
            "payload": msg.get("payload") or {},
        })
        return

    if mtype == "state":
        if not room.in_game or client.slot != room.host_slot:
            return
        await room.broadcast({"type": "state", "snapshot": msg.get("snapshot")}, exclude=client, droppable=True)
        return

    if mtype == "state_target":
        if not room.in_game or client.slot != room.host_slot:
            return
        try:
            t_slot = int(msg.get("targetSlot") or 0)
        except Exception:
            return
        if 1 <= t_slot <= MAX_PLAYERS:
            target_c = room.slots[t_slot - 1]["client"]
            if target_c and not target_c.closed:
                await target_c.send_json({"type": "state", "snapshot": msg.get("snapshot")})
        return

    if mtype == "return_to_lobby":
        if client.slot != room.host_slot:
            return
        room.in_game = False
        await room.broadcast({"type": "lobby_state", "lobby": room.serialize()})
        return


async def leave_current_room(client: Client):
    code = client.room_code
    if not code:
        return
    room = ROOMS.get(code)
    if not room:
        client.room_code = None
        client.slot = None
        return

    info = room.remove_client(client)
    if info["empty"]:
        ROOMS.pop(code, None)
        return

    if info["hostLeft"] and room.in_game:
        await room.broadcast({
            "type": "host_disconnected",
            "message": "The host left the match.",
        })
        ROOMS.pop(code, None)
        return

    if room.in_game and info["slot"] is not None:
        host = room.host_client()
        if host:
            await host.send_json({"type": "player_left", "slot": info["slot"]})
    else:
        await room.broadcast({"type": "lobby_state", "lobby": room.serialize()})


# --- HTTP + WebSocket Connection Router ---

async def send_http_response(
    writer: asyncio.StreamWriter,
    status: str,
    body: bytes,
    content_type: str = "text/plain; charset=utf-8",
):
    headers = (
        f"HTTP/1.1 {status}\r\n"
        f"Content-Type: {content_type}\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Cache-Control: no-cache\r\n"
        f"Connection: close\r\n"
        f"\r\n"
    ).encode("ascii")
    writer.write(headers + body)
    await writer.drain()


async def handle_connection(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    try:
        raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=15.0)
    except Exception:
        writer.close()
        return

    try:
        head_text = raw_head.decode("iso-8859-1")
        lines = head_text.split("\r\n")
        req_line = lines[0].split(" ")
        if len(req_line) < 2:
            writer.close()
            return
        method = req_line[0].upper()
        raw_path = req_line[1]
        path = raw_path.split("?", 1)[0]

        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        # WebSocket Upgrade on /ws
        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            ws_key = headers.get("sec-websocket-key")
            if not ws_key:
                await send_http_response(writer, "400 Bad Request", b"Missing Sec-WebSocket-Key")
                writer.close()
                return

            accept_raw = hashlib.sha1((ws_key + WS_MAGIC_GUID).encode("ascii")).digest()
            accept_val = base64.b64encode(accept_raw).decode("ascii")
            handshake = (
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept_val}\r\n"
                "\r\n"
            ).encode("ascii")
            writer.write(handshake)
            await writer.drain()

            client = Client(reader, writer)
            try:
                while not client.closed:
                    frame = await read_ws_frame(reader)
                    if frame is None:
                        break
                    opcode, data = frame
                    if opcode == 0x8:  # Close
                        break
                    if opcode == 0x9:  # Ping
                        await client.send_pong(data)
                        continue
                    if opcode == 0xA:  # Pong
                        continue
                    if opcode == 0x1:  # Text JSON
                        try:
                            msg = json.loads(data.decode("utf-8"))
                        except Exception:
                            continue
                        if isinstance(msg, dict):
                            await handle_ws_message(client, msg)
            finally:
                await leave_current_room(client)
                await client.close()
            return

        # Health endpoint
        if path == "/api/health":
            payload = json.dumps({
                "ok": True,
                "rooms": len(ROOMS),
                "maxPlayers": MAX_PLAYERS,
            }).encode("utf-8")
            await send_http_response(writer, "200 OK", payload, "application/json; charset=utf-8")
            writer.close()
            return

        # Active Host / Lobby Discovery endpoint (LAN & WebSocket Server)
        if path == "/api/lobbies":
            payload = json.dumps({
                "ok": True,
                "lobbies": [r.summary() for r in ROOMS.values()],
            }).encode("utf-8")
            await send_http_response(writer, "200 OK", payload, "application/json; charset=utf-8")
            writer.close()
            return

        if method not in ("GET", "HEAD"):
            await send_http_response(writer, "405 Method Not Allowed", b"Method Not Allowed")
            writer.close()
            return

        # Static file serving
        rel = unquote(path.lstrip("/")) or "index.html"
        target = (ROOT_DIR / rel).resolve()
        if not str(target).startswith(str(ROOT_DIR.resolve())) or not target.is_file():
            await send_http_response(writer, "404 Not Found", b"Not Found")
            writer.close()
            return

        ext = target.suffix.lower()
        ctype = MIME_MAP.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        if method == "HEAD":
            await send_http_response(writer, "200 OK", b"", ctype)
        else:
            await send_http_response(writer, "200 OK", data, ctype)
        writer.close()
    except Exception:
        try:
            writer.close()
        except Exception:
            pass


async def main():
    server = await asyncio.start_server(handle_connection, HOST, PORT)
    print(f"Age of Empires Multiplayer Server listening on http://{HOST}:{PORT} (WebSocket: ws://localhost:{PORT}/ws)", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
