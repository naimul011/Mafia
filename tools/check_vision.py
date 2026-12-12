"""Run the face pipeline on image files: .venv/bin/python -m tools.check_vision a.jpg b.jpg"""
import sys, time, cv2, numpy as np, torch
from server.vision import Vision
t=time.time(); v=Vision(); print(f"loaded {time.time()-t:.1f}s", v.providers[0], "FLAME", bool(v.flame))
ims=[cv2.imread(p) for p in sys.argv[1:]]; v.analyze(ims,[True]*len(ims),[True]*len(ims))
rs=v.analyze(ims,[True]*len(ims),[True]*len(ims))
for p,r in zip(sys.argv[1:],rs):
    if not r: print(p,"NO FACE"); continue
    top=sorted(r["au"].items(),key=lambda x:-x[1])[:7]
    print(p.split("/")[-1], max(r["emotion"],key=r["emotion"].get), f"V{r['valence']:.2f} A{r['arousal']:.2f} jaw{r['jaw']:.2f} |e|{np.linalg.norm(r['expr']):.1f}", [f"{a}:{x:.2f}" for a,x in top])
E_=np.stack([r["embedding"] for r in rs if r]); print(np.round(E_@E_.T,2))
for n in (1,4,10):
    b=(ims*10)[:n]; t=time.time()
    for _ in range(10): v.analyze(b)
    w=time.time(); [v.analyze(b,None,[True]*n) for _ in range(10)]
    print(f"batch {n}: watching {(w-t)*100:.1f} ms, triggered {(time.time()-w)*100:.1f} ms")
print(f"VRAM {torch.cuda.memory_reserved()/1e9:.1f} GB")
