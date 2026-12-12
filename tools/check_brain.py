"""Try bot lines and one snapshot read: .venv/bin/python -m tools.check_brain face.jpg"""
import asyncio, sys, time
from types import SimpleNamespace as NS
from server.brain import Brain, PERSONAS
async def main():
    b=Brain(); t=time.time(); print("warm",await b.warm(),f"{time.time()-t:.1f}s")
    names=["Alex","Sam"]+[p[0] for p in PERSONAS[:5]]; chat=["Alex: I was asleep all night, I swear","Sam: Alex you said that yesterday too"]
    for (n,p),role in zip(PERSONAS[:5],["mafia","villager","detective","doctor","villager"]):
        c=dict(day=2,alive=names,partners=["Roxy"] if role=="mafia" else [],intel="Alex is NOT mafia" if role=="detective" else "",facts="Last night Mickey was killed.",reads="Sam tense (pressing lips)",chat=chat[-8:],ask="Your turn to speak.")
        t=time.time(); r=await b.speak(NS(name=n,persona=p,role=role),c); chat.append(f"{n}: {r['say']}"); print(f"{time.time()-t:.2f}s [{role}] {n}:",r)
    for f in sys.argv[1:]:
        t=time.time(); print(f"{time.time()-t:.2f}s",await b.read_snapshot(open(f,"rb").read(),["Pressing lips"]),f"{time.time()-t:.2f}s")
    print(b.usage)
asyncio.run(main())
