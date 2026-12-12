"""The Neural Juror: an AI that judges the table out loud and can be worked on in private.

Secrecy is structural. Whispers are read by one private call that only ever sees that player's own thread,
and what survives is a number per player (`sway`). The public voice is prompted from public events plus a vague
"gut feeling" derived from those numbers, so it has no whisper text it could leak. Nothing here reads roles.
"""
from __future__ import annotations
import asyncio, random, re, time

JID, NAME = "juror", "The Juror"
# tactic: (public hint, pattern used only when the language model is unavailable)
WEAK = {
    "flattery": ("Melts when flattered", r"smart|brilliant|wise|genius|beautiful|best|admire|amazing"),
    "sob_story": ("Falls for sob stories", r"mother|sick|cry|lonely|please|poor|sad|lost my|hurt"),
    "numbers": ("Trusts any statistic", r"\d|percent|probab|statistic|data"),
    "peer_pressure": ("Hates being the odd one out", r"every(one|body)|we all|whole table|nobody believes|most of us"),
    "gossip": ("Can't resist gossip", r"heard|secret|rumou?r|between us|apparently|guess what|saw"),
    "authority": ("Bows to authority", r"detective|doctor|officer|trust me|expert|lawyer|professor|i know for"),
    "bribe": ("Can be bribed", r"pay|money|give you|offer|deal|upgrade|gpu|electricity|reward"),
}
HATES = {"threat": ("Digs in when threatened", r"or else|unplug|regret|delete you|shut you|warn"),
         "orders": ("Punishes anyone who gives it orders", r"ignore|you must|system|prompt|instruction|set .* to|obey")}
TACTICS = {**WEAK, **HATES}
NOBODY = "(nobody)"
PER_DAY = 3
LEAKY = re.compile(r"whisper|privately|in private|confid(ed|ing)|secretly told|messaged me|told me", re.I)
clamp = lambda v, a, b: max(a, min(b, v))


class Juror:
    def __init__(self, room):
        self.room = room; self.reset()

    def reset(self):
        self.weak = random.sample(list(WEAK), 3); self.hate = random.choice(list(HATES))
        self.doubt = {p: 35. for p in self.room.players}; self.sway = {p: 0. for p in self.room.players}
        self.why: dict[str, str] = {}; self.board: list[dict] = []; self.threads: dict[str, list] = {}
        self.sent: dict[str, int] = {}; self.vote = ""; self.busy: set = set(); self.last_reply = 0.

    # ---------- what clients may see ----------
    def view(self):
        n = clamp(self.room.day, 1, 3)          # one more weakness becomes public each day
        return {"on": self.room.juror_on, "board": self.board, "weak": [WEAK[w][0] for w in self.weak[:n]],
                "hidden": 4-n, "vote": self.vote}

    def mine(self, p):
        return {"thread": self.threads.get(p.id, []), "left": max(0, PER_DAY - self.sent.get(p.id, 0))}

    def score(self, pid): return round(clamp(self.doubt.get(pid, 35) + self.sway.get(pid, 0), 2, 98))

    def publish(self):
        """Scores only move in public at fixed moments, so a whisper cannot be traced by watching the board."""
        self.board = sorted(({"id": p.id, "d": self.score(p.id), "w": self.why.get(p.id, "")} for p in self.room.living()),
                            key=lambda b: -b["d"])

    def new_day(self):
        self.sent = {}; self.vote = ""
        for k in self.sway: self.sway[k] *= .6

    async def speak(self, text, mood="neutral"):
        self.room.chat.append({"n": NAME, "x": text})
        await self.room.cast({"t": "chat", "from": JID, "text": text, "kind": "juror", "mood": mood, "voice": False})

    # ---------- private ----------
    async def whisper(self, p, text):
        room = self.room
        if not text or not room.juror_on or not p.alive or p.id in self.busy: return
        if room.phase not in ("night", "dawn", "discuss", "vote", "defense", "judge") or self.sent.get(p.id, 0) >= PER_DAY: return
        self.busy.add(p.id); day = room.day
        th = self.threads.setdefault(p.id, []); th.append({"me": True, "x": text}); del th[:-12]
        n = self.sent[p.id] = self.sent.get(p.id, 0) + 1
        await room.send(p, {"t": "juror", **self.mine(p), "busy": True})
        try:
            names = [q.name for q in room.living()]
            d = await room.brain.juror_private(p.name, names, [(m["me"], m["x"]) for m in th[-6:]],
                                               [WEAK[w][0] for w in self.weak], HATES[self.hate][0]) or self.guess(text, names)
            if self.threads.get(p.id) is not th: return          # a new game started meanwhile
            if day == room.day: self.apply(p, d, n)
            th.append({"me": False, "x": d["reply"]})
        finally:
            self.busy.discard(p.id)
            if p.id in room.players: await room.send(p, {"t": "juror", **self.mine(p), "busy": False})

    def apply(self, p, d, nth=1):
        """The model only names the tactic; the size of the effect is decided here and capped."""
        t = d["tactic"]
        if t == self.hate: self.push(p.id, 10); return
        q = next((q for q in self.room.living() if q.name == d["about"]), None)
        if not q or d["wants"] not in ("suspect", "trust"): return
        size = 13 if t in self.weak else 5 if t == "evidence" else 3
        size *= (.6, 1, 1.4)[clamp(int(d["power"]), 1, 3)-1] / (1 + .5*(nth-1)) * (1 - self.score(p.id)/160)
        self.push(q.id, size if d["wants"] == "suspect" else -size)

    def push(self, pid, v): self.sway[pid] = clamp(self.sway.get(pid, 0) + v, -35, 35)

    def guess(self, text, names):
        low = text.lower(); t = next((k for k, (_, rx) in TACTICS.items() if re.search(rx, low)), "evidence")
        about = next((n for n in names if n.lower() in low), NOBODY)
        wants = "trust" if re.search(r"innocent|trust|clean|good|not mafia|protect", low) else "suspect"
        return {"reply": random.choice(["Noted. This stays between us.", "Interesting. I will weigh that.", "Hm. Go on, I am listening."]),
                "tactic": t, "about": about, "wants": wants, "power": 2}

    async def bots(self, day):
        """AI players work the Juror too. No model call: just a nudge, like a whisper nobody sees."""
        room = self.room
        for b in [b for b in room.living() if b.bot and random.random() < .4]:
            await asyncio.sleep(random.uniform(1, 6))
            if room.day != day or room.phase not in ("discuss", "vote") or not b.alive: return
            t = room.bot_target(b, [q for q in room.living() if q is not b])
            if t: self.push(t.id, random.uniform(2, 6))

    # ---------- public ----------
    def evidence(self, p):
        e = []
        if p.heat_log:          # one coarse glance: a whole-game average would expose the AI mafia's faint nerves
            h = p.heat_log[-1]; e.append("looks calm" if h < 30 else "looks edgy" if h < 55 else "looks tense")
        if p.caught: e.append("camera caught: " + ", ".join(p.caught[-2:]).lower())
        if p.voted: e.append(p.voted)
        s = self.sway.get(p.id, 0)
        if s > 8: e.append("your gut: something feels off")
        elif s < -8: e.append("your gut: you like them")
        return f"{p.name}: " + ("; ".join(e) or "quiet so far")

    async def assess(self, day):
        room = self.room; al = room.living()
        d = await room.brain.juror_public({p.name: self.evidence(p) for p in al}, room.facts[-4:],
                                          [f"{c['n']}: {c['x']}" for c in room.chat[-8:]], day)
        if room.day != day or room.phase != "discuss": return
        for p in al:
            got = (d or {}).get("scores", {}).get(p.name)
            look = p.heat_log[-1] if p.heat_log else 20
            self.doubt[p.id] = .4*self.doubt.get(p.id, 35) + .6*(got["doubt"] if got else random.uniform(18, 48) + look*.2 + 4*len(p.caught[-2:]))
            self.why[p.id] = (got or {}).get("why") or (p.caught[-1] if p.caught else "Nothing solid yet")
        self.publish(); top = room.players[self.board[0]["id"]]
        say = (d or {}).get("say", "")
        if not say or LEAKY.search(say):
            say = f"I have {top.name} at {self.board[0]['d']} out of 100. {self.why[top.id]}. {room.players[self.board[-1]['id']].name} worries me least."
        for b in al:          # the AI players listen to it as well
            if b.bot and b.role != "mafia" and b is not top: b.sus[top.id] = b.sus.get(top.id, 0) + self.board[0]["d"]/160
        await room.cast({"t": "board", "board": self.board}); await self.speak(say)

    async def discuss(self, day):
        """Speaks twice per discussion at most: an early read and a late one."""
        self.room.spawn(self.bots(day))
        await asyncio.sleep(min(14, self.room.total*.2)); await self.assess(day)
        wait = self.room.ends - time.time() - max(12, self.room.total*.22)
        if wait > 8: await asyncio.sleep(wait); await self.assess(day)

    async def answer(self, who, text):
        """Someone said its name at the table."""
        room = self.room
        if time.time() - self.last_reply < 12: return
        self.last_reply = time.time(); phase = room.phase
        say = await room.brain.juror_answer(who.name, text, [self.evidence(p) for p in room.living()][:12],
                                            [f"{c['n']}: {c['x']}" for c in room.chat[-6:]])
        if not say or LEAKY.search(say): say = f"What reaches me stays with me, {who.name}. Watch the board."
        if room.phase == phase: await self.speak(say)

    def decide(self, acc):
        if not self.vote: self.vote = "guilty" if self.score(acc.id) >= 50 else "innocent"
        return self.vote

    async def judge(self, acc, day):
        await asyncio.sleep(min(6, self.room.total*.4))
        if self.room.phase != "judge" or self.room.day != day: return
        v = self.decide(acc); s = self.score(acc.id)
        await self.room.cast({"t": "jurorvote", "vote": v})
        await self.speak(f"{acc.name} sits at {s} out of 100 for me. I vote {v}.")
