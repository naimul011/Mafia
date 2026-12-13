"""Authoritative Mafia engine. Clients only ever receive what their player is allowed to know."""
from __future__ import annotations
import asyncio, os, random, re, secrets, time
from collections import Counter, deque
from dataclasses import dataclass, field
from .brain import PERSONAS
from .ears import same
from .juror import Juror
from .store import rank
from .tells import TellTracker, SIGNALS

MIN_SEATS, MAX_SEATS = 3, 20
COLORS = ["#ff5d5d","#ffb347","#ffe066","#8ce99a","#4dd4c6","#5ab0ff","#9d8cff","#ff8ad8","#c9d1d9","#d4a373",
          "#f4845f","#b5e48c","#76c893","#48cae4","#7b9eff","#c77dff","#ff99c8","#e9c46a","#a3b18a","#f28482"]
EXTRA_NAMES = ["Lou", "Greta", "Ziggy", "Bea", "Otto", "Pearl", "Hank", "Ivy", "Gus", "Fern", "Rocco"]
EXTRA_STYLE = ["taxi driver with a theory for everything", "deadpan librarian", "washed-up magician", "cheerful butcher",
               "paranoid radio host", "retired opera diva", "fisherman who speaks in sayings"]
T = {"reveal": 9, "night": 25, "dawn": 8, "discuss": 90, "vote": 25, "defense": 24, "judge": 15, "verdict": 9}
if os.environ.get("MAFIA_FAST"): T = {k: 4 for k in T}      # test mode: bots act late, timers still decide
THE = {"mafia": "MAFIA", "villager": "a villager", "detective": "a detective", "doctor": "a doctor"}
# Camera triggers: level -> (strength needed, stills per player per day)
WATCH = {1: (.72, 1), 2: (.55, 2), 3: (.42, 4)}
# How AI players play. noise: how random their hunches are. nerve: how much an AI mafia's face gives away.
# learn: how much they read into past votes once a role is revealed. plan: how often night choices are thought through.
LEVELS = {1: {"noise": 2.4, "nerve": 22, "learn": 0., "plan": 0.}, 2: {"noise": .8, "nerve": 9, "learn": .1, "plan": .15}, 3: {"noise": .3, "nerve": 3, "learn": .7, "plan": .85}}
BOT_READS = ["Jaw set, eyes fixed on the nearest exit.", "A smile that arrives a second too late.", "Brows up, hands still, saying nothing extra.",
             "Steady gaze. Too steady?", "A swallow, then a very casual shrug.", "Eyes flick sideways, then back, then sideways again.",
             "The grin stays. The eyes left a while ago."]
BOT_CUES = [v[1] for v in SIGNALS.values()]


def roles_for(n: int) -> list[str]:
    """Balanced deck for any table from 3 to 20."""
    mafia = 1 if n <= 6 else 2 if n <= 11 else 3 if n <= 16 else 4
    deck = ["mafia"]*mafia
    if n >= 4: deck.append("detective")
    if n >= 5: deck.append("doctor")
    if n >= 13: deck.append("detective")
    if n >= 16: deck.append("doctor")
    return deck + ["villager"]*(n-len(deck))


@dataclass
class Player:
    id: str; name: str; color: str
    bot: bool = False; persona: str = ""; email: str = ""
    token: str = field(default_factory=lambda: secrets.token_urlsafe(18))
    ws: object = None; gone_at: float = 0
    role: str = ""; alive: bool = True; revealed: bool = False
    cam: bool = False; face: str = "none"           # none|learning|verified|new|mismatch|shared
    tells: TellTracker = field(default_factory=TellTracker)
    signal: dict | None = None; intel: list = field(default_factory=list)
    sus: dict = field(default_factory=dict); mood: str = "neutral"; nerves: float = 15
    last_save: str = ""; embs: list = field(default_factory=list); emb: object = None
    frames: int = 0; snaps: int = 0; snap_at: float = 0; seq: int = 0
    wants: set = field(default_factory=set); sending: bool = False     # peers whose video cannot reach this player directly
    look: str = ""; lang: str = "en"; rank: str = ""; mic: bool = False
    utter: dict | None = None; spoke_at: float = 0      # the sentence being spoken right now
    tally: dict = field(default_factory=dict); points: list = field(default_factory=list)
    said: deque = field(default_factory=lambda: deque(maxlen=20)); lines: int = 0; aims: Counter = field(default_factory=Counter); votes: list = field(default_factory=list)      # public behaviour
    jumps: list = field(default_factory=list); usual: float = -1; jump_at: float = 0; trials: int = 0; walks: int = 0
    caught: list = field(default_factory=list); voted: str = ""; heat_log: list = field(default_factory=list)

    @property
    def online(self): return self.bot or self.ws is not None


class Room:
    def __init__(self, code, brain, store, on_empty):
        self.code, self.brain, self.store, self.on_empty = code, brain, store, on_empty
        self.players: dict[str, Player] = {}
        self.host = ""; self.phase = "lobby"; self.day = 0; self.ends = 0.0; self.total = 0
        self.seats = 7; self.fill = True; self.pace = 1.0; self.watch = 2; self.juror_want = True; self.use_ai = True; self.level = 2; self.fair = False
        self.picks: dict[str, str] = {}; self.accused = ""; self.chat: list[dict] = []
        self.facts: list[str] = []; self.winner = ""; self.headline = ""
        self.task = None; self.done = asyncio.Event(); self.talk = asyncio.Event()
        self.called: list[str] = []; self.pending_snap: dict[str, float] = {}; self.last_snap = 0.
        self.timeline: list[dict] = []; self.bg: set = set()
        self.line_no = 0; self.made = time.time(); self.juror = Juror(self)

    # With AI off there are no AI players, no Juror, no face reading, no stills and no captions: just people on a call.
    @property
    def juror_on(self): return self.juror_want and self.use_ai
    @property
    def filling(self): return self.fill and self.use_ai

    # ---------- helpers ----------
    def humans(self): return [p for p in self.players.values() if not p.bot]
    def living(self): return [p for p in self.players.values() if p.alive]
    def spawn(self, coro):
        t = asyncio.create_task(coro); self.bg.add(t); t.add_done_callback(self._reap); return t
    def _reap(self, t):
        self.bg.discard(t)
        if not t.cancelled() and t.exception(): print("[game] background error:", repr(t.exception()))

    async def send(self, p, msg):
        if p.ws:
            try: await asyncio.wait_for(p.ws.send_json(msg), 5)
            except Exception: pass      # the socket reader handles the disconnect

    def channel(self, p) -> str:
        """Who may hear p speak right now: chat (everyone), mafia, ghost, or "" for nobody."""
        if self.phase in ("lobby", "over"): return "chat"
        if not p.alive: return "ghost"
        if self.phase == "night": return "mafia" if p.role == "mafia" else ""
        return "chat" if self.phase != "defense" or p.id == self.accused else ""

    def audience(self, ch: str) -> list:
        return [q for q in self.humans() if ch == "chat" or ch == "ghost" and not q.alive or ch == "mafia" and q.role == "mafia" and q.alive] if ch else []

    def echo(self, p, text, loud=False) -> bool:
        """An open microphone also hears the loudspeakers. Drop a line somebody else has just said."""
        # loud: an AI voice was playing on their device, so match more loosely and against anything the AI said lately.
        return any(c.get("i") != p.id and time.time() - c.get("at", 0) < (45 if loud else 14) and same(text, c["x"], loud) for c in self.chat[-12:])

    def next_line(self): self.line_no += 1; return self.line_no

    async def unsay(self, p, n):
        """Speech recognition got it wrong, or the microphone heard somebody else. The speaker can take the line back."""
        c = next((c for c in self.chat if c.get("k") == n and c.get("i") == p.id), None)
        if c: self.chat.remove(c); p.lines = max(0, p.lines-1)
        if c and c["x"] in self.juror.heard: self.juror.heard.remove(c["x"])
        if c or n in p.said: await self.cast({"t": "unsay", "n": n})

    async def stop(self):
        """Back to the table setup, whatever is going on. The same people keep their seats."""
        if self.task and not self.task.done(): self.task.cancel()
        for t in list(self.bg): t.cancel()
        for p in [p for p in self.players.values() if p.bot or not p.ws]: self.players.pop(p.id)
        for p in self.players.values(): p.role = ""; p.alive = True; p.revealed = False; p.utter = None; p.intel = []
        self.phase = "lobby"; self.day = 0; self.ends = self.total = 0; self.accused = self.winner = self.headline = ""; self.picks = {}; self.pending_snap = {}
        await self.sync()

    def add_points(self, p, label, n):
        if not p.bot: p.points.append([label, n])

    async def relay(self, p, kind: int, payload: bytes, to=None):
        """Fallback for players whose networks block direct video: pass p's picture or voice on through the host."""
        async def one(q):
            if q.sending and kind == 4: return          # slow phone: skip a frame, never queue
            q.sending = True
            try: await asyncio.wait_for(q.ws.send_bytes(bytes([kind]) + p.id.encode() + payload), 5)
            except Exception: pass
            finally: q.sending = False
        await asyncio.gather(*(one(q) for q in (self.humans() if to is None else to) if q.ws and q is not p and p.id in q.wants))

    async def relay_state(self):
        for p in self.humans(): await self.send(p, {"t": "relay", "on": any(p.id in q.wants for q in self.humans() if q.ws)})

    async def cast(self, msg, to=None):
        await asyncio.gather(*(self.send(p, msg) for p in (to if to is not None else self.humans())))

    def view(self, me: Player) -> dict:
        over = self.phase == "over"
        ps = []
        for p in self.players.values():
            known = over or p is me or p.revealed or (me.role == "mafia" and p.role == "mafia")
            ps.append({"id": p.id, "name": p.name, "color": p.color, "bot": p.bot, "alive": p.alive, "online": p.online,
                       "cam": p.cam, "mic": p.mic, "face": p.face, "look": p.look, "rank": p.rank, "role": p.role if known and self.phase != "lobby" else ""})
        votes = {}
        if self.phase in ("vote", "judge"): votes = dict(self.picks)
        elif self.phase == "night" and me.role == "mafia":
            votes = {k: v for k, v in self.picks.items() if self.players[k].role == "mafia"}
        return {"t": "state", "code": self.code, "phase": self.phase, "day": self.day, "host": self.host, "seats": self.seats,
                "fill": self.fill, "pace": self.pace, "watch": self.watch, "level": self.level, "useAI": self.use_ai, "fair": self.fair, "juror": self.juror.view(), "left": max(0, round((self.ends-time.time())*1000)), "total": self.total*1000,
                "players": ps, "me": {"id": me.id, "role": me.role if self.phase != "lobby" else "", "alive": me.alive,
                "intel": me.intel, "pick": self.picks.get(me.id, ""), "lastSave": me.last_save, "juror": self.juror.mine(me)}, "votes": votes,
                "accused": self.accused, "winner": self.winner, "headline": self.headline,
                "deck": Counter(roles_for(max(MIN_SEATS, len(self.players) if self.phase != "lobby" or not self.filling else max(self.seats, len(self.players))))),
                "ai": {"ok": self.brain.ok, **self.brain.usage}, "timeline": self.timeline if over else [],
                "scores": [{"id": p.id, "n": sum(x[1] for x in p.points)} for p in self.humans()] if over else []}

    async def sync(self):
        await asyncio.gather(*(self.send(p, self.view(p)) for p in self.humans()))

    async def say(self, p: Player | None, text, kind="chat", mood="neutral", voice=False):
        m = {"t": "chat", "from": p.id if p else "", "text": text, "kind": kind, "mood": mood, "voice": voice, "n": (n := self.next_line())}
        if p and voice: p.said.append(n)
        if kind == "chat" and p: self.chat.append({"n": p.name, "x": text, "i": p.id, "at": time.time(), "k": n}); self.chat = self.chat[-40:]
        to = [q for q in self.humans() if not q.alive or self.phase == "over"] if kind == "ghost" else \
             [q for q in self.humans() if q.role == "mafia"] if kind == "mafia" else None
        await self.cast(m, to)

    # ---------- lobby ----------
    def add(self, name, email="", bot=False, persona="") -> Player:
        used = {p.name.lower() for p in self.players.values()}; base, i = name, 2
        while name.lower() in used: name = f"{base} {i}"; i += 1
        color = next(c for c in COLORS if c not in {p.color for p in self.players.values()})
        p = Player(secrets.token_hex(4), name, color, bot=bot, persona=persona, email=email)
        self.players[p.id] = p
        if not self.host and not bot: self.host = p.id
        return p

    def drop(self, p: Player):
        self.players.pop(p.id, None)
        if self.host == p.id: self.pass_host()

    def pass_host(self):
        self.host = next((h.id for h in self.humans() if h.ws), "")

    async def disconnected(self, p: Player):
        p.gone_at = time.time()
        await self.cast({"t": "peer-left", "id": p.id})
        self.check_done(); await self.sync()
        await asyncio.sleep(15)
        if p.ws or p.id not in self.players: return
        if self.phase in ("lobby", "over"): self.drop(p)
        elif self.host == p.id: self.pass_host()
        await self.sync()
        if not any(h.ws for h in self.humans()):
            await asyncio.sleep(60)
            if not any(h.ws for h in self.humans()): self.close()

    def close(self):
        if self.task: self.task.cancel()
        self.on_empty(self)

    async def start(self):
        if self.phase not in ("lobby", "over") or (self.task and not self.task.done()): return "Game already running"
        dark = [p.name for p in self.humans() if p.ws and not p.cam]
        if self.fair and dark: return f"Waiting for cameras: {', '.join(dark)}. Or set cameras to optional."
        for p in [p for p in self.players.values() if p.bot or not p.ws]: self.players.pop(p.id)
        need = (max(self.seats, len(self.players)) if self.filling else len(self.players)) - len(self.players)
        if len(self.players) + need < MIN_SEATS: return f"You need at least {MIN_SEATS} players. Invite someone or turn on AI players."
        cast = random.sample(PERSONAS, min(need, len(PERSONAS)))
        cast += [(n, random.choice(EXTRA_STYLE)) for n in random.sample(EXTRA_NAMES, max(0, need-len(cast)))]
        for n, s in cast: self.add(n, bot=True, persona=s)
        order = list(self.players.items()); random.shuffle(order); self.players = dict(order)
        deck = roles_for(len(self.players)); random.shuffle(deck)
        for p, r in zip(self.players.values(), deck):
            p.role, p.alive, p.revealed, p.intel, p.last_save = r, True, False, [], ""
            p.sus = {q: random.uniform(0, 1) for q in self.players if q != p.id}
            p.nerves = random.uniform(10, 25); p.mood = "neutral"; p.snaps = 0; p.snap_at = 0; p.caught = []; p.voted = ""; p.tally = {}; p.points = []; p.utter = None
            p.lines = p.trials = p.walks = 0; p.aims = Counter(); p.votes = []; p.jumps = []; p.usual = -1; p.jump_at = 0; p.heat_log = []
            p.tells.peak = (0., "", 0.)
        self.day, self.winner, self.chat, self.facts, self.timeline, self.accused = 0, "", [], [], [], ""
        self.juror.reset()
        self.task = asyncio.create_task(self.run()); self.task.add_done_callback(self._ended)
        return None

    def _ended(self, t):
        if not t.cancelled() and t.exception():
            import traceback; traceback.print_exception(t.exception())
            self.phase = "lobby"; asyncio.get_running_loop().create_task(self.sync())

    # ---------- phases ----------
    async def enter(self, phase, headline="", secs=None):
        self.phase, self.headline = phase, headline
        self.picks = {}; self.done.clear(); self.talk.clear()
        self.total = round((secs or T[phase]) * (self.pace if phase in ("discuss", "vote", "night", "defense", "judge") else 1))
        self.ends = time.time() + self.total
        await self.sync()

    async def wait(self):
        try: await asyncio.wait_for(self.done.wait(), max(.1, self.ends-time.time()))
        except asyncio.TimeoutError: pass

    def voters(self):
        if self.phase == "judge": return [p for p in self.living() if p.id != self.accused]
        return self.living()

    def check_done(self):
        if self.phase in ("night", "vote", "judge") and all(p.id in self.picks for p in self.voters() if p.online): self.done.set()
        elif self.phase == "discuss":
            hs = [p for p in self.living() if not p.bot and p.ws]
            if hs and all(self.picks.get(p.id) == "ready" for p in hs): self.done.set()
        elif self.phase == "defense" and self.picks.get(self.accused) == "ready": self.done.set()

    def legal(self, p: Player, target: str) -> bool:
        if not p.alive: return False
        t = self.players.get(target)
        if self.phase == "night":
            if not t or not t.alive: return False
            if p.role == "mafia": return t.role != "mafia"
            if p.role == "doctor": return target != p.last_save
            return t is not p
        if self.phase == "vote": return target == "skip" or bool(t and t.alive and t is not p)
        if self.phase == "judge": return p.id != self.accused and target in ("guilty", "innocent")
        if self.phase == "discuss": return target == "ready"
        return self.phase == "defense" and target == "ready" and p.id == self.accused

    async def pick(self, p: Player, target: str):
        if not self.legal(p, target): return
        self.picks[p.id] = target
        self.check_done()
        if self.phase in ("vote", "judge"): await self.cast({"t": "vote", "votes": self.picks})
        elif self.phase == "night" and p.role == "mafia":
            await self.cast({"t": "vote", "votes": {k: v for k, v in self.picks.items() if self.players[k].role == "mafia"}},
                            [q for q in self.humans() if q.role == "mafia"])
        await self.send(p, {"t": "picked", "target": target})

    def over(self):
        m = sum(p.role == "mafia" for p in self.living()); t = len(self.living()) - m
        return "town" if m == 0 else "mafia" if m >= t else ""

    async def run(self):
        await self.enter("reveal")
        self.spawn(self.bot_faces())
        await self.wait()
        while True:
            self.day += 1; self.accused = ""; self.juror.new_day()
            for p in self.players.values(): p.snaps = 0
            await self.night()
            if self.over(): break
            await self.discuss()
            await self.vote()
            if self.over(): break
        self.winner = self.over()
        for p in self.humans():
            won = (p.role == "mafia") == (self.winner == "mafia")
            if won: self.add_points(p, "Won the game", 100)
            if p.alive: self.add_points(p, "Still standing", 25)
            if not won: self.add_points(p, "Played to the end", 10)
            if p.email:
                n = sum(x[1] for x in p.points); share = p.lines/max(1, sum(q.lines for q in self.players.values()))*len(self.players)
                p.tally.update(lines=p.lines, share=round(share, 2), jumps=len(p.jumps), trials=p.trials, walks=p.walks, votes=sum(v["k"] == "judge" for v in p.votes),
                               right=sum(v["k"] == "judge" and (v["v"] == "guilty") == (self.players[v["to"]].role == "mafia") for v in p.votes if v["to"] in self.players))
                for w in p.caught: p.tally["cue:" + w] = p.tally.get("cue:" + w, 0) + 1
                await asyncio.to_thread(self.store.record, p.email, p.role, won, p.alive, self.day, len(self.players), n, p.tally)
                p.rank = rank(self.store.points(p.email))
        heat = max((p for p in self.players.values() if p.heat_log), key=lambda p: max(p.heat_log), default=None)
        if heat: self.timeline.append({"k": "heat", "id": heat.id, "v": round(max(heat.heat_log))})
        self.phase = "over"; self.ends = 0; self.headline = "The town is safe" if self.winner == "town" else "The mafia owns this town"
        await self.sync()
        for p in self.humans(): await self.send(p, {"t": "score", "items": p.points, "profile": self.store.profile(p.email) if p.email else None})

    async def night(self):
        await self.enter("night", f"Night {self.day}")
        self.juror.vote = ""
        for b in [p for p in self.living() if p.bot]: self.spawn(self.bot_night(b, self.day))
        await self.wait()
        picks = dict(self.picks)
        first_mercy = self.day == 1 and len(self.players) <= 4     # tiny tables would end before anyone speaks
        mv = [v for k, v in picks.items() if self.players[k].role == "mafia"]
        top = Counter(mv).most_common(); target = random.choice([v for v, c in top if c == top[0][1]]) if top else ""
        saved = set()
        for k, v in picks.items():
            p = self.players[k]
            if p.role == "doctor": saved.add(v)
            if p.role == "detective":
                bad = self.players[v].role == "mafia"
                if bad and not any(i["id"] == v for i in p.intel): p.tally["finds"] = p.tally.get("finds", 0) + 1; self.add_points(p, "Found a mafia", 30)
                p.intel.append({"id": v, "name": self.players[v].name, "mafia": bad}); p.sus[v] = 99 if bad else -99
        for p in self.players.values():
            if p.role == "doctor": p.last_save = picks.get(p.id, "")
        dead = None
        if first_mercy: txt = "A warning shot. Nobody died, but somebody here meant it."
        elif not target: txt = "The mafia hesitated. Everyone wakes up."
        elif target in saved:
            txt = "Someone was attacked, but the doctor got there in time."; self.timeline.append({"k": "save", "id": target, "day": self.day})
            for k, v in picks.items():
                if v == target and self.players[k].role == "doctor": self.players[k].tally["saves"] = self.players[k].tally.get("saves", 0) + 1; self.add_points(self.players[k], "Saved a life", 40)
        else:
            dead = self.players[target]; dead.alive = False; dead.revealed = True
            for k, v in picks.items():
                if v == target and self.players[k].role == "mafia": self.add_points(self.players[k], "A quiet night's work", 15)
            txt = f"{dead.name} was found dead. They were {THE[dead.role]}."
            self.timeline.append({"k": "kill", "id": dead.id, "day": self.day})
        self.facts.append(f"Night {self.day}: {txt}")
        await self.enter("dawn", txt)
        await self.cast({"t": "fx", "k": "kill" if dead else "safe", "id": dead.id if dead else ""})
        await self.wait()

    async def discuss(self):
        n = len(self.living())
        await self.enter("discuss", "Who is lying?", T["discuss"] + max(0, n-7)*6)
        self.called = []
        jobs = [self.spawn(self.bot_chatter())]
        if self.juror_on: jobs.append(self.spawn(self.juror.discuss(self.day)))
        await self.wait()
        for j in jobs: j.cancel()

    async def vote(self):
        if self.juror_on: self.juror.publish()
        await self.enter("vote", "Put someone on trial")
        for b in [p for p in self.living() if p.bot]: self.spawn(self.bot_vote(b, self.day))
        await self.wait()
        c = Counter(self.picks.values()); skip = c.pop("skip", 0); top = c.most_common(2)
        for k, v in self.picks.items():      # bots remember who pushed whom
            for b in self.living():
                if b.bot and v == b.id: b.sus[k] = b.sus.get(k, 0) + .6
        for k, v in self.picks.items(): self.players[k].votes.append({"d": self.day, "k": "vote", "to": "" if v == "skip" else v, "v": ""})
        for k, v in self.picks.items(): self.players[k].voted = "passed on voting" if v == "skip" else f"voted to try {self.players[v].name}"
        if not top or top[0][1] <= skip or (len(top) > 1 and top[0][1] == top[1][1]):
            self.facts.append(f"Day {self.day}: no trial.")
            await self.enter("verdict", "No majority. The table lets it go.", 6); await self.wait(); return
        acc = self.players[top[0][0]]; self.accused = acc.id; acc.trials += 1; self.juror.heard = []
        await self.enter("defense", f"{acc.name}, defend yourself")
        await self.cast({"t": "fx", "k": "trial", "id": acc.id})
        await self.cast({"t": "case", "trial": True, **self.case(acc)})          # the behaviour file goes on the table
        self.spawn(self.interrogate(acc, self.day))
        await self.wait()
        await self.enter("judge", f"Is {acc.name} guilty?")
        for b in self.voters():
            if b.bot: self.spawn(self.bot_judge(b, acc, self.day))
        if self.juror_on: self.spawn(self.juror.judge(acc, self.day))
        await self.wait()
        g = people = sum(v == "guilty" for v in self.picks.values()); i = sum(v == "innocent" for v in self.picks.values())
        if self.juror_on:          # the Juror holds one vote, but can never convict on its own
            if self.juror.decide(acc) == "guilty": g += 1
            else: i += 1
        for k, v in self.picks.items(): self.players[k].votes.append({"d": self.day, "k": "judge", "to": acc.id, "v": v})
        for k, v in self.picks.items():
            p, bad = self.players[k], acc.role == "mafia"
            if p.role != "mafia" and (v == "guilty") == bad:
                self.add_points(p, "Read the room", 20 if bad else 10)
                if bad: p.tally["hits"] = p.tally.get("hits", 0) + 1
        if g > i and people:
            acc.alive = False; acc.revealed = True
            self.learn(acc, dict(self.picks))
            txt = f"{acc.name} is out, {g} to {i}. They were {THE[acc.role]}."
        else: txt = f"{acc.name} walks free, {i} to {g}."; acc.walks += 1
        self.facts.append(f"Day {self.day}: {txt}")
        self.timeline.append({"k": "free" if acc.alive else "hang", "id": acc.id, "day": self.day})
        await self.enter("verdict", txt)
        await self.cast({"t": "fx", "k": "free" if acc.alive else "hang", "id": acc.id, "mafia": None if acc.alive else acc.role == "mafia"})
        await self.wait()

    # ---------- snapshots (the only vision-language calls) ----------
    async def request_snap(self, p: Player, why="On the stand", seq=0):
        """seq names the exact frame that tripped the trigger; the browser still has it."""
        if self.use_ai and p.ws and p.cam and time.time() - self.pending_snap.get(p.id, (0,))[0] > 8:
            self.pending_snap[p.id] = (time.time(), why); await self.send(p, {"t": "snap", "seq": seq})

    async def interrogate(self, acc, day):
        q = await self.juror.question(acc, day) if self.juror_on else ""
        if self.phase != "defense" or self.day != day: return
        if acc.bot:
            r = await self.bot_line(acc, "defend", "You are ON TRIAL. " + (f"The Juror asked you: \"{q}\" Answer it directly and defend yourself in one line." if q else "Defend yourself in one line."))
            if self.phase == "defense": await self.say(acc, r["say"], mood=r["mood"]); self.juror.heard.append(r["say"]); acc.lines += 1
            await asyncio.sleep(2)
            if self.phase == "defense" and acc.signal:
                await self.bot_report(acc, "On the stand")
        else:
            await asyncio.sleep(6)
            if self.phase == "defense": await self.request_snap(acc)

    async def bot_report(self, b, why):
        b.caught.append(why)
        await self.cast({"t": "report", "id": b.id, "why": why, "signal": b.signal, "au": {}, "read": random.choice(BOT_READS),
                         "tension": round(b.signal["heat"]/10)})

    def may_snap(self, p, strength):
        need, per_day = WATCH.get(self.watch, (9, 0)); now = time.time()
        if self.phase not in ("discuss", "vote", "judge") or not p.alive or strength < need or p.snaps >= per_day: return False
        return now - p.snap_at > 20 and now - self.last_snap > 7

    async def trigger(self, p, why, strength, seq=0):
        """The small always-on model saw something. Only now do the big models get a still."""
        if not self.may_snap(p, strength): return
        p.snaps += 1; p.snap_at = self.last_snap = time.time()
        if p.bot: await self.bot_report(p, why)
        else: await self.request_snap(p, why, seq)

    async def finish_snap(self, p, jpeg, analysis, mesh, photo):
        pend = self.pending_snap.pop(p.id, None)
        if pend is None: return
        day, sig, why = self.day, p.signal or {}, pend[1]
        d = await self.brain.read_snapshot(jpeg, sig.get("cues", []), why)
        if day != self.day or self.phase not in ("discuss", "vote", "defense", "judge", "verdict"): return
        p.caught.append(why)
        au = sorted(((k, round(v, 2)) for k, v in analysis["au"].items() if k[2].isdigit()), key=lambda x: -x[1])[:6]
        await self.cast({"t": "report", "id": p.id, "why": why, "signal": sig, "au": dict(au), "mesh": mesh, "photo": photo,
                         "read": d["read"] if d else "The camera caught it. Judge for yourselves.",
                         "tension": max(d["tension"] if d else 0, round(sig.get("heat", 0)/10))})

    # ---------- behaviour files ----------
    def notice(self, p):
        """Remember when somebody's tension jumps above their own normal, and what was happening just then."""
        if not p.signal or p.signal.get("calibrating"): return
        h = p.signal["heat"]; p.usual = h if p.usual < 0 else p.usual
        if h > p.usual + 26 and time.time() - p.jump_at > 18 and self.phase in ("discuss", "vote", "defense", "judge"):
            c = next((c for c in reversed(self.chat) if c.get("i") != p.id and time.time() - c.get("at", 0) < 7), None)
            x = f"{c['n']} said “{c['x'][:70]}”" if c else {"defense": "they stood trial", "judge": "the verdict came in", "vote": "the nominations came in"}.get(self.phase, "nobody was speaking")
            p.jump_at = time.time(); p.jumps.append({"d": self.day, "x": x}); del p.jumps[:-6]
        p.usual += .06*(h - p.usual)

    def case(self, p) -> dict:
        """What this player did, from things the whole table could see. Says nothing about roles.
        Tension is only compared with the player's own normal, because an average would give away a nervous AI mafia."""
        total = sum(q.lines for q in self.players.values()); with_, n = "", 0
        for q in self.players.values():
            same_ = sum(1 for v in p.votes if v["to"] and v in q.votes) if q is not p else 0
            if same_ > n: with_, n = q.id, same_
        return {"id": p.id, "lines": p.lines, "share": round(100*p.lines/total) if total else 0, "aims": p.aims.most_common(3), "votes": p.votes[-8:],
                "jumps": p.jumps[-3:], "caught": p.caught[-3:], "trials": p.trials, "with": [with_, n] if n > 1 else None, "trend": self.juror.trend.get(p.id, [])}

    def case_text(self, p) -> str:
        c = self.case(p); nm = lambda i: self.players[i].name if i in self.players else "?"
        t = [f"spoke {c['lines']} times ({c['share']}% of the talk)"]
        if c["aims"]: t.append("accused " + ", ".join(f"{nm(i)} x{n}" for i, n in c["aims"]))
        for v in c["votes"][-4:]: t.append(f"day {v['d']}: " + (f"voted {v['v']} on {nm(v['to'])}" if v["k"] == "judge" else f"nominated {nm(v['to'])}" if v["to"] else "passed on nominating"))
        t += [f"day {j['d']}: tensed up when {j['x']}" for j in c["jumps"]]
        return f"{p.name}: " + "; ".join(t)

    # ---------- bots ----------
    @property
    def skill(self): return LEVELS[self.level]

    def learn(self, acc, votes):
        """A revealed role makes the old votes evidence. Uses public facts only."""
        w = self.skill["learn"]*min(1, 6/len(self.players))**1.5; bad = acc.role == "mafia"
        for b in self.living():
            if not b.bot or not w: continue
            for k, v in votes.items():
                if k == b.id or b.role == "mafia" and self.players[k].role == "mafia" or abs(b.sus.get(k, 0)) > 50: continue
                b.sus[k] = b.sus.get(k, 0) + w*(1.4 if bad and v == "innocent" else -1.1 if bad else .5 if v == "guilty" else -.2)

    def claims(self, pid) -> bool:
        return any(c.get("i") == pid and re.search(r"\b(i am|i'm|as) (the |a )?(detective|doctor)|\bi (checked|investigated)\b", c["x"], re.I) for c in self.chat)

    async def bot_faces(self):
        """Bots emit the same kind of signal as people: mood, noise, and a faint role-linked nervousness."""
        while self.phase not in ("over", "lobby"):
            if self.phase != "night":
                out = {}
                for b in self.living():
                    if not b.bot: continue
                    target = 18 + (self.skill["nerve"] if b.role == "mafia" else 0) + (28 if b.id == self.accused else 0) + random.gauss(0, 14)
                    b.nerves += .35*(max(0, min(96, target)) - b.nerves); h = round(b.nerves)
                    emo = b.mood if b.mood != "neutral" else ("fear" if h > 55 else "neutral")
                    b.signal = {"heat": h, "emotion": emo, "conf": round(random.uniform(.5, .9), 2), "valence": 0, "arousal": h/100,
                                "cues": random.sample(BOT_CUES, min(3, 1+h//30)) if h > 30 else [], "calibrating": False}
                    b.heat_log.append(h); out[b.id] = b.signal; self.notice(b)
                    if h > 52 and random.random() < .12: self.spawn(self.trigger(b, random.choice(b.signal["cues"] or ["Heat spike"]), h/90))
                if out: await self.cast({"t": "signals", "s": out})
            await asyncio.sleep(1.6)

    def bot_target(self, b, pool):
        """Highest suspicion, nudged a little by how tense people look."""
        def score(p):
            s = b.sus.get(p.id, 0) + random.uniform(0, self.skill["noise"])
            if p.signal: s += p.signal["heat"]/160
            if b.role == "mafia" and p.role == "mafia": s -= 6
            return s
        return max(pool, key=score) if pool else None

    async def bot_line(self, b, kind, ask):
        al = self.living(); tense = sorted((p for p in al if p is not b and p.signal and p.signal["heat"] > 45), key=lambda p: -p.signal["heat"])[:2]
        pool = [p for p in al if p is not b]; tgt = self.bot_target(b, pool)
        caught = next((p for p in pool if b.role == "detective" and b.sus.get(p.id, 0) > 50), None)
        if caught and kind != "defend": tgt = caught; ask += f" You KNOW {caught.name} is mafia. Convince the table to vote them out today."
        r = await self.brain.speak(b, {"day": self.day, "alive": [p.name for p in al], "kind": kind, "level": self.level,
            "partners": [p.name for p in self.players.values() if p.role == "mafia" and p is not b] if b.role == "mafia" else [],
            "intel": "; ".join(f"{i['name']} is {'MAFIA' if i['mafia'] else 'innocent'}" for i in b.intel),
            "facts": " ".join(self.facts[-3:]), "reads": ", ".join(f"{p.name} tense ({(p.signal['cues'] or ['stiff'])[0].lower()})" for p in tense),
            "chat": [f"{c['n']}: {c['x']}" for c in self.chat[-8:]], "target": tgt.name if tgt else None,
            "ask": ask + (f" You currently suspect {tgt.name}." if tgt and kind != "defend" else "")})
        b.mood = r["mood"]
        if caught and kind != "defend":       # a detective's conviction moves the town's AI players
            for q in al:
                if q.bot and q.role != "mafia" and q is not b: q.sus[caught.id] = min(40, q.sus.get(caught.id, 0) + 1.8)
        for p in pool:
            if p.name == r["suspect"] and not (b.role == "mafia" and p.role == "mafia"): b.sus[p.id] = b.sus.get(p.id, 0) + .7
        return r

    async def bot_chatter(self):
        await asyncio.sleep(2.5)
        last, n = None, 0
        while self.phase == "discuss":
            bots = [p for p in self.living() if p.bot]
            if not bots: return
            named = [self.players[i] for i in self.called if i in self.players and self.players[i].alive]
            self.called = []
            sure = [x for x in bots if x is not last and x.role == "detective" and any(i["mafia"] and self.players[i["id"]].alive for i in x.intel)]
            b = named[0] if named else sure[0] if sure and n > 0 and random.random() < .5 else random.choice([x for x in bots if x is not last] or bots)
            left = self.ends - time.time()
            if left < 5: return
            await self.cast({"t": "typing", "id": b.id})
            r = await self.bot_line(b, "open" if n == 0 else "accuse",
                                    "Someone just addressed you. Answer them." if named else "Open the discussion." if n == 0 else "Your turn to speak.")
            for _ in range(40):          # never talk over a person
                if time.time() - max((h.spoke_at for h in self.living() if not h.bot), default=0) > 1.1: break
                await asyncio.sleep(.3)
            if self.phase != "discuss" or not b.alive: return
            await self.say(b, r["say"], mood=r["mood"]); self.hear(b, r["say"]); last = b; n += 1
            self.talk.clear()
            # Leave room for people; answer fast when a bot is called by name.
            base = 2.0 + len(r["say"])/15
            await asyncio.sleep(base)
            if not self.called:
                humans = sum(1 for h in self.living() if not h.bot and h.ws)
                try: await asyncio.wait_for(self.talk.wait(), random.uniform(1, 3) + 2.5*min(humans, 3))
                except asyncio.TimeoutError: pass

    def hear(self, who: Player, text: str):
        """Let bots notice being named; accusations slightly raise suspicion."""
        low = text.lower(); hostile = re.search(r"mafia|sus|liar|lying|guilty|vote|kill", low); who.lines += 1
        if self.phase == "defense" and who.id == self.accused: self.juror.heard.append(text)
        for p in self.living():
            if p is who: continue
            if any(re.search(rf"\b{re.escape(w)}\b", low) for w in {p.name.lower(), p.name.lower().split()[-1]} if len(w) > 2):
                if p.bot: self.called.append(p.id); 
                if hostile:
                    who.aims[p.id] += 1
                    for b in self.living():
                        if b.bot and b is not p: b.sus[p.id] = b.sus.get(p.id, 0) + .12
                    if p.bot: p.sus[who.id] = p.sus.get(who.id, 0) + .3
        if not who.bot and self.juror_on and re.search(r"\bjuror\b", low): self.spawn(self.juror.answer(who, text))
        if not who.bot and self.called: self.talk.set()

    def current(self, phase, day): return self.phase == phase and self.day == day

    async def bot_night(self, b, day):
        await asyncio.sleep(random.uniform(3, 9))
        if not self.current("night", day) or not b.alive: return
        pool = [p for p in self.living() if self.legal(b, p.id)]
        if not pool: return
        if b.role == "mafia":
            mates = [v for k, v in self.picks.items() if self.players[k].role == "mafia"]
            sharp = random.random() < self.skill["plan"]          # go for whoever is closest to the truth
            t = self.players[mates[0]] if mates else max(pool, key=lambda p: b.sus.get(p.id, 0) + 3*self.claims(p.id) + random.uniform(0, .6)) if sharp else random.choice(pool)
        elif b.role == "doctor":
            vip = [p for p in pool if self.claims(p.id)] or [p for p in pool if p is b]
            t = random.choice(vip) if vip and random.random() < self.skill["plan"] else random.choice(pool)
        elif b.role == "detective":
            seen = {i["id"] for i in b.intel}; t = self.bot_target(b, [p for p in pool if p.id not in seen] or pool)
        else: t = self.bot_target(b, pool)
        await self.pick(b, t.id)

    async def bot_vote(self, b, day):
        await asyncio.sleep(random.uniform(2, 11))
        if not self.current("vote", day): return
        tally = Counter(v for v in self.picks.values() if v not in ("skip", b.id)); pool = [p for p in self.living() if p is not b]
        for k, c in tally.items(): b.sus[k] = b.sus.get(k, 0) + .35*c
        t = self.bot_target(b, pool)
        await self.pick(b, t.id if t and (b.sus.get(t.id, 0) > .5 or random.random() < .8) else "skip")

    async def bot_judge(self, b, acc, day):
        await asyncio.sleep(random.uniform(1.5, 7))
        if not self.current("judge", day): return
        s = b.sus.get(acc.id, 0)
        if b.role == "mafia": guilty = acc.role != "mafia" or random.random() < .15
        elif abs(s) > 50: guilty = s > 0
        else: guilty = s + (acc.signal["heat"]/90 if acc.signal else 0) + random.uniform(-1, 1)*self.skill["noise"] > 1.1
        await self.pick(b, "guilty" if guilty else "innocent")
