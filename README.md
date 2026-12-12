# Mafia

A webcam Mafia party game for 3 to 20 players. Any number can be human; AI players fill the rest.

## Play
    ./play            # on this PC, opens http://localhost:7777
    ./play --share    # also opens a temporary public https link for friends

### On Android
1. Friends install [Mafia.apk](https://github.com/naimul011/Mafia/releases/latest/download/Mafia.apk) once. Android will ask them to allow installs from the browser.
2. You run `./play --share` and send them the link it prints. It is new every time.
3. They share your message to Mafia, or copy the link and press Paste in the app. Opening the link in Chrome also shows "Open in the Mafia app".

The game runs on the host's PC, so the host must keep `./play --share` open. If a phone network blocks direct video, pictures and voice clips go through the host instead.
The APK is built by GitHub Actions from `android/` (see `android/build.sh`). To let updates install over old versions, add a signing key as the
repository secrets `KEYSTORE_B64` and `KEYSTORE_PASS`.

### Other devices
Friends open the link in any modern browser, or run the untested Windows app built from `client/` (paste the link).
`--share` sends traffic through a free Cloudflare tunnel. Anyone with the link can open a table, so share it only with friends.

## What runs where
| Job | Model | Where |
|---|---|---|
| Identity | ArcFace R100 + SCRFD | host GPU |
| Always-on trigger | EmotiEffNet-B0 (4M parameters) plus browser face landmarks | host GPU, browser |
| Only when triggered: 41 facial muscles, 3D head | OpenGraphAU (Swin-S), SHeaP | host GPU |
| AI players, still reads, the Neural Juror | Gemma through Ollama | host GPU |
| Speech to text | Whisper large-v3-turbo | host GPU |
| Background filter, face position | MediaPipe | each browser |

No paid API is called. The big models only see a still when a trigger crosses the host's threshold
(Off, Rare, Normal, Often: 0, 1, 2 or 4 stills per player per day) or when someone is on trial. The still and its reading go into the chat.

## The Neural Juror
An AI that scores how much it doubts everyone, speaks up twice per discussion, and holds one vote at each trial.
Each player can whisper to it three times a day. It has three random weaknesses (flattery, statistics, gossip...) and one thing it hates;
one more weakness becomes public each day. Whisper text is never sent to other players or used in its public prompts: it only moves a hidden score.

## Settings (environment variables)
`MAFIA_MODEL` (default gemma4:26b, any Ollama vision model) · `MAFIA_WHISPER` · `PORT` · `MAFIA_DB` ·
`MAFIA_ICE` (JSON list of STUN/TURN servers; add a TURN server if some friends cannot see each other)

## Optional: full 3D head in face reports
Register at https://flame.is.tue.mpg.de, download FLAME 2020, and put `generic_model.pkl` in `models/flame/`.
Without it, reports show the 3D face mesh captured in the browser.

## Privacy
Emails and face profiles live only in `data/mafia.db` on the host PC. Players can delete theirs under Camera.
Camera frames are analysed in memory and never saved. Heat measures visible tension, not lies.

## Licences
ArcFace weights, SHeaP (CC BY-NC) and FLAME 2020 are for non-commercial use. Replace them before charging money or running ads.

## Checks
    .venv/bin/python -m tools.balance                       # win rates per table size
    MAFIA_FAST=1 .venv/bin/uvicorn server.main:app --port 7778 & .venv/bin/python -m tools.simulate 7778
    .venv/bin/python -m tools.check_vision photo.jpg
    .venv/bin/python -m tools.check_brain photo.jpg
    .venv/bin/python -m tools.check_juror                   # sway it, then try to make it leak
