"""Push-to-talk transcription with Whisper on the local GPU, so bots can hear people."""
import ctypes, glob, io, os, site, threading


class Ears:
    def __init__(self):
        self.model = None; self.lock = threading.Lock(); self.failed = False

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

    def hear(self, audio: bytes, names) -> str:
        with self.lock:
            self.load()
            if not self.model: return ""
            segs, _ = self.model.transcribe(io.BytesIO(audio), beam_size=1, vad_filter=True, condition_on_previous_text=False,
                                            initial_prompt="Mafia game. Players: " + ", ".join(names))
            return " ".join(s.text.strip() for s in segs if s.no_speech_prob < .6)[:240]
