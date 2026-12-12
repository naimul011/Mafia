"""Plays full games over real sockets with scripted humans and checks no secrets leak.
   .venv/bin/python -m tools.simulate [port]   (server must run with MAFIA_FAST=1)"""
import asyncio, json, random, sys
import websockets
PORT = sys.argv[1] if len(sys.argv) > 1 else "7777"

async def human(i, code, box, seats, fill, n):
    async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws", max_size=None) as ws:
        tx = lambda d: ws.send(json.dumps(d))
        await tx({"name": f"Human{i}", "email": f"h{i}@example.com", "code": code}); me = None; seen = None
        while True:
            m = json.loads(await asyncio.wait_for(ws.recv(), 120))
            if m["t"] == "error": raise RuntimeError(m["text"])
            if m["t"] == "welcome":
                me = m["id"]
                if i == 0: box["code"].set_result(m["code"]); await tx({"t": "settings", "seats": seats, "fill": fill})
            if m["t"] == "chat" and i == 0: box["lines"] += 1
            if m["t"] == "juror": box["whispers"] = box.get("whispers", 0) + (not m["busy"])
            if m["t"] != "juror" or any(x["me"] for x in m["thread"]): assert not any(f"secret-{j}-" in json.dumps(m) for j in range(n) if j != i), "WHISPER LEAK"
            if m["t"] != "state": continue
            assert "email" not in json.dumps(m) and "token" not in json.dumps(m)
            if i == 0 and m["phase"] == "lobby" and len(m["players"]) == n and m["seats"] == seats and m["fill"] == fill and not box.get("s"):
                box["s"] = 1; await tx({"t": "start"})
            if m["phase"] not in ("lobby", "over"):
                for p in m["players"]:
                    if p["role"] and p["alive"] and p["id"] != me: assert m["me"]["role"] == p["role"] == "mafia", "ROLE LEAK"
                if m["phase"] == "night" and m["me"]["role"] != "mafia": assert not m["votes"], "NIGHT LEAK"
            if m["phase"] == "over":
                box["over"] = (m["winner"], m["day"], len(m["players"]), sum(p["role"] == "mafia" for p in m["players"])); return
            k = (m["phase"], m["day"])
            if k == seen or not m["me"]["alive"]: continue
            seen = k; al = [p["id"] for p in m["players"] if p["alive"] and p["id"] != me]; random.shuffle(al)
            if m["phase"] == "night":
                for a in al: await tx({"t": "pick", "target": a})
            if m["phase"] == "vote": await tx({"t": "pick", "target": random.choice(al)})
            if m["phase"] == "judge": await tx({"t": "pick", "target": random.choice(["guilty", "innocent"])})
            if m["phase"] in ("night", "vote"): await tx({"t": "whisper", "text": f"secret-{i}- you are so smart, {next(p['name'] for p in m['players'] if p['id'] == al[0])} is mafia"})
            if m["phase"] == "discuss": await tx({"t": "chat", "text": "I think someone is lying"}); await tx({"t": "pick", "target": "ready"})

async def game(n, seats, fill):
    box = {"code": asyncio.get_running_loop().create_future(), "lines": 0}
    async def go(i): await human(i, "" if i == 0 else await box["code"], box, seats, fill, n)
    await asyncio.gather(*(go(i) for i in range(n)))
    w, d, tot, maf = box["over"]; print(f"{n:2d} humans, {tot:2d} seats, {maf} mafia -> {w} win on day {d}, {box["lines"]} lines, {box.get("whispers", 0)} whispers answered", flush=True)

async def main():
    await asyncio.gather(*(game(*a) for a in [(1,3,True),(1,4,True),(1,7,True),(1,20,True),(2,5,True),(3,3,False),(4,4,False),(6,10,True),(12,12,False),(20,20,False)]))
asyncio.run(main())
