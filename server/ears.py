"""Live speech to text with Whisper on the local GPU: captions for people, and how AI players hear."""
import ctypes, difflib, glob, os, re, site, threading
from pathlib import Path
import numpy as np

RATE = 16000
# Spoken languages a player can pick. Only ones whose captions came out usable when tried; "xx" talks without captions.
LANGS = {"en", "bn", "hi", "ur", "ar", "es", "fr", "de", "pt", "it", "nl", "ru", "uk", "pl", "tr", "fa", "id", "ms", "vi", "th", "tl", "zh", "ja", "ko",
         "kn", "el", "he", "sv", "no", "da", "fi", "cs", "sk", "hu", "ro", "bg", "sr", "hr", "af", "xx"}
OWN = {"bn": Path(__file__).resolve().parent.parent/"models"/"whisper-bn"}      # languages Whisper needs help with: tools/get_bengali.sh
MISSING = [k for k, p in OWN.items() if not (p/"model.bin").exists()]
# Lines Whisper is known to invent when it is given near-silence.
GHOSTS = re.compile(r"^\W*(thank(s| you)( so much| very much)?( for watching)?|you|bye( bye)?|okay|please subscribe.*|subtitles? by.*|.*amara\.org.*|\.+)\W*$", re.I)
_i = np.arange(256, dtype=np.int32) ^ 0xFF      # mu-law table
_m = (((_i & 0x0F) << 3) + 0x84) << ((_i & 0x70) >> 4)
ULAW = np.where(_i & 0x80, 0x84 - _m, _m - 0x84).astype(np.float32) / 32768


def pcm(ulaw: bytes) -> np.ndarray: return ULAW[np.frombuffer(ulaw, np.uint8)]
def same(a: str, b: str, loose=False) -> bool:
    """Did one microphone just pick up what somebody else said through the speakers?"""
    a, b = (re.sub(r"\W+", " ", x.lower()).strip() for x in (a, b))
    if len(a) < 8 or len(b) < 8: return False
    return difflib.SequenceMatcher(None, a, b).ratio() > (.5 if loose else .72) or (len(a) > 14 and a in b)


class Ears:
    def __init__(self):
        self.model = None; self.own = {}; self.lock = threading.Lock(); self.failed = False

    def load(self):
        if self.model or self.failed: return
        try:
            for d in site.getsitepackages():      # reuse the CUDA libraries PyTorch ships
                for pat in ("cublas/lib/libcublasLt.so.12", "cublas/lib/libcublas.so.12", "cudnn/lib/libcudnn.so.9"):
                    for f in glob.glob(f"{d}/nvidia/{pat}"): ctypes.CDLL(f, mode=ctypes.RTLD_GLOBAL)
            from faster_whisper import WhisperModel
            self.model = WhisperModel(os.environ.get("MAFIA_WHISPER", "large-v3-turbo"), device="cuda", compute_type="float16")
        except Exception as e:
            self.failed = True; print("[ears] speech-to-text unavailable:", e)

    def hear(self, ulaw: bytes, names, lang="en", final=True) -> str | None:
        """None means the GPU was busy. Only a live caption gives way; finished sentences always wait their turn."""
        if not self.lock.acquire(blocking=final): return None
        try:
            self.load()
            if not self.model: return ""
            model = self.model
            if lang in OWN:
                if lang not in self.own:
                    from faster_whisper import WhisperModel
                    self.own[lang] = WhisperModel(str(OWN[lang]), device="cuda", compute_type="float16")
                model = self.own[lang]; names = []
            hint = ", ".join(names); hint = "Mafia game. Players: " + hint if lang == "en" else hint
            segs, _ = model.transcribe(pcm(ulaw), language=lang, beam_size=3 if final else 1, vad_filter=True, condition_on_previous_text=False,
                                            without_timestamps=True, initial_prompt=hint or None)
            text = " ".join(s.text.strip() for s in segs if s.no_speech_prob < .6 and s.avg_logprob > (-.9 if final else -1.2) and s.compression_ratio < 2.6).strip()
        finally: self.lock.release()
        if GHOSTS.match(text) and len(ulaw) < RATE*2.2 or text and hint and (text in hint or text.startswith("Mafia game. Players")): return ""
        return text[:400]
