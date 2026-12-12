"""Local player profiles. Emails and face embeddings stay in data/mafia.db on the host PC."""
import sqlite3, threading, time
from pathlib import Path
import numpy as np

MATCH = .40   # ArcFace cosine; same person is typically > .6, strangers < .2


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False); self.lock = threading.Lock()
        path.chmod(0o600)
        with self.lock, self.db:
            self.db.execute("""CREATE TABLE IF NOT EXISTS players(email TEXT PRIMARY KEY, name TEXT, embedding BLOB,
                games INT DEFAULT 0, wins INT DEFAULT 0, created REAL)""")

    def face(self, email):
        with self.lock: r = self.db.execute("SELECT embedding FROM players WHERE email=?", (email,)).fetchone()
        return np.frombuffer(r[0], np.float32) if r and r[0] else None

    def stats(self, email):
        with self.lock: r = self.db.execute("SELECT games,wins FROM players WHERE email=?", (email,)).fetchone()
        return {"games": r[0], "wins": r[1]} if r else {"games": 0, "wins": 0}

    def enroll(self, email, name, emb):
        with self.lock, self.db:
            self.db.execute("""INSERT INTO players(email,name,embedding,created) VALUES(?,?,?,?)
                ON CONFLICT(email) DO UPDATE SET name=excluded.name, embedding=excluded.embedding""",
                (email, name, emb.astype(np.float32).tobytes(), time.time()))

    def record(self, email, won):
        with self.lock, self.db:
            self.db.execute("UPDATE players SET games=games+1, wins=wins+? WHERE email=?", (int(won), email))

    def forget(self, email):
        with self.lock, self.db: return self.db.execute("DELETE FROM players WHERE email=?", (email,)).rowcount > 0
