"""Runs on GitHub's emulator: installs the app, joins a real table through it and deals the cards."""
import re, subprocess, sys, time
import xml.etree.ElementTree as ET
def adb(*a): return subprocess.run(["adb", *a], capture_output=True, timeout=90).stdout
def shot(n): open(f"shots/{n}.png", "wb").write(adb("exec-out", "screencap", "-p"))
def nodes():
    raw = adb("exec-out", "uiautomator", "dump", "/dev/tty").decode(errors="ignore"); i, j = raw.find("<hierarchy"), raw.rfind("</hierarchy>")
    return [n.attrib for n in ET.fromstring(raw[i:j+12]).iter("node")] if i >= 0 and j > 0 else []
def words(): return " | ".join(t for n in nodes() for t in [n["text"] or n["content-desc"]] if t)
def tap(pattern, tries=45, hint=False):
    for _ in range(tries):
        ns = nodes()
        for n in ns:      # the slow emulator's own "isn't responding" box
            if n["text"] == "Close app" and n["package"] != "party.mafia.table":
                a, b, c, d = map(int, re.findall(r"\d+", n["bounds"])); adb("shell", "input", "tap", str((a+c)//2), str((b+d)//2)); time.sleep(3)
        for n in ns:
            if re.search(pattern, " ".join([n["text"], n["content-desc"], n.get("hint", ""), n["resource-id"]]), re.I) and n["package"] == "party.mafia.table":
                a, b, c, d = map(int, re.findall(r"\d+", n["bounds"]))
                if c > a and d > b: adb("shell", "input", "tap", str((a+c)//2), str((b+d)//2)); return True
        time.sleep(2)
    fail(f"never saw {pattern}")
def fail(why):
    shot("failed"); log = adb("logcat", "-d", "-s", "MafiaWeb:E", "AndroidRuntime:E").decode(errors="ignore")[-900:]
    log += " // START: " + started + " // SYSTEM: " + "\n".join(l[19:260] for l in adb("logcat", "-d").decode(errors="ignore").splitlines() if re.search(r"party\.mafia", l) and re.search(r"ActivityManager|ActivityTaskManager|DEBUG|Zygote|chromium|lowmemory", l))[-1600:]
    print("::error::" + (why + " // SCREEN: " + words()[:1200] + " // LOG: " + log).replace("\n", "%0A")); sys.exit(1)
adb("shell", "pm", "disable-user", "--user", "0", "com.google.android.apps.nexuslauncher"); time.sleep(60)
adb("install", "-r", "Mafia.apk"); adb("reverse", "tcp:7777", "tcp:7777")
for p in ("CAMERA", "RECORD_AUDIO"): adb("shell", "pm", "grant", "party.mafia.table", f"android.permission.{p}")
START = "am start -W -n party.mafia.table/.MainActivity -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'Join my Mafia table: http://localhost:7777/'"
started = adb("shell", START).decode()
time.sleep(8); shot("1-link"); tap("Join the table")
time.sleep(20); shot("2-door"); tap(r"What they.ll call you|^name$|\bname\b"); adb("shell", "input", "text", "Robin"); adb("shell", "input", "keyevent", "61"); time.sleep(1)

for _ in range(4):
    for part in ("robin", "@", "example", ".com"): adb("shell", "input", "text", part); time.sleep(2)
    if any(n["text"] == "robin@example.com" for n in nodes()): break
    for _ in range(40): adb("shell", "input", "keyevent", "67")
adb("shell", "input", "keyevent", "111"); time.sleep(2); tap("Take a seat")
time.sleep(25); shot("3-camera"); 
for _ in range(6):
    tap("^\\s*Done"); time.sleep(8)
    if "Deal the cards" in words(): break
shot("4-lobby"); tap("Deal the cards")
time.sleep(14); shot("5-role"); tap("Got it", 3) if "Got it" in words() else None
for _ in range(20):
    time.sleep(4); w = words()
    if re.search("Discussion|found dead|warning shot|doctor got there|Night 1", w): break
else: fail("the game did not start")
time.sleep(6); shot("6-game")
log = adb("logcat", "-d", "-s", "MafiaWeb:E", "AndroidRuntime:E").decode(errors="ignore")
ver = re.search(r"versionName=(\S+)", adb("shell", "dumpsys package com.google.android.webview").decode()) or [0, "?"]
print("::notice::Played into a game on WebView " + ver[1] + " // " + w[:700].replace("\n", " ") + " // errors: " + log[-700:].replace("\n", "%0A"))
