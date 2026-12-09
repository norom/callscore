# Callscore

Call the score, and the scoreboard follows.

A courtside padel scoreboard for Android, scored by touch **and by voice**. Wear
Bluetooth earbuds, say «счёт» and then the score as you would call it on court,
server first — «счёт ноль пятнадцать» — and the phone's screen updates. Nothing
leaves the phone unless you share the match: speech is recognised on the device, and the
app connects to nothing until you tap **Share**.

Successor to [d10_padel](https://github.com/norom/d10_padel): the same scoring
engine and screen, with the remote control replaced by speech recognised on the
phone (Vosk, Russian small model, closed vocabulary).

**Status (v0.4.0):** in use. Earbud microphone, on-device recognition and voice scoring
confirmed through a full match on court with a Galaxy S22 Ultra (Android 16) and
Panasonic RB-F10 earbuds. The checks it went through are in
[`docs/on-court-spike.md`](docs/on-court-spike.md).

## Install

Download `callscore-<version>.apk` from the
[latest release](https://github.com/norom/callscore/releases/latest) and open it on
the phone (Android 12 or newer; it is not on Play, so allow installing from this
source). On first launch allow the microphone and nearby devices. Put the earbuds in,
open **Voice** in the top bar: the second line should read `Earbuds: …` and the dot
next to Voice turns yellow-green. Then say «счёт ноль пятнадцать».

Touch works too: **+ Team A**, **Undo**, **+ Team B**, and **New match** to choose who
serves first and the format: **Unlimited sets**, the default, where the score never ends
the match and you play on until **End match**; **Best of 3**; or **Americano**, which is
scored by touch only. The same sheet has a box for each team's name (for example
«Петя / Ваня»), filled in with the last match's names; leave it empty for Team A and
Team B. The names show on the board, in the result and on the shared page.

The padlock in the top bar makes the screen ignore touches, so a pocket or a stray hand
cannot change the match. Voice carries on as normal, and the lock is still on after the app
is closed and opened again. Hold the padlock for two seconds to unlock. Android's own home
and back gestures still work while locked, and voice stops when the app leaves the screen.

When the match is over the board shows the result: sets in the big numbers, and the
games of each set across the net — `6:3 4:6 6:4`, left-hand team first. **End match**
in the top bar does the same for a match that stops before the score decides it, the
set in progress included (`6:2 4:6 3:1`), after asking whether you mean it. Scoring and
voice are locked from then on, even after closing the app; **Resume** takes an ended
match up where it stopped, and the result stays on screen until **New match**.

## Sharing

**Share** in the top bar (a share symbol on a narrow screen) lets friends watch the
match on their own phones. The first tap turns sharing on and opens Android's share menu
with a link to send by Telegram, WhatsApp or anything else. The first share needs a
signal: the link goes out only once it is set up, and with no signal the app says so and
stays off.

The link is one and permanent: send it once and it always shows the match being played
now, also after **New match**. It looks like
`https://norom.github.io/callscore/watch.html#<id>`. Each installed app has its own link;
nobody signs in. Clearing the app's data or uninstalling it makes a new link.

What viewers see is the same board without buttons, updating within a second or two, with
a line that says whether it is **Live**, how long ago the last update was, or that the
score cannot be reached. While nothing is shared, **Not shared right now** takes the
board's place. Below it are the past results.

While sharing is on, the dot on the button is green when the last send landed and amber
while it is sending or retrying. With no signal the app scores as usual and sends when the
signal is back. Tapping **Share** while it is on opens a sheet: **Send link**,
**Results**, **Stop sharing** and **Done**. **Stop sharing** takes the live board off the
link, which then shows «not shared right now»; if that cannot be sent yet, the app keeps
trying until it lands. Only the phone that made the link can change what it shows.

Setting it up the first time (a free Firebase database and GitHub Pages) is in
[`docs/sharing-setup.md`](docs/sharing-setup.md).

## Results

A match is filed in the results when the score decides it, when you confirm **End
match**, when **New match** replaces a match that has points and was not ended, and when
you confirm **Stop sharing** during a match that has points. Each line shows the date,
start time and length, the format, the teams, the sets and games, and how it ended:
«won» (the score decided it), «ended» (you ended it; an Unlimited sets match always ends
this way) or «not finished» (it was filed while still in play). A drawn Americano reads
«draw». The last 50 are kept.

Open **Results** in the share sheet, or **Past results** in **New match**. Each row has **Delete**,
and there is **Delete all results**. A delete asks first: tap again, after half a second,
to confirm. While sharing is off, deletions reach the web next time sharing is on. The
web list always follows the phone's.

**Stop sharing** removes only the live board. The results stay on the link until you
delete them. And because **Stop sharing** files a match still in play, to clear the web
completely: **New match**, then **Delete all results**, then **Stop sharing**.

Results stay online after uninstalling, with the team names in them, so clear them first.
A delete reaches the web only while sharing is on, so with sharing on (tap **Share** if it
is off): **New match**, **Delete all results**, then **Stop sharing**. After uninstalling,
only the owner of the Firebase project can remove them.

## Limits and risks

Sharing runs on the free plan of Firebase (Google's database service), with no card
attached, so it can never cost money. The plan allows 100 viewers at once, counted across
everyone who uses Callscore, and about 1 GB stored; one match is around 1 KB, so only the
viewers can run out.

There is no sign-in, so there is one risk nothing free can prevent: someone could
deliberately script the creation of many fake links, each holding small valid matches.
The worst case is that this fills the free storage or holds all 100 connections, and
sharing stops working for every installed app until the database is cleared in the
Firebase console. Nothing is charged, no one else's match can be changed, and the apps
claim their links again by themselves when sharing is used next. The database address is
public, as this repository is; the rules, not secrecy, are what protect it.

## Layout

| Path | What it is |
| --- | --- |
| `src/match.js`, `src/americano.js` | Pure scoring engines. A match is the list of who won each point; everything else is derived |
| `src/serve.js` | Who is serving, derived from the point list and who served first |
| `src/grammar.js` | The closed list of phrases (and decoy words) the recogniser may hear |
| `src/voice-parse.js` | Heard words → a command: «счёт» followed at once by one complete phrase |
| `src/reconcile.js` | A called score → a new point list, by searching the next two points through the real engine |
| `src/session.js` | The match in progress and snapshot undo |
| `src/ends.js` | Which end each team is on, by the rules |
| `src/voice.js` | The voice policy: which tone, confirm-by-repeat, echo guard, grammar switching |
| `src/storage.js` | Persistence of the point list, first server, format, team names and whether the match was ended |
| `src/ids.js` | Random link ids, secret keys and match ids |
| `src/record.js` | A match as it travels to the database and back: a short record, read as untrusted |
| `src/board.js`, `src/board-ui.js` | The board worked out from a match, and drawn from that, shared by the app and the viewer page |
| `src/history.js` | The results of past matches, kept on the phone: when a match is filed, the last 50 |
| `src/results-ui.js` | The list of results, with delete in the app and without it on the viewer page |
| `src/firebase.js` | The requests to the database: claim a link, send, delete |
| `src/share-store.js`, `src/share-config.js` | What is saved about sharing (id, key, mode); the database address and the viewer link |
| `src/sharing.js` | The sender: after each change, sends the match, with a time limit on each request; retries when it fails, sends the history apart when it holds the match up, and keeps trying to stop |
| `src/ui.js`, `src/app.js`, `index.html`, `styles.css` | The screen and its wiring |
| `watch.html`, `src/watch.js`, `src/watch-state.js` | The page friends open: one live connection to the database, board and results |
| `firebase/database.rules.json`, `tools/check-rules.sh` | The database rules, and a check that they hold against a real database |
| `android/` | Kotlin host: serves the files above from the APK, routes audio to the earbud mic (`AudioRouter`), runs Vosk (`VoiceEngine`), plays the tones (`Tones`) |

## Speaking to it

Say «счёт», then the score **server first**, as it is called on court.

| Say | Means |
| --- | --- |
| «счёт ноль пятнадцать» | server 0, receiver 15 |
| «счёт по нулям / по пятнадцати / по тридцати», «счёт пятнадцать все» | level scores |
| «счёт ровно», «счёт сорок сорок» | deuce |
| «счёт больше» / «счёт меньше» | advantage server / receiver |
| «счёт гейм» | the team on game point wins the game |
| «счёт отмена» | take back the last change |
| «счёт смена» (or «счёт стороны») | changed ends: the board mirrors so each score stays on its team's side. The ⇄ button does the same |

The board can also change ends by itself — after the first game, then every two, and every
six points in a tie-break — with «счёт смена» as a correction. It is off by default; the
switch is in the New match sheet.
| «счёт три два» | in a tie-break: plain numbers, server first |

In the ear: one blip = done · two rising notes = that is a leap from the board, say it
again to apply · two flat notes = understood but impossible · silence = not taken as a
command. A forgotten «гейм» is inferred from the next call.

## Test

```sh
npm test
```

## Build

```sh
tools/fetch-model.sh          # once: the 46 MB Russian speech model
cd android
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk  (~60 MB)
```

Add `-Pemulator` to include the x86_64 library for an emulator.

Needs JDK 17 and an Android SDK with platform 34; point `android/local.properties`
at it with `sdk.dir=/path/to/android-sdk`. Requires Android 12 or newer.

An update installs over the old version only if it is signed with the same key, so keep
the same debug keystore. With a different key the old app must be uninstalled first, which
clears the match in progress and the share link.
