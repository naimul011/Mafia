"""GPU face pipeline. Every frame goes through, in one batch:

  SCRFD        face + 5 keypoints            (onnx, CUDA)
  ArcFace R100 512-d identity embedding      (onnx, CUDA, only when asked)
  OpenGraphAU  41 facial action units        (torch, CUDA)
  EmotiEffNet  8 emotions, valence, arousal  (onnx, CUDA)
  SHeaP        FLAME head/jaw/expression     (torchscript, CUDA)

No frame is ever written to disk.
"""
from __future__ import annotations
import io, pickle, threading
from pathlib import Path
import cv2
import numpy as np
import torch
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"
AU_NAMES = ["AU1","AU2","AU4","AU5","AU6","AU7","AU9","AU10","AU11","AU12","AU13","AU14","AU15","AU16","AU17",
            "AU18","AU19","AU20","AU22","AU23","AU24","AU25","AU26","AU27","AU32","AU38","AU39",
            "AUL1","AUR1","AUL2","AUR2","AUL4","AUR4","AUL6","AUR6","AUL10","AUR10","AUL12","AUR12","AUL14","AUR14"]
EMOTIONS = ["anger","contempt","disgust","fear","happy","neutral","sad","surprise"]
ARC_DST = np.array([[38.2946,51.6963],[73.5318,51.5014],[56.0252,71.7366],[41.5493,92.3655],[70.7299,92.2041]],np.float32)
MEAN = torch.tensor([.485,.456,.406]).view(1,3,1,1)
STD = torch.tensor([.229,.224,.225]).view(1,3,1,1)


def decode_jpeg(buf: bytes, max_side=1280):
    """Decode untrusted bytes into a BGR image, or None."""
    if not buf or buf[:2] != b"\xff\xd8":
        return None
    try:
        img = cv2.imdecode(np.frombuffer(buf, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        return None
    if img is None or min(img.shape[:2]) < 48 or max(img.shape[:2]) > max_side:
        return None
    return img


def rodrigues(v):
    a = v.norm(dim=-1, keepdim=True).clamp_min(1e-8)
    k = v / a
    z = torch.zeros_like(k[..., 0])
    K = torch.stack([z,-k[...,2],k[...,1],k[...,2],z,-k[...,0],-k[...,1],k[...,0],z],-1).view(*v.shape[:-1],3,3)
    s, c = a.sin()[..., None], a.cos()[..., None]
    return torch.eye(3, device=v.device) + s*K + (1-c)*(K@K)


class _Ch:
    """Stand-in for chumpy arrays so the FLAME pickle loads without chumpy."""
    def __setstate__(self, s): self.__dict__.update(s)
    def __array__(self, dtype=None, copy=None): return np.asarray(self.x, dtype=dtype)


class _FlameUnpickler(pickle.Unpickler):
    OK = ("numpy", "scipy.sparse")
    def find_class(self, mod, name):
        if mod.startswith("chumpy"): return _Ch
        if mod.split(".")[0] in ("numpy", "scipy"): return super().find_class(mod, name)
        if (mod, name) in (("copy_reg","_reconstructor"),("copyreg","_reconstructor"),
                           ("__builtin__","object"),("builtins","object")): return super().find_class(mod, name)
        raise pickle.UnpicklingError(f"refusing {mod}.{name}")


class Flame:
    """FLAME decoder. Optional: needs the user's own licensed generic_model.pkl."""
    def __init__(self, path: Path, dev):
        d = _FlameUnpickler(io.BytesIO(path.read_bytes()), encoding="latin1").load()
        t = lambda k: torch.tensor(np.array(d[k], dtype=np.float32), device=dev)
        self.v, self.sd, self.pd, self.w = t("v_template"), t("shapedirs"), t("posedirs"), t("weights")
        J = d["J_regressor"]
        self.J = torch.tensor(np.asarray(J.toarray() if hasattr(J, "toarray") else J, np.float32), device=dev)
        self.faces = np.asarray(d["f"]).astype(np.uint16)
        self.parents = [-1] + [int(x) for x in np.asarray(d["kintree_table"])[0][1:]]

    def __call__(self, shape, expr, jaw):
        """Posed only by the jaw: the dossier viewer turns the head itself."""
        n_e = self.sd.shape[-1] - 300
        v = self.v + torch.einsum("vck,k->vc", self.sd[..., :300], shape[:300]) \
                   + torch.einsum("vck,k->vc", self.sd[..., 300:], expr[:n_e])
        J = self.J @ v
        R = torch.eye(3, device=v.device).repeat(5, 1, 1)
        R[2] = rodrigues(jaw[None])[0]
        v = v + torch.einsum("vck,k->vc", self.pd, (R[1:] - torch.eye(3, device=v.device)).flatten())
        # Only joint 2 (jaw) rotates and it has no children, so skinning is one blend.
        jv = (v - J[2]) @ R[2].T + J[2]
        w = self.w[:, 2:3]
        return v * (1 - w) + jv * w


class Vision:
    def __init__(self, device="cuda"):
        import onnxruntime as ort
        ort.set_default_logger_severity(3)
        self.dev = torch.device(device if torch.cuda.is_available() else "cpu")
        prov = [("CUDAExecutionProvider", {"cudnn_conv_algo_search": "HEURISTIC"})] if self.dev.type == "cuda" else []
        mk = lambda p: ort.InferenceSession(str(p), providers=prov + ["CPUExecutionProvider"])
        self.det = mk(MODELS/"arcface/scrfd_10g_bnkps.onnx")
        self.arc = mk(MODELS/"arcface/glintr100.onnx")
        self.emo = mk(MODELS/"enet_b0_8_va_mtl.onnx")
        self.providers = self.det.get_providers()
        self.sheap = torch.jit.load(str(MODELS/"sheap_expressive.pt"), map_location=self.dev).eval()
        from .vendor.opengraphau.ANFL import MEFARG
        net = MEFARG(27, 14, "swin_transformer_small")
        sd = torch.load(MODELS/"opengraphau_swin_s.pth", map_location="cpu", weights_only=True)["state_dict"]
        miss = net.load_state_dict({k.removeprefix("module."): v for k, v in sd.items()}, strict=False)
        if [k for k in miss.missing_keys if "relative_position" not in k and "attn_mask" not in k]:
            raise RuntimeError(f"OpenGraphAU weights incomplete: {miss.missing_keys[:5]}")
        self.au = net.to(self.dev).eval()
        flame = next((MODELS/"flame").glob("*.pkl"), None) if (MODELS/"flame").exists() else None
        self.flame = None
        if flame:
            try: self.flame = Flame(flame, self.dev)
            except Exception as e: print("[vision] could not load FLAME:", e)
        self.lock = threading.Lock()

    # ---- detection -------------------------------------------------------
    def detect(self, img, size=320, thr=.5):
        """Largest face -> (box, kps, score) or None."""
        h, w = img.shape[:2]
        s = size / max(h, w)
        canvas = np.zeros((size, size, 3), np.uint8)
        r = cv2.resize(img, (round(w*s), round(h*s)))
        canvas[:r.shape[0], :r.shape[1]] = r
        x = (canvas[..., ::-1].astype(np.float32) - 127.5) / 128
        out = self.det.run(None, {self.det.get_inputs()[0].name: x.transpose(2,0,1)[None]})
        best = None
        for i, st in enumerate((8, 16, 32)):
            sc, bb, kp = (o.reshape(-1, n) for o, n in zip((out[i], out[i+3], out[i+6]), (1, 4, 10)))
            g = size // st
            cy, cx = np.mgrid[:g, :g]
            c = np.repeat(np.stack([cx, cy], -1).reshape(-1, 2) * st, 2, 0).astype(np.float32)
            for j in np.nonzero(sc[:, 0] > thr)[0]:
                d = bb[j]*st
                box = np.array([c[j,0]-d[0], c[j,1]-d[1], c[j,0]+d[2], c[j,1]+d[3]])
                rank = (box[2]-box[0]) * (box[3]-box[1]) * float(sc[j, 0])
                if best is None or rank > best[0]:
                    best = (rank, box/s, (kp[j].reshape(5,2)*st + c[j])/s, float(sc[j, 0]))
        return best and best[1:]

    @staticmethod
    def crop(img, box, scale, size):
        cx, cy = (box[0]+box[2])/2, (box[1]+box[3])/2
        half = max(box[2]-box[0], box[3]-box[1]) * scale / 2
        k = size / (2*half)
        M = np.array([[k,0,size/2-cx*k],[0,k,size/2-cy*k]], np.float32)
        return cv2.warpAffine(img, M, (size, size), borderMode=cv2.BORDER_REPLICATE)

    # ---- batch -----------------------------------------------------------
    @torch.inference_mode()
    def analyze(self, imgs, want_id=None, deep=None):
        """imgs: list of BGR arrays -> list of dict | None (no face).
        Only the face detector and the 4M-parameter emotion net run on every frame. `deep` frames, the ones a
        trigger asked for, also get the 41 facial muscles and the 3D head."""
        n = len(imgs)
        want_id, deep = want_id or [False]*n, deep or [False]*n
        with self.lock:
            dets = [self.detect(i) for i in imgs]
            idx = [i for i, d in enumerate(dets) if d]
            res = [None]*n
            if not idx: return res
            face = np.stack([self.crop(imgs[i], dets[i][0], 1.15, 224) for i in idx])[..., ::-1].copy()
            ft = torch.from_numpy(face).permute(0,3,1,2).float()/255
            fn = (ft - MEAN)/STD
            emo = np.concatenate([self.emo.run(None, {self.emo.get_inputs()[0].name: f[None]})[0] for f in fn.numpy()])
            p = np.exp(emo[:, :8] - emo[:, :8].max(1, keepdims=True)); p /= p.sum(1, keepdims=True)
            dk = [k for k, i in enumerate(idx) if deep[i]]
            if dk:
                with torch.autocast(self.dev.type, dtype=torch.float16, enabled=self.dev.type == "cuda"):
                    aus = self.au(fn[dk].to(self.dev))
                aus = aus.float().clamp(0, 1).cpu().numpy()
                head = np.stack([self.crop(imgs[idx[k]], dets[idx[k]][0], 1.6, 224) for k in dk])[..., ::-1].copy()
                sh = self.sheap((torch.from_numpy(head).permute(0,3,1,2).float()/255).to(self.dev))
            for k, i in enumerate(idx):
                r = {"score": dets[i][2], "box": [float(v) for v in dets[i][0]],
                     "emotion": {e: float(v) for e, v in zip(EMOTIONS, p[k])},
                     "valence": float(np.clip(emo[k, 8], -1, 1)), "arousal": float(np.clip(emo[k, 9], -1, 1))}
                if want_id[i]: r["embedding"] = self.embed(imgs[i], dets[i][1])
                if deep[i]:
                    j = dk.index(k); expr, jaw = sh["expr"][j].float(), sh["jaw_pose"][j].float()
                    r.update(au={a: float(v) for a, v in zip(AU_NAMES, aus[j])}, jaw=float(jaw.norm()), expr=expr.cpu().numpy())
                    if self.flame: r["mesh"] = self.flame(sh["shape_from_facenet"][j].float(), expr, jaw).cpu().numpy()
                res[i] = r
            return res

    def embed(self, img, kps):
        M, _ = cv2.estimateAffinePartial2D(kps.astype(np.float32), ARC_DST, method=cv2.LMEDS)
        if M is None: return None
        a = cv2.warpAffine(img, M, (112, 112))[..., ::-1].astype(np.float32)
        x = ((a - 127.5)/127.5).transpose(2,0,1)[None]
        e = self.arc.run(None, {self.arc.get_inputs()[0].name: x})[0][0]
        return (e/np.linalg.norm(e)).astype(np.float32)
