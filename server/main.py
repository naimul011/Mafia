from __future__ import annotations
import asyncio, html, json, os, re, secrets, struct, time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse
import numpy as np
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from .brain import Brain
from .ears import LANGS, MISSING, RATE, Ears
from .game import COLORS, MAX_SEATS, MIN_SEATS, Room
from .store import MATCH, Store, clean_name, rank
from .vision import ROOT, Vision, decode_jpeg

rooms: dict[str, Room] = {}
brain, ears = Brain(), Ears()
store = Store(Path(os.environ.get("MAFIA_DB", ROOT/"data"/"mafia.db")))
vision: Vision | None = None
inbox: dict = {}                      # player id -> newest frame only; old frames are dropped, never queued
wake = asyncio.Event()
stats = {"ms": 0.0, "faces": 0}
LIVE = ("blink", "gaze", "head", "press", "smile", "squint", "asym", "brow", "chin")
CHARACTERS = {"", "Vinnie", "Dolores", "Professor Kline", "Roxy", "Sal", "Nadia", "Father Tom", "Mickey", "Edith"}
REACTIONS = {"laugh", "gasp", "clap", "boo", "hmm", "heart", "tomato", "rose", "point"}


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
                p.signal = p.tells.update(r, meta["live"]); p.seq = meta["seq"]; room.notice(p)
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
        known = store.face(p.email) if p.email else None
        if any(q is not p and q.emb is not None and float(q.emb @ p.emb) > MATCH for q in room.humans()): p.face = "shared"
        elif not p.email: p.face = "guest"          # guests are never saved
        elif known is None: store.enroll(p.email, p.emb); p.face = "new"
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
    return {"app": "mafia", "vision": bool(vision), "brain": brain.ok, "ears": bool(ears.model), "nolang": MISSING, "flame": bool(vision and vision.flame),
            "ms": round(stats["ms"]), "ice": json.loads(os.environ.get("MAFIA_ICE", '[{"urls":["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302","stun:stun.cloudflare.com:3478"]}]'))}

@app.get("/api/flame-faces")
async def flame_faces():
    return {"f": vision.flame.faces.flatten().tolist() if vision and vision.flame else []}


class Bucket:
    def __init__(self, rate, burst): self.r, self.b, self.n, self.t = rate, burst, burst, time.time()
    def take(self):
        now = time.time(); self.n = min(self.b, self.n + (now-self.t)*self.r); self.t = now
        if self.n < 1: return False
        self.n -= 1; return True


def wear(room, p, who: str, d: dict):
    """Seat a signed-in player with their saved profile, or a guest with what the browser sent."""
    prof = store.profile(who) if who else None; src = prof or d
    name = clean_name(src.get("name", "")); others = [q for q in room.players.values() if q is not p]
    if name and not any(q.name.lower() == name.lower() for q in others): p.name = name
    p.look = src.get("look") if src.get("look") in CHARACTERS else ""
    p.lang = next((x for x in (d.get("lang"), src.get("lang")) if x in LANGS), p.lang)
    c = src.get("color")
    if c in COLORS and c != p.color:
        for q in others:
            if q.color == c and q.bot: q.color = p.color; p.color = c
        if not any(q.color == c for q in others): p.color = c
    p.email = who if prof else ""; p.rank = rank(prof["points"]) if prof else ""


def join(d) -> tuple[Room, object] | str:
    code = str(d.get("code", "")).upper().strip()
    if d.get("token"):
        room = rooms.get(code)
        p = room and next((p for p in room.humans() if secrets.compare_digest(p.token, str(d["token"]))), None)
        return (room, p) if p else "expired"
    who = store.who(d.get("key")); prof = store.profile(who) if who else None
    if d.get("key") and not prof: return "signed-out"
    name = prof["name"] if prof else clean_name(d.get("name", ""))
    if name.lower() in ("juror", "the juror"): return "That name is taken by the Juror."
    if len(name) < 2: return "Enter a name with at least 2 letters."
    if code:
        room = rooms.get(code)
        if not room: return f"No table with code {code}. Check it with your host."
        if room.phase not in ("lobby", "over"): return "That game has already started. Join after this round."
        if who and any(p.email == who for p in room.humans()): return "You already have a seat at this table on another tab or device."
        if len(room.humans()) >= room.seats:
            h = room.players.get(room.host)
            if h and room.seats < MAX_SEATS: room.spawn(room.send(h, {"t": "note", "text": f"{name} tried to join, but the table is full. Add a seat to let them in."}))
            return "That table is full. Ask the host to add a seat."
    else:
        if len(rooms) >= 30: return "Too many open tables on this server."
        while (code := "".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ") for _ in range(5))) in rooms: pass
        room = rooms[code] = Room(code, brain, store, lambda r: rooms.pop(r.code, None))
    if len(room.players) >= room.seats:
        for b in [p for p in room.players.values() if p.bot][:1]: room.players.pop(b.id)      # after a game, a friend takes an AI's chair
    p = room.add(name); wear(room, p, who, d)
    return room, p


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
        await ws.send_json({"t": "welcome", "id": p.id, "code": room.code, "token": p.token, "profile": store.profile(p.email) if p.email else None})
        await room.sync()
        await room.cast({"t": "peer-joined", "id": p.id}, [h for h in room.humans() if h is not p])
        talk, frames, rtc, misc, live, voice, fun = Bucket(1, 5), Bucket(5, 8), Bucket(40, 200), Bucket(8, 30), Bucket(9, 12), Bucket(8, 30), Bucket(1.5, 6)
        p.wants = set()
        while True:
            m = await ws.receive()
            if m["type"] == "websocket.disconnect": break
            if m.get("bytes") is not None:
                if m["bytes"][:1] == b"\x04":
                    ok = p.cam and len(m["bytes"]) < 45000 and room.phase != "night"
                    if ok and live.take(): room.spawn(room.relay(p, 4, m["bytes"][1:]))
                elif m["bytes"][:1] == b"\x05":
                    if voice.take(): await hear(room, p, m["bytes"][1:])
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
            elif t == "react":
                to = str(d.get("to") or ""); ok = p.alive and room.phase != "night" or room.phase in ("lobby", "over")
                if d.get("k") in REACTIONS and ok and (not to or to in room.players) and fun.take(): await room.cast({"t": "react", "id": p.id, "k": d["k"], "to": to})
            elif misc.take(): await command(room, p, t, d)
    except (WebSocketDisconnect, asyncio.TimeoutError, ValueError, RuntimeError): pass
    finally:
        if p and p.ws is ws:
            p.ws = None; p.utter = None; inbox.pop(p.id, None); room.pending_snap.pop(p.id, None)
            asyncio.create_task(room.disconnected(p))


async def chat(room, p, text, voice=False, ch=None):
    """ch is fixed when the words were spoken, so a late transcript can never land in a wider audience."""
    if not text: return
    now = room.channel(p); ch = now if ch is None else ch
    if not ch or ch == "mafia" and p.role != "mafia": return
    await room.say(p, text, ch, voice=voice)
    if ch == "chat" == now and room.phase not in ("lobby", "over", "night"): room.hear(p, text)


async def hear(room, p, b: bytes):
    """One slice of speech: [flags: 1 start, 2 end][mu-law, 16 kHz]. Passed on to blocked peers, captioned while it runs."""
    if not 1 <= len(b) <= 8001: return
    ch = room.channel(p); flags, u = b[0], p.utter
    if ch == "ghost": ch = ""          # the dead are muted; they can only type
    if u and u["ch"] != ch: p.utter = None; room.spawn(transcribe(room, p, u)); u = None
    if not ch: return
    if not room.use_ai or p.lang == "xx": p.spoke_at = time.time(); room.spawn(room.relay(p, 5, b, room.audience(ch))); return
    if not u or flags & 1:
        if u: room.spawn(transcribe(room, p, u))
        u = p.utter = {"ch": ch, "b": bytearray(), "done": 0, "busy": False, "lang": p.lang, "on": True, "loud": False}
    u["loud"] |= bool(flags & 4); u["b"] += b[1:]; p.spoke_at = time.time(); to = room.audience(ch)
    room.spawn(room.relay(p, 5, b, to))
    if flags & 2 or len(u["b"]) > RATE*18: u["on"] = False; p.utter = None; room.spawn(transcribe(room, p, u))
    elif not u["busy"] and len(u["b"]) - u["done"] > RATE*1.1: u["busy"] = True; u["done"] = len(u["b"]); room.spawn(caption(room, p, u))


async def caption(room, p, u):
    """Rough words while somebody is still talking. Skipped whenever the GPU is busy with finished sentences."""
    try: text = await asyncio.to_thread(ears.hear, bytes(u["b"]), [q.name for q in room.players.values()], u["lang"], False)
    except Exception as e: print("[ears]", repr(e)); return
    finally: u["busy"] = False
    if text and u["on"] and not room.echo(p, text, u["loud"]): await room.cast({"t": "cc", "id": p.id, "text": text}, room.audience(u["ch"]))


async def transcribe(room, p, u):
    u["on"] = False
    if len(u["b"]) < RATE*.35: return
    try: text = await asyncio.to_thread(ears.hear, bytes(u["b"]), [q.name for q in room.players.values()], u["lang"])
    except Exception as e: print("[ears]", repr(e)); return
    if text and not room.echo(p, text, u["loud"]) and p.id in room.players: await chat(room, p, text, voice=True, ch=u["ch"])
    else: await room.cast({"t": "cc", "id": p.id, "text": ""}, room.audience(u["ch"]))


async def command(room, p, t, d):
    if t == "pick": await room.pick(p, str(d.get("target", "")))
    elif t == "cam":
        was, p.cam = p.cam, bool(d.get("on"))
        if was and not p.cam and p.alive and room.phase not in ("lobby", "over"): await room.cast({"t": "dark", "id": p.id})
        if p.cam and p.face == "none" and room.use_ai: p.face = "learning"
        await room.sync()
    elif t == "nudge" and p.cam and room.phase in ("lobby", "over"):          # ask the others for their cameras
        await room.cast({"t": "nudge", "from": p.name}, [q for q in room.humans() if not q.cam])
    elif t == "case":
        q = room.players.get(str(d.get("id")))
        if q and room.phase not in ("lobby", "reveal"): await room.send(p, {"t": "case", "trial": False, **room.case(q)})
    elif t == "ask":          # a question to the Juror in front of everyone; allowed even while somebody else has the floor
        q = room.players.get(str(d.get("id"))); kind = d.get("k")
        if not room.juror_on or not p.alive or room.phase not in ("discuss", "vote", "defense", "judge"): return
        text = {"about": q and f"Juror, what do you make of {q.name}?", "worry": "Juror, who worries you most, and why?", "trust": "Juror, who would you trust?",
                "me": f"Juror, what do you think of me, {p.name}?"}.get(kind)
        if text and time.time() - room.juror.last_reply >= 5: await room.say(p, text); room.spawn(room.juror.answer(p, text))
        elif text: await room.send(p, {"t": "note", "text": "The Juror is still thinking. Ask again in a moment."})
    elif t == "mic": p.mic = bool(d.get("on")); await room.sync()
    elif t == "unsay":
        if isinstance(d.get("n"), int): await room.unsay(p, d["n"])
    elif t == "leave":
        if room.phase in ("lobby", "over"): room.drop(p); await room.sync()
    elif t == "newgame" and p.id == room.host:
        await room.stop()
        if d.get("deal"):
            err = await room.start()
            if err: await room.send(p, {"t": "error", "text": err})
        else: await room.cast({"t": "note", "text": f"{p.name} set up a new game."}, [q for q in room.humans() if q is not p])
    elif t == "lang":
        if d.get("lang") in LANGS: p.lang = d["lang"]
    elif t == "me":          # the profile was edited, signed in or signed out
        who = store.who(d.get("key"))
        if who and any(q.email == who for q in room.humans() if q is not p): return
        if room.phase in ("lobby", "over"):
            if who != p.email: p.emb = None; p.embs = []; p.face = "learning" if p.cam else "none"
            wear(room, p, who, d); await room.sync()
        else: await room.send(p, {"t": "note", "text": "Saved. Your new look shows after this game."})
    elif t == "relay":
        ids = d.get("ids"); p.wants = {i for i in ids if isinstance(i, str) and i in room.players} if isinstance(ids, list) and len(ids) <= MAX_SEATS else set()
        await room.relay_state()
    elif t == "forget":
        gone = store.forget(p.email) if p.email else False
        if gone: p.emb = None; p.embs = []; p.face = "none"; p.cam = False; p.signal = None; inbox.pop(p.id, None)
        await room.send(p, {"t": "forgot", "ok": gone}); await room.sync()
    elif p.id == room.host and room.phase in ("lobby", "over"):
        if t == "settings":
            try:
                room.level = max(1, min(3, int(d.get("level", room.level))))
                room.seats = max(MIN_SEATS, len(room.humans()), min(MAX_SEATS, int(d.get("seats", room.seats))))
                room.pace = max(.5, min(3., float(d.get("pace", room.pace))))
                room.watch = max(0, min(3, int(d.get("watch", room.watch))))
            except (TypeError, ValueError): return
            room.fair = bool(d.get("fair", room.fair)); room.fill = bool(d.get("fill", room.fill)); room.juror_want = bool(d.get("juror", room.juror_want))
            was, room.use_ai = room.use_ai, bool(d.get("useAI", room.use_ai))
            if was != room.use_ai:
                for q in room.humans(): q.signal = q.emb = None; q.embs = []; q.face = "learning" if room.use_ai and q.cam else "none"; inbox.pop(q.id, None)
            await room.sync()
        elif t == "start":
            err = await room.start()
            if err: await room.send(p, {"t": "error", "text": err})


async def binary(room, p, b: bytes):
    """[kind u8][meta length u16][meta json][payload]. kinds: 1 frame, 2 requested snapshot. Voice is kind 5, see hear()."""
    if len(b) < 4 or len(b) > 900_000: return
    kind, n = struct.unpack("<BH", b[:3]); body = b[3+n:]
    try: meta = json.loads(b[3:3+n] or b"{}")
    except ValueError: return
    if not isinstance(meta, dict): return
    if not vision or not room.use_ai or not p.cam or kind not in (1, 2) or len(body) > 250_000: return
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


# ---------- profiles: the browser keeps a device key, so players stay signed in ----------
doors: dict = {}
@app.post("/api/{what}")
async def profile_api(what: str, req: Request):
    body = await req.body()
    if len(body) > 4000 or "application/json" not in req.headers.get("content-type", ""): return Response(status_code=400)
    try: d = json.loads(body); assert isinstance(d, dict)
    except (ValueError, AssertionError): return Response(status_code=400)
    key = str(d.get("key", ""))[:100]; err, out = "", {}
    if what == "login":
        ip = req.headers.get("cf-connecting-ip") or (req.client.host if req.client else ""); gate = doors.setdefault(ip, Bucket(.2, 12))
        if len(doors) > 5000: doors.clear()
        if not gate.take(): return {"error": "Too many tries. Wait a minute."}
        err, key = await asyncio.to_thread(store.login, str(d.get("contact", ""))[:200], str(d.get("pin", "")), clean_name(d.get("name", "")))
        out = {"key": key}
        if not err and d.get("lang") in LANGS and not store.profile(store.who(key))["lang"]: store.edit(key, {"lang": d["lang"]})
    elif what == "me": pass
    elif what == "edit":
        if d.get("color") not in COLORS: d.pop("color", None)
        if d.get("look") not in CHARACTERS: d.pop("look", None)
        if d.get("lang") not in LANGS: d.pop("lang", None)
        if clean_name(d.get("name", "")).lower() in ("juror", "the juror"): err = "That name is taken by the Juror."
        else:
            err, moved = await asyncio.to_thread(store.edit, key, d)
            if not err and moved["was"] != moved["now"]:
                for p in (p for r in rooms.values() for p in r.humans() if p.email == moved["was"]): p.email = moved["now"]
    elif what == "logout": store.logout(key); return {}
    elif what == "erase":
        who = store.who(key); err = await asyncio.to_thread(store.erase, key, str(d.get("pin", "")))
        if not err:
            for p in (p for r in rooms.values() for p in r.humans() if p.email == who): p.email = p.rank = ""
            return {}
    else: return Response(status_code=404)
    if err: return {"error": err}
    prof = store.profile(store.who(key)); return {**out, "profile": prof} if prof else {"error": "signed-out"}

@app.get("/api/link")
async def link():
    """The public address, when ./play --share is running, so a host on localhost still shares a link that works."""
    f = ROOT/"data"/"public.url"; u = f.read_text().strip() if f.exists() else ""
    return {"url": u if re.fullmatch(r"https://[a-z0-9.\-]+", u) else ""}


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
async def index(req: Request, t: str = ""):
    """Same page for everyone; only the link preview differs, so an invite shows its table in a chat app."""
    host = req.headers.get("host", ""); host = host if re.fullmatch(r"[A-Za-z0-9.\-]+(:\d+)?", host) else "localhost"
    base = ("https" if req.headers.get("x-forwarded-proto") == "https" else "http") + "://" + host; t = re.sub(r"[^A-Za-z]", "", t)[:5].upper()
    title = f"You're invited to Mafia table {t}" if t else "Mafia: the table can see your face"
    tags = "".join(f'<meta property="og:{k}" content="{html.escape(v)}">' for k, v in {"title": title, "type": "website", "url": f"{base}/" + (f"?t={t}" if t else ""), "image": f"{base}/og.jpg",
        "image:width": "1200", "image:height": "630", "description": "A video-call party game of lies. Open the link, turn on your camera and find the mafia. Free, nothing to install."}.items())
    page = (ROOT/"web"/"index.html").read_text(); return HTMLResponse(page.replace("<!--og-->", tags + '<meta name="twitter:card" content="summary_large_image">'))
app.mount("/", StaticFiles(directory=ROOT/"web"), name="web")
