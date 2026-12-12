"""Turns raw face readings into the in-game "Heat" meter and readable tells.

Heat compares a player with *their own* calm baseline. It measures visible tension, not lying:
no face model can detect lies reliably, and the UI says so. It never sees anyone's role.
"""
from __future__ import annotations
import math, time
from collections import deque

# signal: (weight, label when high)
SIGNALS = {
    "lip_press":   (1.3, "Pressing lips"),
    "fake_smile":  (1.4, "Smile without the eyes"),
    "asymmetry":   (1.0, "One-sided expression"),
    "brow":        (0.9, "Brow tension"),
    "chin":        (0.7, "Chin tightening"),
    "fear":        (1.3, "Flash of fear"),
    "contempt":    (1.0, "Hint of contempt"),
    "arousal":     (0.8, "Heightened arousal"),
    "blink":       (1.1, "Blinking fast"),
    "gaze":        (1.1, "Eyes darting"),
    "head":        (0.6, "Restless head"),
}
# Emotions worth waking the big models for, and what the chat card calls them.
FLASH = {"fear": "Flash of fear", "surprise": "Caught off guard", "anger": "Flash of anger", "contempt": "Smug for a second",
         "disgust": "Look of disgust", "sad": "Face fell"}
FLOOR = {"blink": 6.0, "gaze": .05, "head": .03}   # smallest std we believe, per signal
WARMUP = 12


def extract(r: dict, live: dict) -> dict:
    """Every frame: emotions from the host's small net, muscle movement from the landmark model in the browser."""
    em, g = r["emotion"], lambda k: live.get(k, 0)
    return {
        "lip_press": g("press"), "fake_smile": max(0, g("smile") - 1.5*g("squint")), "asymmetry": g("asym"),
        "brow": g("brow"), "chin": g("chin"), "fear": em["fear"], "contempt": em["contempt"], "arousal": r["arousal"],
        "blink": live.get("blink", 0), "gaze": live.get("gaze", 0), "head": live.get("head", 0)}


class TellTracker:
    def __init__(self):
        self.n = 0; self.mean = {}; self.var = {}
        self.heat = 0.0; self.cues = []; self.history = deque(maxlen=240)
        self.peak = (0.0, "", 0.0)
        self.base = {}; self.held = {}; self.val = deque(maxlen=5); self.trigger = None     # (label, strength 0..1)

    def watch(self, r):
        """The cheap trigger. Compares with the player's own usual face and needs two frames in a row."""
        em, hits = r["emotion"], {}
        for k, label in FLASH.items():
            b = self.base.get(k, em[k]); a = max(1/self.n, 1/120); self.base[k] = b + a*(em[k]-b)
            if em[k] > .4: hits[label] = em[k] - b
        self.val.append(r["valence"])
        hits["Mood swing"] = abs(self.val[-1] - self.val[0])/1.4
        hits["Heat spike"] = self.heat/125
        now = {k: s for k, s in hits.items() if s > .3}
        both = {k: min(s, self.held[k]) for k, s in now.items() if k in self.held}
        self.held = now
        self.trigger = max(both.items(), key=lambda x: x[1]) if both and self.n > WARMUP else None

    def update(self, r: dict, live: dict) -> dict:
        x = extract(r, live)
        self.n += 1
        # Learn quickly at first, then drift slowly so a whole game of nerves is not "normal".
        a = max(1/self.n, 1/150)
        score, cues = 0.0, []
        for k, v in x.items():
            m, s2 = self.mean.get(k, v), self.var.get(k, 0.0)
            z = (v - m) / max(math.sqrt(s2), FLOOR.get(k, .10))
            if self.n > WARMUP and z > 1:
                c = SIGNALS[k][0] * min(z, 3.5)
                score += c
                if z > 1.5: cues.append((c, SIGNALS[k][1]))
            d = v - m
            self.mean[k] = m + a*d
            self.var[k] = (1-a) * (s2 + a*d*d)
        target = 100 * (1 - math.exp(-score/5.5))
        self.heat += (.45 if target > self.heat else .18) * (target - self.heat)
        self.cues = [c for _, c in sorted(cues, reverse=True)[:3]]
        now = time.time(); self.history.append((now, self.heat))
        if self.heat > self.peak[0]: self.peak = (self.heat, self.cues[0] if self.cues else "", now)
        self.watch(r)
        top = max(r["emotion"], key=r["emotion"].get)
        return {"heat": round(self.heat), "cues": self.cues, "emotion": top, "conf": round(r["emotion"][top], 2),
                "valence": round(r["valence"], 2), "arousal": round(r["arousal"], 2), "calibrating": self.n <= WARMUP}
