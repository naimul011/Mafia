from __future__ import annotations
import asyncio, json, os, re, secrets, struct, time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from .brain import Brain
from .ears import Ears
from .game import MAX_SEATS, MIN_SEATS, Room
from .store import MATCH, Store
from .vision import ROOT, Vision, decode_jpeg

rooms: dict[str, Room] = {}
brain, ears = Brain(), Ears()
store = Store(Path(os.environ.get("MAFIA_DB", ROOT/"data"/"mafia.db")))
vision: Vision | None = None
inbox: dict = {}                      # player id -> newest frame only; old frames are dropped, never queued
wake = asyncio.Event()
stats = {"ms": 0.0, "faces": 0}
LIVE = ("blink", "gaze", "head", "press", "smile", "squint", "asym", "brow", "chin")
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,180}\.[^@\s]{2,24}$")


async def eyes():
    """Single GPU loop: one batch per tick for every camera in every room."""
    global vision
    try: vision = await asyncio.to_thread(Vision); print("[vision] ready on", vision.providers[0])
    except Exception as e: print("[vision] disabled:", repr(e)); return
    while True:
        await wake.wait(); wake.clear()
        while inbox:
            jobs = [inbox.pop(k) for k in list(inbox)[:16]]
            t = time.perf_counter()
            try:
                ids = [p.emb is None or p.frames % 25 == 0 or snap for _, p, _, _, snap in jobs]
                res = await asyncio.to_thread(vision.analyze, [j[2] for j in jobs], ids, [j[4] for j in jobs])
            except Exception as e: print("[vision] batch failed:", repr(e)); continue
            stats.update(ms=(time.perf_counter()-t)*1000, faces=len(jobs))
            by_room: dict = {}
            for (room, p, _, meta, snap), r in zip(jobs, res):
                if r is None or p.id not in room.players: continue
                p.frames += 1
                identify(room, p, r)
                if room.phase == "night" and not snap: continue        # faces are private at night
                p.signal = p.tells.update(r, meta["live"]); p.seq = meta["seq"]
                if room.phase in ("discuss", "vote", "defense", "judge"): p.heat_log.append(p.signal["heat"])
                by_room.setdefault(room, {})[p.id] = p.signal
                if snap:
                    mesh = meta.get("mesh")
                    if "mesh" in r:      # SHeaP + FLAME full head, when the host installed FLAME
                        v = r["mesh"]; v = (v - v.mean(0))/np.abs(v - v.mean(0)).max()
                        import base64
                        mesh = {"kind": "flame", "v": base64.b64encode((v*32000).astype("<i2").tobytes()).decode()}
                    room.spawn(room.finish_snap(p, meta["jpeg"], r, mesh, meta.get("photo", "")))
                elif p.tells.trigger: room.spawn(room.trigger(p, *p.tells.trigger, p.seq))
            for room, s in by_room.items(): room.spawn(room.cast({"t": "signals", "s": s}))


def identify(room, p, r):
    """ArcFace identity: enrol a new email, verify a known one, flag one face in two seats."""
    e = r.get("embedding")
    if e is None: return
    if p.emb is None:
        if r["score"] < .6: return
        p.embs.append(e)
        if len(p.embs) < 5: return
        m = np.mean(p.embs, 0); p.emb = m/np.linalg.norm(m); p.embs = []
        known = store.face(p.email)
        if any(q is not p and q.emb is not None and float(q.emb @ p.emb) > MATCH for q in room.humans()): p.face = "shared"
        elif known is None: store.enroll(p.email, p.name, p.emb); p.face = "new"
        else: p.face = "verified" if float(known @ p.emb) > MATCH else "mismatch"
        room.spawn(room.sync())
    elif p.face in ("verified", "new", "mismatch"):
        # Someone else sitting down mid-game loses the badge; the right person gets it back.
        ok = float(p.emb @ e) > MATCH*.7
        known = store.face(p.email)
        now = "mismatch" if not ok else ("verified" if known is not None and float(known @ e) > MATCH*.7 else "mismatch")
        if now != p.face and not (p.face == "new" and now == "verified"): p.face = now; room.spawn(room.sync())


@asynccontextmanager
async def life(_):
    ts = [asyncio.create_task(eyes()), asyncio.create_task(warm())]
    yield
    for t in ts: t.cancel()

async def warm():
    print("[brain] loading", "ready" if await brain.warm() else "failed - bots will use canned lines")
    await asyncio.to_thread(ears.load)

app = FastAPI(lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/api/health")
async def health():
    return {"app": "mafia", "vision": bool(vision), "brain": brain.ok, "ears": bool(ears.model), "flame": bool(vision and vision.flame),
            "ms": round(stats["ms"]), "ice": json.loads(os.environ.get("MAFIA_ICE", '[{"urls":"stun:stun.l.google.com:19302"}]'))}

@app.get("/api/flame-faces")
async def flame_faces():
    return {"f": vision.flame.faces.flatten().tolist() if vision and vision.flame else []}


class Bucket:
    def __init__(self, rate, burst): self.r, self.b, self.n, self.t = rate, burst, burst, time.time()
    def take(self):
        now = time.time(); self.n = min(self.b, self.n + (now-self.t)*self.r); self.t = now
        if self.n < 1: return False
        self.n -= 1; return True


def join(d) -> tuple[Room, object] | str:
    code = str(d.get("code", "")).upper().strip()
    if d.get("token"):
        room = rooms.get(code)
        p = room and next((p for p in room.humans() if secrets.compare_digest(p.token, str(d["token"]))), None)
        return (room, p) if p else "expired"
    name = re.sub(r"[^\w .'\-]", "", str(d.get("name", ""))).strip()[:16]
    email = str(d.get("email", "")).strip().lower()
    if name.lower() in ("juror", "the juror"): return "That name is taken by the Juror."
    if len(name) < 2: return "Enter a name with at least 2 letters."
    if not EMAIL.match(email): return "That email doesn't look right."
    if code:
        room = rooms.get(code)
        if not room: return f"No table with code {code}. Check it with your host."
        if room.phase not in ("lobby", "over"): return "That game has already started. Join after this round."
        if any(p.email == email for p in room.humans()): return "Someone at this table is already using that email."
        if len(room.humans()) >= MAX_SEATS: return "That table is full."
    else:
        if len(rooms) >= 30: return "Too many open tables on this server."
        while (code := "".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ") for _ in range(5))) in rooms: pass
        room = rooms[code] = Room(code, brain, store, lambda r: rooms.pop(r.code, None))
    if len(room.players) >= MAX_SEATS:
        for b in [p for p in room.players.values() if p.bot]: room.players.pop(b.id)
    return room, room.add(name, email)


@app.websocket("/ws")
async def socket(ws: WebSocket):
    origin = ws.headers.get("origin")
    if origin and urlparse(origin).netloc != ws.headers.get("host"): await ws.close(4403); return
    await ws.accept()
    room = p = None
    try:
        r = join(json.loads(await asyncio.wait_for(ws.receive_text(), 10)))
        if isinstance(r, str): await ws.send_json({"t": "error", "text": r}); await ws.close(); return
        room, p = r
        old, p.ws = p.ws, ws
        if old:
            try: await old.close(4001)
            except Exception: pass
        if not room.host: room.host = p.id
        await ws.send_json({"t": "welcome", "id": p.id, "code": room.code, "token": p.token, "stats": store.stats(p.email)})
        await room.sync()
        await room.cast({"t": "peer-joined", "id": p.id}, [h for h in room.humans() if h is not p])
        talk, frames, rtc, misc, live = Bucket(1, 5), Bucket(5, 8), Bucket(40, 200), Bucket(8, 30), Bucket(9, 12)
        p.wants = set()
        while True:
            m = await ws.receive()
            if m["type"] == "websocket.disconnect": break
            if m.get("bytes") is not None:
                if m["bytes"][:1] == b"\x04":
                    ok = p.cam and len(m["bytes"]) < 45000 and room.phase != "night"
                    if ok and live.take(): room.spawn(room.relay(p, 4, m["bytes"][1:]))
                elif frames.take(): await binary(room, p, m["bytes"])
                continue
            txt = m.get("text") or ""
            if len(txt) > 40000: continue
            try: d = json.loads(txt)
            except ValueError: continue
            if not isinstance(d, dict): continue
            t = d.get("t")
            if t == "rtc":
                q = room.players.get(str(d.get("to")))
                if q and not q.bot and rtc.take(): await room.send(q, {"t": "rtc", "from": p.id, "data": d.get("data")})
            elif t == "chat":
                if talk.take(): await chat(room, p, re.sub(r"\s+", " ", str(d.get("text", ""))).strip()[:240])
            elif t == "whisper":
                if talk.take(): room.spawn(room.juror.whisper(p, re.sub(r"\s+", " ", str(d.get("text", ""))).strip()[:240]))
            elif misc.take(): await command(room, p, t, d)
    except (WebSocketDisconnect, asyncio.TimeoutError, ValueError, RuntimeError): pass
    finally:
        if p and p.ws is ws:
            p.ws = None; inbox.pop(p.id, None); room.pending_snap.pop(p.id, None)
            asyncio.create_task(room.disconnected(p))


async def chat(room, p, text, voice=False):
    if not text: return
    if room.phase in ("lobby", "over"): await room.say(p, text, voice=voice)
    elif not p.alive: await room.say(p, text, "ghost")
    elif room.phase == "night":
        if p.role == "mafia": await room.say(p, text, "mafia")
    elif room.phase != "defense" or p.id == room.accused:      # only the accused speaks on the stand
        await room.say(p, text, voice=voice); room.hear(p, text)


async def command(room, p, t, d):
    if t == "pick": await room.pick(p, str(d.get("target", "")))
    elif t == "cam":
        p.cam = bool(d.get("on"))
        if p.cam and p.face == "none": p.face = "learning"
        await room.sync()
    elif t == "relay":
        ids = d.get("ids"); p.wants = {i for i in ids if isinstance(i, str) and i in room.players} if isinstance(ids, list) and len(ids) <= MAX_SEATS else set()
        await room.relay_state()
    elif t == "forget":
        gone = store.forget(p.email) if p.face in ("verified", "new") else False
        if gone: p.emb = None; p.embs = []; p.face = "none"; p.cam = False; p.signal = None; inbox.pop(p.id, None)
        await room.send(p, {"t": "forgot", "ok": gone}); await room.sync()
    elif p.id == room.host and room.phase in ("lobby", "over"):
        if t == "settings":
            try:
                room.seats = max(MIN_SEATS, min(MAX_SEATS, int(d.get("seats", room.seats))))
                room.pace = max(.5, min(3., float(d.get("pace", room.pace))))
                room.watch = max(0, min(3, int(d.get("watch", room.watch))))
            except (TypeError, ValueError): return
            room.fill = bool(d.get("fill", room.fill)); room.juror_on = bool(d.get("juror", room.juror_on)); await room.sync()
        elif t == "start":
            err = await room.start()
            if err: await room.send(p, {"t": "error", "text": err})


async def binary(room, p, b: bytes):
    """[kind u8][meta length u16][meta json][payload]. kinds: 1 frame, 2 requested snapshot, 3 push-to-talk audio."""
    if len(b) < 4 or len(b) > 900_000: return
    kind, n = struct.unpack("<BH", b[:3]); body = b[3+n:]
    try: meta = json.loads(b[3:3+n] or b"{}")
    except ValueError: return
    if not isinstance(meta, dict): return
    if kind == 3:
        ok = p.alive and (room.phase in ("lobby", "discuss", "vote", "judge", "over") or room.phase == "defense" and room.accused == p.id)
        if ok and 800 < len(body): room.spawn(room.relay(p, 3, body)); room.spawn(transcribe(room, p, body))
        return
    if not vision or not p.cam or kind not in (1, 2) or len(body) > 250_000: return
    if kind == 2 and p.id not in room.pending_snap: return
    if kind == 1 and p.id in inbox and inbox[p.id][4]: return          # never overwrite a waiting snapshot
    img = decode_jpeg(body)
    if img is None: return
    raw = meta.get("live") if isinstance(meta.get("live"), dict) else {}
    live = {k: min(200., max(0., float(raw.get(k, 0)))) for k in LIVE if isinstance(raw.get(k, 0), (int, float))}
    seq = meta.get("seq"); out = {"live": live, "seq": seq if isinstance(seq, int) else 0}
    if kind == 2:
        # photo is the frame exactly as the table already sees it: mask and background filter included.
        out["jpeg"] = body; v, ph = meta.get("mesh"), meta.get("photo")
        if isinstance(ph, str) and ph.startswith("/9j/") and len(ph) < 48000 and re.fullmatch(r"[A-Za-z0-9+/=]*", ph): out["photo"] = ph
        if isinstance(v, str) and len(v) < 6000 and re.fullmatch(r"[A-Za-z0-9+/=]*", v): out["mesh"] = {"kind": "lm", "v": v}
    inbox[p.id] = (room, p, img, out, kind == 2); wake.set()


async def transcribe(room, p, audio):
    try: text = await asyncio.to_thread(ears.hear, audio, [q.name for q in room.players.values()])
    except Exception as e: print("[ears]", repr(e)); return
    if text: await chat(room, p, text, voice=True)


@app.middleware("http")
async def headers(req, call):
    r = await call(req)
    r.headers["Cache-Control"] = "public, max-age=86400" if "/vendor/" in req.url.path else "no-cache"
    r.headers["X-Content-Type-Options"] = "nosniff"; r.headers["X-Frame-Options"] = "DENY"; r.headers["Referrer-Policy"] = "no-referrer"
    return r

@app.get("/Mafia.apk")
async def apk():
    f = ROOT/"Mafia.apk"
    return FileResponse(f, media_type="application/vnd.android.package-archive", filename="Mafia.apk") if f.exists() else Response(status_code=404)

@app.get("/")
async def index(): return FileResponse(ROOT/"web"/"index.html")
app.mount("/", StaticFiles(directory=ROOT/"web"), name="web")
