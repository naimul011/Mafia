"""Player accounts, face profiles and scores. Everything stays in data/mafia.db on the host PC."""
import hashlib, hmac, json, re, secrets, sqlite3, threading, time
from pathlib import Path
import numpy as np

MATCH = .40   # ArcFace cosine; same person is typically > .6, strangers < .2
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,180}\.[^@\s]{2,24}$")
PIN = re.compile(r"[0-9]{4,8}")
RANKS = [(0, "New in town"), (200, "Errand runner"), (600, "Soldier"), (1200, "Capo"), (2500, "Consigliere"), (5000, "Underboss"), (10000, "The Don")]


def contact(raw: str) -> str | None:
    """One spelling per person: lower-case email, or phone as +digits. None when it is neither."""
    s = raw.strip().lower()
    if "@" in s: return s if EMAIL.match(s) else None
    d = re.sub(r"[\s().\-]", "", s); d = "+" + d[2:] if d.startswith("00") else d
    return d if re.fullmatch(r"\+[1-9][0-9]{7,14}", d) else None

def clean_name(raw) -> str: return re.sub(r"[^\w .'\-]", "", str(raw)).strip()[:16]
def rank(points: int) -> str: return [n for p, n in RANKS if points >= p][-1]


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False); self.lock = threading.Lock(); self.tries: dict[str, list] = {}
        path.chmod(0o600)
        with self.lock, self.db:      # "email" holds the contact, which may also be a phone number
            self.db.execute("""CREATE TABLE IF NOT EXISTS players(email TEXT PRIMARY KEY, name TEXT, embedding BLOB,
                games INT DEFAULT 0, wins INT DEFAULT 0, created REAL)""")
            have = {r[1] for r in self.db.execute("PRAGMA table_info(players)")}
            for k in ("pin", "color", "look", "lang"):
                if k not in have: self.db.execute(f"ALTER TABLE players ADD COLUMN {k} TEXT")
            self.db.execute("CREATE TABLE IF NOT EXISTS devices(key TEXT PRIMARY KEY, email TEXT, at REAL)")
            self.db.execute("""CREATE TABLE IF NOT EXISTS results(email TEXT, at REAL, role TEXT, won INT, survived INT, day INT,
                seats INT, points INT, tally TEXT)""")
            self.db.execute("CREATE INDEX IF NOT EXISTS results_by ON results(email, at)")

    # ---------- accounts ----------
    @staticmethod
    def _hash(pin, salt): return hashlib.scrypt(pin.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex()
    def _sealed(self, pin): salt = secrets.token_hex(16); return f"{salt}:{self._hash(pin, salt)}"
    @staticmethod
    def _key(key): return hashlib.sha256(str(key).encode()).hexdigest()

    def _check(self, who, pin) -> str:
        """"" when the PIN is right, "new" when this contact has none yet, otherwise what to tell the player."""
        now = time.time(); bad = self.tries[who] = [t for t in self.tries.get(who, []) if now - t < 600]
        if len(bad) >= 5: return "Too many wrong PINs. Try again in 10 minutes, or play as a guest."
        with self.lock: r = self.db.execute("SELECT pin FROM players WHERE email=?", (who,)).fetchone()
        if not r or not r[0]: return "new"
        salt, h = r[0].split(":")
        if not hmac.compare_digest(h, self._hash(pin, salt)): bad.append(now); return "That PIN doesn't match this email or phone."
        self.tries.pop(who, None); return ""

    def login(self, raw: str, pin: str, name: str) -> tuple[str, str]:
        """(error, device key). The first PIN used for a contact becomes its PIN. The key signs this device in from then on."""
        who = contact(raw)
        if not who: return "Use an email, or a phone number with its country code, like +880 1712 345678.", ""
        if not PIN.fullmatch(pin): return "Use a PIN of 4 to 8 digits.", ""
        e = self._check(who, pin)
        if e == "new":
            if len(name) < 2: return "Enter your name first.", ""
            p = self._sealed(pin)
            with self.lock, self.db: self.db.execute("""INSERT INTO players(email,name,pin,created) VALUES(?,?,?,?)
                ON CONFLICT(email) DO UPDATE SET pin=excluded.pin""", (who, name, p, time.time()))
        elif e: return e, ""
        key = secrets.token_urlsafe(32)
        with self.lock, self.db: self.db.execute("INSERT INTO devices VALUES(?,?,?)", (self._key(key), who, time.time()))
        return "", key

    def who(self, key) -> str:
        if not key: return ""
        with self.lock: r = self.db.execute("SELECT email FROM devices WHERE key=?", (self._key(key),)).fetchone()
        return r[0] if r else ""

    def logout(self, key):
        with self.lock, self.db: self.db.execute("DELETE FROM devices WHERE key=?", (self._key(key),))

    def edit(self, key, d: dict) -> tuple[str, dict]:
        """Name, colour, character and language change freely. A new contact or PIN needs the current PIN."""
        who = self.who(key)
        if not who: return "You're signed out on this device. Sign in again.", {}
        new, pin = None, None
        if d.get("contact"):
            new = contact(str(d["contact"]))
            if not new: return "Use an email, or a phone number with its country code, like +880 1712 345678.", {}
            if new == who: new = None
        if d.get("newpin"):
            pin = str(d["newpin"])
            if not PIN.fullmatch(pin): return "Use a PIN of 4 to 8 digits.", {}
        if new or pin:
            e = self._check(who, str(d.get("pin", "")))
            if e and e != "new": return "Enter your current PIN to change your email, phone or PIN." if not d.get("pin") else e, {}
        name = clean_name(d.get("name", ""))
        if "name" in d and len(name) < 2: return "Enter a name with at least 2 letters.", {}
        sealed = self._sealed(pin) if pin else None
        try:
            with self.lock, self.db:
                for k, v in {"name": name if "name" in d else None, "color": d.get("color"), "look": d.get("look"), "lang": d.get("lang"), "pin": sealed}.items():
                    if isinstance(v, str): self.db.execute(f"UPDATE players SET {k}=? WHERE email=?", (v[:200], who))      # k is one of the fixed names above
                if pin: self.db.execute("DELETE FROM devices WHERE email=? AND key<>?", (who, self._key(key)))      # a new PIN signs out every other device
                if new: 
                    self.db.execute("UPDATE players SET email=? WHERE email=?", (new, who))
                    for t in ("results", "devices"): self.db.execute(f"UPDATE {t} SET email=? WHERE email=?", (new, who))
        except sqlite3.IntegrityError: return "That email or phone already has its own profile.", {}
        return "", {"was": who, "now": new or who}

    def erase(self, key, pin) -> str:
        who = self.who(key)
        if not who: return "You're signed out on this device. Sign in again."
        e = self._check(who, pin)
        if e: return e if e != "new" else "Set a PIN first."
        with self.lock, self.db:
            for t in ("results", "devices", "players"): self.db.execute(f"DELETE FROM {t} WHERE email=?", (who,))
        return ""

    def reset_pin(self, who):
        with self.lock, self.db: return self.db.execute("UPDATE players SET pin=NULL WHERE email=?", (who,)).rowcount > 0

    # ---------- faces ----------
    def face(self, who):
        with self.lock: r = self.db.execute("SELECT embedding FROM players WHERE email=?", (who,)).fetchone()
        return np.frombuffer(r[0], np.float32) if r and r[0] else None

    def enroll(self, who, emb):
        with self.lock, self.db: self.db.execute("UPDATE players SET embedding=? WHERE email=?", (emb.astype(np.float32).tobytes(), who))

    def forget(self, who):
        with self.lock, self.db: return self.db.execute("UPDATE players SET embedding=NULL WHERE email=? AND embedding IS NOT NULL", (who,)).rowcount > 0

    # ---------- scores ----------
    def record(self, who, role, won, survived, day, seats, points, tally):
        with self.lock, self.db:
            if not self.db.execute("UPDATE players SET games=games+1, wins=wins+? WHERE email=?", (int(won), who)).rowcount: return
            self.db.execute("INSERT INTO results VALUES(?,?,?,?,?,?,?,?,?)", (who, time.time(), role, int(won), int(survived), day, seats, points, json.dumps(tally)))

    def points(self, who):
        with self.lock: return self.db.execute("SELECT COALESCE(SUM(points),0) FROM results WHERE email=?", (who,)).fetchone()[0]

    def profile(self, who) -> dict | None:
        with self.lock:
            p = self.db.execute("SELECT name,games,wins,color,look,lang,embedding IS NOT NULL FROM players WHERE email=?", (who,)).fetchone()
            rs = self.db.execute("SELECT at,role,won,survived,day,seats,points,tally FROM results WHERE email=? ORDER BY at DESC", (who,)).fetchall()
        if not p: return None
        pts = sum(r[6] for r in rs); run = best = cur = 0; roles: dict = {}; sums: dict = {}
        for r in reversed(rs):
            cur = cur + 1 if r[2] else 0; best = max(best, cur)
            g = roles.setdefault(r[1], [0, 0]); g[0] += 1; g[1] += r[2]
            for k, v in json.loads(r[7] or "{}").items(): sums[k] = sums.get(k, 0) + v
        run = cur; up = next(((n, q) for q, n in RANKS if q > pts), None); low = [q for q, _ in RANKS if pts >= q][-1]
        badges = [["First blood", "Win a game", p[2] > 0], ["Silver tongue", "Win as mafia", roles.get("mafia", [0, 0])[1] > 0],
                  ["Guardian", "Save someone as the doctor", sums.get("saves", 0) > 0], ["Sharp eye", "Find a mafia as the detective", sums.get("finds", 0) > 0],
                  ["Untouchable", "Win without dying", any(r[2] and r[3] for r in rs)], ["Good judge", "Vote guilty on 5 mafia", sums.get("hits", 0) >= 5],
                  ["On a roll", "Win 3 in a row", best >= 3], ["Regular", "Play 10 games", p[1] >= 10], ["Full house", "Win at a table of 12 or more", any(r[2] and r[5] >= 12 for r in rs)]]
        me = {}
        for side in ("mafia", "town"):      # private to the player: how they differ when they have something to hide
            g = [json.loads(r[7] or "{}") for r in rs if (r[1] == "mafia") == (side == "mafia")]; g = [x for x in g if "share" in x]
            if g: me[side] = {"games": len(g), "share": round(sum(x["share"] for x in g)/len(g), 2), "jumps": round(sum(x["jumps"] for x in g)/len(g), 1), "trials": sum(x["trials"] for x in g), "walks": sum(x["walks"] for x in g)}
        cue = max(((k[4:], v) for k, v in sums.items() if k.startswith("cue:")), key=lambda x: x[1], default=None)
        habits = {"sides": me, "cue": cue, "votes": sums.get("votes", 0), "right": sums.get("right", 0)}
        return {"habits": habits, "contact": who, "name": p[0], "color": p[3] or "", "look": p[4] or "", "lang": p[5] or "", "faceSaved": bool(p[6]), "games": p[1], "wins": p[2], "points": pts, "rank": rank(pts), "low": low, "next": up, "streak": run, "best": best,
                "roles": roles, "badges": badges, "recent": [{"at": r[0], "role": r[1], "won": r[2], "alive": r[3], "seats": r[5], "points": r[6]} for r in rs[:8]]}
