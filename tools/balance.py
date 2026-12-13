"""Time-compressed games to check win rates: .venv/bin/python -m tools.balance"""
import asyncio, random, types
from collections import Counter
from server import game, juror
X = 400.0
real = asyncio.sleep
shim = types.ModuleType("a"); shim.__dict__.update(asyncio.__dict__); shim.sleep = lambda s: real(s/X); game.asyncio = shim
orig = asyncio.wait_for
shim.wait_for = lambda f, t: orig(f, t/X if t else t)
juror.asyncio = shim; game.time = juror.time = types.SimpleNamespace(time=lambda: asyncio.get_running_loop().time()*X)
class Brain:
    ok = True; usage = {}
    async def speak(self, b, c): await real(.6/X); return {"say": "Hm, I wonder about that.", "mood": "neutral", "suspect": c["target"] or random.choice([n for n in c["alive"] if n != b.name])}
    async def juror_verdict(self, *a): return None
    async def juror_public(self, ev, *a): await real(1/X); return None       # falls back to the Juror's own arithmetic
class WS:
    async def send_json(self, m): pass
async def one(n, level=2):
    r = game.Room("X", Brain(), types.SimpleNamespace(record=lambda *a: None, profile=lambda *a: None), lambda r: None); r.seats = n; r.level = level
    h = r.add("Me"); h.ws = WS(); r.host = h.id; await r.start(); h.bot = True; h.persona = "x"; await r.task
    for t in list(r.bg): t.cancel()
    return r.winner, r.day
async def main():
    for level, word in ((1, "easy"), (2, "normal"), (3, "hard")):
      print(word)
      for n in (3, 4, 5, 6, 7, 8, 10, 12, 15, 20):
        rs = []
        for _ in range(3): rs += await asyncio.gather(*(one(n, level) for _ in range(50)))
        c = Counter(w for w, _ in rs); print(f"{n:2d} seats: town {c['town']/1.5:.0f}%  avg {sum(d for _, d in rs)/len(rs):.1f} days")
asyncio.run(main())
