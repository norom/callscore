# Live Score, Past Results and Team Names — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let friends open one permanent link on their own phones and see the match live, past results and team names, with the score sent from Callscore through a free Firebase Realtime Database and the viewer page hosted on GitHub Pages.

**Architecture:** The app keeps a small match record (point list plus a few flags), as it does today. While sharing is on, a pure JS sender (`src/sharing.js`) PATCHes that record and the phone's history to Firebase over REST, with every write carrying a proof that the database rules check against the install's secret key. `watch.html` on GitHub Pages listens with one `EventSource` and renders through the same engine and the same board code as the app (`src/board.js`, `src/board-ui.js`). Kotlin gains only permissions, a share-sheet bridge and the keyboard height.

**Tech Stack:** Vanilla JS ES modules, `node --test` (no npm dependencies), Kotlin WebView host (minSdk 31), Firebase Realtime Database REST + security rules, GitHub Pages, bash + curl.

**Spec:** `docs/superpowers/specs/2026-12-08-live-score-sharing-design.md`. Read it before any task; this plan argues from it.

## Prerequisites (this machine, checked 2026-12-09)

- **Node.js 20+ is not installed** (`node` and `npm` are missing). Tests are `npm test` → `node --test src/*.test.js`. Ask the user to install Node before Task 2, and do not install it yourself.
- **`gh` is not on PATH.** It is needed only for the release in Task 13.
- `curl`, `python3`, `java` and the Android SDK (`/opt/android-sdk`) are present.
- **Firebase:** the user creates the project and database in Task 1. Nothing after Task 1 starts until its go/no-go passes.

## Global Constraints

- No npm dependencies. Tests are `node --test`, one `src/<module>.test.js` per module, in the style of `src/storage.test.js` (`import test from "node:test"`, `assert/strict`, fakes rather than mocks).
- Android package id `com.norom.padelaudio` and the localStorage key `padel-audio` do not change. Releases keep the debug keystore at `~/.android/debug.keystore`.
- A match saved by v0.3.0 must load: every new field has a default.
- **No network request of any kind while sharing mode is `off`.** `stopping` still connects until its delete lands.
- Limits, verbatim from the spec: names "a trimmed string of at most 40 characters"; `p` "at most 4000 characters"; public id "about 20 random characters, URL-safe"; secret key "32+ random characters"; history "the last 50 entries".
- Timings: debounce "about a second" → `1000` ms; retries "capped at about 30 s" → `[2000, 5000, 15000, 30000]` ms, the last repeating.
- The viewer uses **one** `EventSource`, on `<db>/pub/<id>.json`.
- Screen text is English, as the app is today. Names may be any script (Cyrillic expected).
- Voice is unchanged: no edits to `grammar.js`, `voice-parse.js`, `reconcile.js`, `voice.js`, `VoiceEngine.kt`, `AudioRouter.kt` or `Tones.kt`.
- The code style is the repo's: ES modules, 2-space indent, double quotes, and doc comments that say *why*. Commit messages are a plain-English sentence like `Show the result, and end a match by hand`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Shared Types (used across tasks)

```
Team    = "A" | "B"
Format  = { kind: "unlimited" } | { kind: "tennis" } | { kind: "americano", target: number }
Names   = { A: string, B: string }          // "" = default "Team A" / "Team B"
Match   = { matchId: string|null, points: Team[], firstServer: Team, format: Format,
            swapped: boolean, autoEnds: boolean, ended: boolean, names: Names,
            firstAt: number|null, lastAt: number|null }
Wire    = { v: 1, id: string, p: string, fs: Team, fmt: Format, sw: boolean, ae: boolean,
            end: boolean, n: Names, t0?: number, t1?: number }
Entry   = Wire & { fin: number }             // a history entry
Status  = "off" | "sending" | "ok" | "retrying" | "stopping"
Mode    = "off" | "on" | "stopping"
```

## Review Focus

1. **The claim landed but its response was lost** (no signal mid-request, or the app was killed). Sharing again must keep using the same id. It must neither lock the owner out nor hand out a link nobody owns. *Test: Task 7, "a claim whose answer was lost is recognised as ours".*
2. **History changes while an upload is in flight.** The newer list must still go up; the older upload's success must not mark it clean. *Tests: Task 5, "markClean ignores a stale rev"; Task 7, "history changed mid-flight is sent again".*
3. **An Americano round that ends level** must read "draw" in the history, not "won", "ended" or "not finished". *Test: Task 5, "a level Americano round is a draw".*
4. **A v0.3.0 match in progress at upgrade** must load with its score, get a match id, and later read as a history line with a date and no length. *Tests: Task 3, "a v0.3.0 record loads with defaults"; Task 5, "no first point time means no length, and the date of filing".*
5. **A viewer link with no data, a missing id or sharing off** must show "Not shared right now" or "This link is incomplete", never a blank page or an exception. *Test: Task 12, "nothing at the link reads as not shared" and "an empty id is incomplete".*

---

### Task 1: Database rules, and the go/no-go check against the real database

**Files:**
- Create: `firebase/database.rules.json`
- Create: `tools/check-rules.sh` (executable)
- Create: `src/share-config.js`

**Interfaces:**
- Produces: `DATABASE_URL: string`, `VIEWER_URL = "https://norom.github.io/callscore/watch.html"`, `linkFor(id: string) -> string` (`VIEWER_URL + "#" + id`) in `src/share-config.js`.
- Produces: the database layout every later task writes to: `owners/<id>`, `proof/<id>/<key>`, `pub/<id>/live`, `pub/<id>/history/<matchId>`.

- [ ] **Step 1: Write `firebase/database.rules.json`**

This is the security core, so the exact text is given here. `$wire` below stands for the block after it, written out in full under both `live` and `history/$matchId`. RTDB rules cannot share blocks. Under `history`, replace the `t` rule with `"fin": { ".validate": "newData.isNumber()" }` and drop `t` from `hasChildren`.

```json
{
  "rules": {
    "owners": {
      "$id": {
        ".write": "!data.exists() && $id.length >= 16 && $id.length <= 40 && newData.isString() && newData.val().length >= 32 && newData.val().length <= 64"
      }
    },
    "proof": {
      "$id": {
        "$key": {
          ".write": "root.child('owners').child($id).exists() && $key === root.child('owners').child($id).val() && newData.val() === now"
        }
      }
    },
    "pub": {
      "$id": {
        ".read": true,
        ".write": "root.child('owners').child($id).exists() && newData.parent().parent().child('proof').child($id).child(root.child('owners').child($id).val()).val() === now",
        "live": "$wire",
        "history": { "$matchId": "$wire (with fin instead of t)" },
        "$other": { ".validate": false }
      }
    }
  }
}
```

```json
{
  ".validate": "newData.hasChildren(['v', 'id', 'p', 'fs', 'fmt', 'sw', 'ae', 'end', 't'])",
  "v":   { ".validate": "newData.val() === 1" },
  "id":  { ".validate": "newData.isString() && newData.val().length <= 40" },
  "p":   { ".validate": "newData.isString() && newData.val().length <= 4000 && newData.val().matches(/^[AB]*$/)" },
  "fs":  { ".validate": "newData.val() === 'A' || newData.val() === 'B'" },
  "fmt": {
    ".validate": "newData.hasChild('kind')",
    "kind":   { ".validate": "newData.val() === 'unlimited' || newData.val() === 'tennis' || newData.val() === 'americano'" },
    "target": { ".validate": "newData.isNumber() && newData.val() > 0 && newData.val() <= 99" },
    "$other": { ".validate": false }
  },
  "sw":  { ".validate": "newData.isBoolean()" },
  "ae":  { ".validate": "newData.isBoolean()" },
  "end": { ".validate": "newData.isBoolean()" },
  "n": {
    "A": { ".validate": "newData.isString() && newData.val().length <= 40" },
    "B": { ".validate": "newData.isString() && newData.val().length <= 40" },
    "$other": { ".validate": false }
  },
  "t0":  { ".validate": "newData.isNumber()" },
  "t1":  { ".validate": "newData.isNumber()" },
  "t":   { ".validate": "newData.val() === now" },
  "$other": { ".validate": false }
}
```

`n` is optional in the rules. The wire format always sends it, but Firebase may drop a child that is only empty strings.

- [ ] **Step 2: Write `tools/check-rules.sh`**

Usage: `tools/check-rules.sh https://<db>`. Use `set -euo pipefail` and only bash and curl; `jq` is not installed. It makes a fresh id (20 characters) and key (32 characters) from `/dev/urandom` with base64 and `tr '+/' '-_'` and `=` stripped. Each check prints `ok`/`FAIL` with its name, and the script exits 1 on any failure and prints `all N checks passed` otherwise. `LIVE` is a valid record:
`{"v":1,"id":"m1","p":"AB","fs":"A","fmt":{"kind":"unlimited"},"sw":false,"ae":false,"end":false,"n":{"A":"Петя","B":""},"t":{".sv":"timestamp"}}`. `P` means `"proof/$ID/$KEY":{".sv":"timestamp"}`. Compare HTTP status codes only (`curl -s -o /dev/null -w '%{http_code}'`).

| # | Check | Request | Expect |
|---|---|---|---|
| 1 | writing to an unclaimed id is refused | `PATCH /.json {P, "pub/$ID/live": LIVE}` | 401 |
| 2 | claim | `PUT /owners/$ID.json "$KEY"` | 200 |
| 3 | second claim refused | `PUT /owners/$ID.json "<other key>"` | 401 |
| 4 | **owner writes live** (confirms both assumptions) | `PATCH /.json {P, "pub/$ID/live": LIVE}` | 200 |
| 5 | anyone reads live | `GET /pub/$ID.json` | 200 |
| 6 | **no proof after a correct one** | `PATCH /.json {"pub/$ID/live": LIVE}` | 401 |
| 7 | **only a timestamp it can name** | `PATCH /.json {"proof/$ID/t":{".sv":"timestamp"}, "pub/$ID/live": LIVE}` | 401 |
| 8 | wrong key in the path | `PATCH /.json {"proof/$ID/<other key>":{".sv":"timestamp"}, "pub/$ID/live": LIVE}` | 401 |
| 9 | proof branch can't be replaced | `PUT /proof/$ID.json {}` and `PUT /proof.json {}` | 401, 401 |
| 10 | links can't be listed | `GET /pub.json` | 401 |
| 11 | keys can't be read | `GET /owners/$ID.json`, `GET /proof/$ID.json` | 401, 401 |
| 12 | empty match and empty names accepted | LIVE with `"p":""`, `"n":{"A":"","B":""}` | 200 |
| 13 | bad shape refused | LIVE with `"p":"AXB"`; with `"fs":"C"`; with an extra `"x":1`; with `"fmt":{"kind":"chess"}` | 401 each |
| 14 | over the limits refused | LIVE with `p` of 4001 `A`s; with a 41-character name | 401 each |
| 15 | owner writes history | `PATCH /.json {P, "pub/$ID/history": {"m1": LIVE minus t plus "fin":1}}` | 200 |
| 16 | unknown child under the link refused | `PATCH /.json {P, "pub/$ID/junk": 1}` | 401 |
| 17 | owner deletes (cleanup) | `PATCH /.json {P, "pub/$ID": null}` | 200 |

- [ ] **Step 3: The user creates the database.** Ask the user to follow spec "Setup the user does", steps 1–2, and to send back the database URL. Stop and wait. If Firebase cannot be created from their account, stop the plan and report.

- [ ] **Step 4: Run the check**

Run: `tools/check-rules.sh <database URL>`
Expected: `all 23 checks passed` (17 rows; rows 9, 11, 13 and 14 have several requests). **If check 4 fails, or check 6 or 7 returns 200, stop.** The spec's fallback, anonymous sign-in, is a design change: report to the user, and do not work around it. If only check 12 fails, Firebase is dropping empty strings. In that case, remove `'p'` from `hasChildren` in both blocks and have `fromWire` (Task 2) read a missing `p` as `""`, then run the check again.

- [ ] **Step 5: Write `src/share-config.js`** with `DATABASE_URL` (no trailing slash), `VIEWER_URL` and `linkFor(id)`, plus a doc comment saying the URL is public by design and the rules are the protection.

- [ ] **Step 6: Commit**

```bash
git add firebase/database.rules.json tools/check-rules.sh src/share-config.js
git commit -m "Write the database rules for sharing, and a check that they hold"
```

---

### Task 2: Random ids and the wire record

**Files:**
- Create: `src/ids.js`, `src/record.js`
- Modify: `src/storage.js`: export the existing `parseFormat`
- Test: `src/ids.test.js`, `src/record.test.js`

**Interfaces:**
- Produces (`src/ids.js`): `ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"`, `LINK_ID_LENGTH = 20`, `KEY_LENGTH = 32`, `MATCH_ID_LENGTH = 12`, `randomId(length: number, fill?: (bytes: Uint8Array) => void) -> string`. The default `fill` is `crypto.getRandomValues`, and each character is `ALPHABET[byte & 63]`.
- Produces (`src/record.js`): `WIRE_VERSION = 1`, `MAX_POINTS = 4000`, `MAX_NAME = 40`, `cleanName(text: unknown) -> string`, `parseNames(value: unknown) -> Names`, `toWire(match: Match) -> Wire`, `fromWire(value: unknown) -> Match | null`.
- Produces (`src/storage.js`): `export function parseFormat(value) -> Format` (unchanged behaviour: anything unknown is `{ kind: "tennis" }`).

- [ ] **Step 1: Write the failing tests**

```js
// src/ids.test.js
test("ids use the URL-safe alphabet, one character per byte", () => {
  assert.equal(randomId(3, (b) => b.set([0, 62, 255])), "A-_");
  assert.equal(randomId(LINK_ID_LENGTH).length, 20);
  assert.match(randomId(KEY_LENGTH), /^[A-Za-z0-9_-]{32}$/);
});

// src/record.test.js
const match = {
  matchId: "m1", points: [..."ABBA"], firstServer: "B", format: { kind: "americano", target: 21 },
  swapped: true, autoEnds: false, ended: false, names: { A: "Петя / Ваня", B: "" },
  firstAt: 1000, lastAt: 5000,
};
test("a match goes on the wire compactly", () => {
  assert.deepEqual(toWire(match), {
    v: 1, id: "m1", p: "ABBA", fs: "B", fmt: { kind: "americano", target: 21 },
    sw: true, ae: false, end: false, n: { A: "Петя / Ваня", B: "" }, t0: 1000, t1: 5000,
  });
});
test("no point times means no t0 or t1 on the wire", () => {
  const wire = toWire({ ...match, firstAt: null, lastAt: null });
  assert.equal("t0" in wire, false);
  assert.equal("t1" in wire, false);
});
test("the wire comes back as the same match", () => {
  assert.deepEqual(fromWire(toWire(match)), match);
});
test("names missing on the wire read as empty", () => {
  const { n, ...wire } = toWire(match);
  assert.deepEqual(fromWire(wire).names, { A: "", B: "" });
});
test("a record this version cannot read is refused", () => {
  for (const bad of [null, "x", { ...toWire(match), v: 2 }, { ...toWire(match), p: "AXB" },
                     { ...toWire(match), fs: "C" }, { ...toWire(match), id: 5 }]) {
    assert.equal(fromWire(bad), null);
  }
});
test("names are trimmed, spaces collapsed, and cut at 40 characters", () => {
  assert.equal(cleanName("  Петя   /  Ваня  "), "Петя / Ваня");
  assert.equal(cleanName("x".repeat(50)).length, 40);
  assert.equal(cleanName(5), "");
  assert.deepEqual(parseNames({ A: 5, B: "  Саша " }), { A: "", B: "Саша" });
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test`. Expected: FAIL, `Cannot find module './ids.js'` / `'./record.js'`.

- [ ] **Step 3: Implement `src/ids.js` and `src/record.js`.** `fromWire` returns `null` unless `v === 1`, `id` is a string, `p` is a string matching `/^[AB]*$/` of at most `MAX_POINTS`, and `fs` is a team. It reads `fmt` through `parseFormat`, `n` through `parseNames`, booleans with `=== true`, and `t0`/`t1` as finite numbers or `null`.

- [ ] **Step 4: Run the tests and see them pass.** Run: `npm test`. Expected: all pass, the existing 300+ included.

- [ ] **Step 5: Commit**

```bash
git add src/ids.js src/ids.test.js src/record.js src/record.test.js src/storage.js
git commit -m "Describe a match the way it travels: a short record anyone can read back"
```

---

### Task 3: The saved match gains an id, point times and names

**Files:**
- Modify: `src/storage.js`, `src/storage.test.js`, `src/app.js`

**Interfaces:**
- Consumes: `parseNames` (Task 2).
- Produces (`createStore`): `load() -> Match & { touchLocked }` with the defaults `matchId: null`, `names: { A: "", B: "" }`, `firstAt: null` and `lastAt: null`. `savePoints(points, at?: number)`: no points clears both times; otherwise `firstAt` is kept, or set to `at` if missing, and `lastAt = at`. A non-finite `at` leaves the times alone. `startMatch(firstServer, { matchId = null, names = { A: "", B: "" } } = {})` clears points and times and sets `ended: false`. `saveMatchId(matchId)`.

- [ ] **Step 1: Write the failing tests** (add to `src/storage.test.js`)

```js
test("point times follow the point list", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.savePoints(["A"], 1000);
  store.savePoints(["A", "B"], 2000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: 1000, lastAt: 2000 });
  store.savePoints([], 3000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: null, lastAt: null });
});
const pick = ({ firstAt, lastAt }) => ({ firstAt, lastAt });

test("a new match carries its id and names, and no point times", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.savePoints(["A"], 1000);
  store.startMatch("B", { matchId: "m2", names: { A: "Петя", B: "" } });
  const loaded = createStore(storage).load();
  assert.equal(loaded.matchId, "m2");
  assert.deepEqual(loaded.names, { A: "Петя", B: "" });
  assert.equal(loaded.firstAt, null);
});

test("a v0.3.0 record loads with defaults", () => {
  const old = '{"points":["A","B"],"firstServer":"B","format":{"kind":"unlimited"},"swapped":false,"autoEnds":false,"ended":false,"touchLocked":false}';
  const loaded = createStore(fakeStorage({ "padel-audio": old })).load();
  assert.deepEqual(loaded.points, ["A", "B"]);
  assert.equal(loaded.matchId, null);
  assert.deepEqual(loaded.names, { A: "", B: "" });
  assert.equal(loaded.firstAt, null);
});

test("hostile names and ids are cleaned", () => {
  const raw = JSON.stringify({ matchId: 7, names: { A: 5, B: "x".repeat(100) }, firstAt: "soon" });
  const loaded = createStore(fakeStorage({ "padel-audio": raw })).load();
  assert.equal(loaded.matchId, null);
  assert.deepEqual(loaded.names, { A: "", B: "x".repeat(40) });
  assert.equal(loaded.firstAt, null);
});
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: the four new tests FAIL; the existing ones pass.

- [ ] **Step 3: Implement in `src/storage.js`,** then wire `src/app.js`: `store.savePoints(session.points, Date.now())`, and on load, `if (!saved.matchId) store.saveMatchId(randomId(MATCH_ID_LENGTH))`. Keep the reloaded value in a module-level `matchId`.

- [ ] **Step 4: Run and see everything pass.** Run: `npm test`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/storage.js src/storage.test.js src/app.js
git commit -m "Remember which match this is, when its points were played, and who plays it"
```

---

### Task 4: The board's view model, in one shared place, with names

**Files:**
- Create: `src/board.js`, `src/board.test.js`
- Modify: `src/app.js`: delete `rulesOf`, `sidesSwapped`, `currentState`, `view` and `resultView`, and import them from `board.js`

**Interfaces:**
- Produces: `rulesOf(format: Format) -> rules`; `teamName(names: Names, team: Team) -> string` (`names[team] || "Team " + team`); `boardView(match: Match) -> View`. `View` is today's view model (`labels, stats, advantage, server, swapped, badge, status, locked, result?, undoLocked?, end?`) plus `names: { A: string, B: string }` (display names, never empty). Badges become `` `${teamName(names, winner)} wins` ``.

- [ ] **Step 1: Write the failing tests**

```js
const game = (team) => team.repeat(4);
const base = { matchId: "m", points: [], firstServer: "A", format: { kind: "unlimited" }, swapped: false,
               autoEnds: false, ended: false, names: { A: "", B: "" }, firstAt: null, lastAt: null };
const m = (over) => ({ ...base, ...over, points: [...(over.points ?? "")] });

test("a fresh unlimited match", () => {
  const v = boardView(m({}));
  assert.deepEqual(v.labels, { A: "0", B: "0" });
  assert.equal(v.status, "Unlimited sets");
  assert.equal(v.server, "A");
  assert.deepEqual(v.names, { A: "Team A", B: "Team B" });
  assert.equal(v.end, "end");
});
test("names replace Team A and Team B, and name the winner", () => {
  const v = boardView(m({ format: { kind: "tennis" }, points: game("A").repeat(12), names: { A: "Петя / Ваня", B: "" } }));
  assert.deepEqual(v.names, { A: "Петя / Ваня", B: "Team B" });
  assert.equal(v.badge, "Петя / Ваня wins");
  assert.deepEqual(v.result, ["6:0", "6:0"]);
  assert.equal(v.locked, true);
});
test("a match ended by hand shows the score and no winner", () => {
  const v = boardView(m({ points: game("A").repeat(2), ended: true }));
  assert.equal(v.status, "Match ended");
  assert.equal(v.badge, "");
  assert.equal(v.end, "resume");
  assert.equal(v.undoLocked, true);
});
test("a level Americano round is a draw", () => {
  assert.equal(boardView(m({ format: { kind: "americano", target: 2 }, points: "AB" })).badge, "Draw");
});
test("ends change by the rules after the first game when asked", () => {
  assert.equal(boardView(m({ autoEnds: true, points: game("A") })).swapped, true);
  assert.equal(boardView(m({ autoEnds: true, swapped: true, points: game("A") })).swapped, false);
});
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: FAIL, `Cannot find module './board.js'`.

- [ ] **Step 3: Move the functions** from `src/app.js` into `src/board.js`, so that they take a `Match` rather than reading module state. `app.js` builds the `Match` from its variables (`currentMatch()`) and calls `ui.render(boardView(currentMatch()))`. `isAmericano` and `rulesOf` callers in `app.js` use the new imports.

- [ ] **Step 4: Run and see everything pass.** Run: `npm test`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/board.js src/board.test.js src/app.js
git commit -m "Work out the board from a match in one place, so another page can show it too"
```

---

### Task 5: History: when a match is filed, how it reads, and where it is kept

**Files:**
- Create: `src/history.js`, `src/history.test.js`

**Interfaces:**
- Consumes: `toWire`, `fromWire` (Task 2); `rulesOf`, `teamName` (Task 4); `derive`, `setScores` from `match.js`; `deriveAmericano`.
- Produces:
  - `HISTORY_LIMIT = 50`
  - `isDecided(match: Match) -> boolean`: the score ended it (tennis winner, Americano round complete).
  - `shouldFile(trigger: "decided"|"ended"|"replaced"|"stopped-sharing", match: Match) -> boolean`. It is false with no points. `decided` and `ended` are true. `replaced` and `stopped-sharing` are true only if the match is neither `ended` nor decided.
  - `outcomeOf(match: Match) -> { kind: "won", team } | { kind: "draw" } | { kind: "ended" } | { kind: "not-finished" }`
  - `entryOf(match: Match, fin: number) -> Entry` (`{ ...toWire(match), fin }`)
  - `fileEntry(entries: Entry[], entry: Entry) -> Entry[]`: replaces any entry with the same `id`, sorts by `fin`, newest first, and keeps the first `HISTORY_LIMIT`.
  - `removeEntry(entries: Entry[], id: string) -> Entry[]`
  - `historyLine(entry: Entry) -> { id, date, time, length, left, right, sets, outcome, format }`, all strings.
  - `createHistoryStore(storage, key = "padel-audio-history") -> { load(): { entries: Entry[], dirty: boolean, rev: number }, save(entries: Entry[]): void, markClean(rev: number): void }`. `save` sets `dirty` and increments `rev`. `markClean(rev)` clears `dirty` only if `rev` is still current. `load` drops any entry `fromWire` refuses or whose `fin` is not a finite number.

`historyLine` formats without `Intl` or `toLocale*`, because a WebView's locale would change the output. The date is `["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()] + " " + d.getDate() + " " + ["Jan",…,"Dec"][d.getMonth()]` and the time is `HH:MM`, both in local time from `t0`, or from `fin` when `t0` is missing. The length is `round((t1 − t0) / 60000)` minutes: `"58 min"`, `"1 h 32 min"`, or `"2 h"` when the minutes are 0, and `""` without `t0`/`t1`. Sets: tennis uses `setScores(derive(...))` as `"A:B"` joined by spaces, with team A always first; Americano uses `"16:8"`. Outcome: `"<name> won"`, `"draw"`, `"ended"` or `"not finished"`. Format: `"Unlimited sets"`, `"Best of 3"` or `"Americano to 24"`.

- [ ] **Step 1: Write the failing tests** (`process.env.TZ = "UTC";` as the first line of the file, before any `Date` use)

```js
const game = (t) => t.repeat(4);
const other = (t) => (t === "A" ? "B" : "A");
const set = (winner, w, l) => game(other(winner)).repeat(l) + game(winner).repeat(w);
const at = Date.UTC(2026, 11, 8, 19, 30);
const m = (over) => ({ matchId: "m1", points: [], firstServer: "A", format: { kind: "tennis" },
  swapped: false, autoEnds: false, ended: false, names: { A: "Петя / Ваня", B: "" },
  firstAt: at, lastAt: at + 92 * 60000, ...over, points: [...(over.points ?? "")] });

test("a decided best-of-3 reads as won, team A first", () => {
  const line = historyLine(entryOf(m({ points: set("A", 6, 3) + set("B", 6, 4) + set("A", 6, 4) }), at + 93 * 60000));
  assert.deepEqual(line, { id: "m1", date: "Tue 8 Dec", time: "19:30", length: "1 h 32 min",
    left: "Петя / Ваня", right: "Team B", sets: "6:3 4:6 6:4", outcome: "Петя / Ваня won", format: "Best of 3" });
});
test("an unlimited match ended by hand reads as ended", () => {
  const line = historyLine(entryOf(m({ format: { kind: "unlimited" }, ended: true, points: set("A", 6, 2) + game("A") }), at));
  assert.equal(line.outcome, "ended");
  assert.equal(line.sets, "6:2 1:0");
  assert.equal(line.format, "Unlimited sets");
});
test("a match replaced while in play reads as not finished", () => {
  assert.equal(outcomeOf(m({ format: { kind: "unlimited" }, points: "A" })).kind, "not-finished");
});
test("a level Americano round is a draw", () => {
  const line = historyLine(entryOf(m({ format: { kind: "americano", target: 2 }, points: "AB" }), at));
  assert.equal(line.outcome, "draw");
  assert.equal(line.sets, "1:1");
});
test("lengths under an hour, and whole hours", () => {
  assert.equal(historyLine(entryOf(m({ points: "A", lastAt: at + 58 * 60000 }), at)).length, "58 min");
  assert.equal(historyLine(entryOf(m({ points: "A", lastAt: at + 120 * 60000 }), at)).length, "2 h");
});
test("no first point time means no length, and the date of filing", () => {
  const line = historyLine(entryOf(m({ points: "A", firstAt: null, lastAt: null }), Date.UTC(2026, 11, 6, 10, 5)));
  assert.equal(line.length, "");
  assert.equal(line.date, "Sun 6 Dec");
  assert.equal(line.time, "10:05");
});
test("what gets filed, and when", () => {
  const playing = m({ format: { kind: "unlimited" }, points: "A" });
  assert.equal(shouldFile("replaced", m({ points: "" })), false);
  assert.equal(shouldFile("replaced", playing), true);
  assert.equal(shouldFile("stopped-sharing", playing), true);
  assert.equal(shouldFile("replaced", { ...playing, ended: true }), false);
  assert.equal(shouldFile("ended", { ...playing, ended: true }), true);
  assert.equal(shouldFile("decided", m({ points: set("A", 6, 0).repeat(2) })), true);
  assert.equal(shouldFile("replaced", m({ points: set("A", 6, 0).repeat(2) })), false);
});
test("one entry per match: filing again replaces it and moves it up", () => {
  const a = entryOf(m({ matchId: "a", points: "A" }), 1), b = entryOf(m({ matchId: "b", points: "A" }), 2);
  const again = entryOf(m({ matchId: "a", points: "AB" }), 3);
  assert.deepEqual(fileEntry(fileEntry([a], b), again).map((e) => [e.id, e.fin]), [["a", 3], ["b", 2]]);
});
test("only the last 50 are kept", () => {
  let list = [];
  for (let i = 0; i < 55; i++) list = fileEntry(list, entryOf(m({ matchId: `m${i}`, points: "A" }), i));
  assert.equal(list.length, 50);
  assert.equal(list[0].id, "m54");
  assert.equal(list.at(-1).id, "m5");
});
test("markClean ignores a stale rev", () => {
  const store = createHistoryStore(fakeStorage());
  store.save([]);
  const { rev } = store.load();
  store.save([]);
  store.markClean(rev);
  assert.equal(store.load().dirty, true);
  store.markClean(store.load().rev);
  assert.equal(store.load().dirty, false);
});
test("a damaged history keeps what it can", () => {
  const good = entryOf(m({ points: "A" }), 5);
  const raw = JSON.stringify({ entries: [good, { v: 9 }, { ...good, id: "x", fin: "later" }], dirty: true, rev: 3 });
  assert.deepEqual(createHistoryStore(fakeStorage({ "padel-audio-history": raw })).load().entries, [good]);
});
```

(`fakeStorage` is copied from `src/storage.test.js`.)

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: FAIL, `Cannot find module './history.js'`.

- [ ] **Step 3: Implement `src/history.js`** as specified in Interfaces.

- [ ] **Step 4: Run and see them pass.** Run: `npm test`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/history.js src/history.test.js
git commit -m "Keep the results of past matches, one line each"
```

---

### Task 6: Firebase requests and the saved sharing state

**Files:**
- Create: `src/firebase.js`, `src/firebase.test.js`, `src/share-store.js`, `src/share-store.test.js`

**Interfaces:**
- Produces (`src/firebase.js`), all pure:
  - `SERVER_TIME = { ".sv": "timestamp" }`
  - `claimRequest(db, id, key) -> { url: db + "/owners/" + id + ".json", method: "PUT", body: JSON.stringify(key) }`
  - `publishRequest(db, id, key, { live, history }) -> { url: db + "/.json", method: "PATCH", body }`. `body` always has `"proof/<id>/<key>": SERVER_TIME`. `live`: `undefined` is omitted, `null` becomes `"pub/<id>/live": null`, and a `Wire` becomes `{ ...live, t: SERVER_TIME }`. `history`: `undefined` is omitted, and an `Entry[]` becomes `"pub/<id>/history": { [entry.id]: entry }`, or `null` when empty.
  - `streamUrl(db, id) -> db + "/pub/" + id + ".json"`
  - `isRefused(status: number) -> boolean` (401 or 403)
- Produces (`src/share-store.js`): `createShareStore(storage, key = "padel-audio-share") -> { load(): { id: string|null, key: string|null, claimed: boolean, mode: Mode }, save(state): void }`. Anything malformed reads as `{ id: null, key: null, claimed: false, mode: "off" }`. An unknown `mode` reads as `"off"`, and so does `"on"`/`"stopping"` when `id` or `key` is missing.

- [ ] **Step 1: Write the failing tests**

```js
const DB = "https://x.firebasedatabase.app", W = { v: 1, id: "m1", p: "A" };
test("a claim puts the key under owners", () => {
  assert.deepEqual(claimRequest(DB, "ID", "KEY"), { url: `${DB}/owners/ID.json`, method: "PUT", body: '"KEY"' });
});
test("every publish carries the proof under the key", () => {
  const req = publishRequest(DB, "ID", "KEY", { live: W });
  assert.equal(req.url, `${DB}/.json`);
  assert.equal(req.method, "PATCH");
  assert.deepEqual(JSON.parse(req.body), {
    "proof/ID/KEY": { ".sv": "timestamp" },
    "pub/ID/live": { ...W, t: { ".sv": "timestamp" } },
  });
});
test("stopping deletes live; history goes up keyed by match", () => {
  assert.deepEqual(JSON.parse(publishRequest(DB, "ID", "K", { live: null }).body)["pub/ID/live"], null);
  const h = JSON.parse(publishRequest(DB, "ID", "K", { history: [{ id: "a", fin: 1 }, { id: "b", fin: 2 }] }).body);
  assert.deepEqual(h["pub/ID/history"], { a: { id: "a", fin: 1 }, b: { id: "b", fin: 2 } });
  assert.equal("pub/ID/live" in h, false);
  assert.equal(JSON.parse(publishRequest(DB, "ID", "K", { history: [] }).body)["pub/ID/history"], null);
});
test("refusals are 401 and 403", () => {
  assert.deepEqual([401, 403, 500, 200].map(isRefused), [true, true, false, false]);
});
// share-store.test.js
test("sharing starts off, and junk reads as off", () => {
  assert.deepEqual(createShareStore(fakeStorage()).load(), { id: null, key: null, claimed: false, mode: "off" });
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": '{"mode":"on"}' })).load().mode, "off");
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": "{oops" })).load().mode, "off");
});
test("sharing state survives a reload", () => {
  const storage = fakeStorage();
  createShareStore(storage).save({ id: "I", key: "K", claimed: true, mode: "stopping" });
  assert.deepEqual(createShareStore(storage).load(), { id: "I", key: "K", claimed: true, mode: "stopping" });
});
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: FAIL, missing modules.

- [ ] **Step 3: Implement both modules.**

- [ ] **Step 4: Run and see them pass.** Run: `npm test`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/firebase.js src/firebase.test.js src/share-store.js src/share-store.test.js
git commit -m "Write down what a share sends, and remember whether this phone is sharing"
```

---

### Task 7: The sender

**Files:**
- Create: `src/sharing.js`, `src/sharing.test.js`

**Interfaces:**
- Consumes: Task 6 (both modules), `createHistoryStore` (Task 5), `randomId`, `LINK_ID_LENGTH`, `KEY_LENGTH` (Task 2), `linkFor` (Task 1).
- Produces: `DEBOUNCE_MS = 1000`, `RETRY_MS = [2000, 5000, 15000, 30000]`, and
  `createSharer({ db, fetch, setTimeout, clearTimeout, shareStore, historyStore, getLive: () => Wire, makeId = randomId, onStatus = () => {} }) -> Sharer`, where
  `Sharer = { start(): Promise<{ ok: true, link: string } | { ok: false }>, stop(): void, changed(): void, historyChanged(): void, online(): void, resume(): void, link(): string|null, mode(): Mode, status(): Status }`.

Behaviour (each line has a test below):
- With mode `off`, nothing calls `fetch`, ever.
- `start()`: make and save an id and key if there are none. If not `claimed`, send the claim. A non-refused failure or a thrown error resolves `{ ok: false }` with mode `off`. A refused claim may mean the claim landed earlier and its answer was lost, so send the first publish (live plus all history) as a probe: if that succeeds, the id is ours (`claimed: true`) and that publish counts as the first one; if it is refused, make a new id and key and claim again. Once claimed: mode `on`, publish live and all history, resolve `{ ok: true, link }`. Called in `stopping`, it turns sharing back on.
- `changed()` and `historyChanged()` wait `DEBOUNCE_MS` after the last call, then publish the current `getLive()`, with history only if `historyStore.load().dirty`. One request is in flight at a time; a change during flight sends again after it.
- A thrown error or a non-refused failure: status `retrying`, next attempt after `RETRY_MS[n]` (the last repeating). `online()` retries at once. Success resets the backoff and sets status `ok`. History sent in a successful request: `markClean(revSent)`.
- Refused while on: claim again once, then publish again. If still refused, back off as above. The one-reclaim guard resets on any success.
- `stop()`: mode `stopping` (saved), publish `{ live: null }` plus history if dirty. On success: mode `off`, status `off`. Failures retry as above.
- `resume()` at app start: mode `on` → publish live plus history if dirty; `stopping` → publish the delete.
- Status: `sending` while a request is in flight (or `stopping` in stopping mode), `ok` after success, `retrying` after a failure, `off` when off. `onStatus` is called on every change.

- [ ] **Step 1: Write the failing tests.** Fakes: `fakeTimers()` → `{ setTimeout, clearTimeout, advance(ms) }`, which runs due callbacks in time order. `fakeFetch(...replies)`: each reply is a status number or `"throw"`, and the fake records `{ url, method, body: JSON.parse(body) }`. `const settle = () => new Promise((r) => setImmediate(r));` is awaited after each `advance`. `makeId` is fixed to return `"I".repeat(n)` the first time and `"J".repeat(n)` after, so the ids are predictable.

```js
test("off sends nothing", async () => {
  const { sharer, calls, timers } = setup();          // fetch replies: none
  sharer.changed(); sharer.historyChanged(); sharer.online();
  timers.advance(60_000); await settle();
  assert.equal(calls.length, 0);
});
test("the first share claims, then sends the match and history", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [200, 200], history: [entry("m0")] });
  const result = await sharer.start();
  assert.deepEqual(result, { ok: true, link: linkFor("I".repeat(20)) });
  assert.equal(calls[0].method, "PUT");
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/live`]);
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/history`].m0);
  assert.deepEqual(pickMode(shareStore.load()), { claimed: true, mode: "on" });
});
test("no signal at the first share: nothing goes out, sharing stays off", async () => {
  const { sharer, calls, shareStore } = setup({ replies: ["throw"] });
  assert.deepEqual(await sharer.start(), { ok: false });
  assert.equal(shareStore.load().mode, "off");
  assert.equal(calls.length, 1);
});
test("a claim whose answer was lost is recognised as ours", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [401, 200] });   // claim refused; the probe is the first publish
  assert.equal((await sharer.start()).ok, true);
  assert.deepEqual(calls.map((c) => c.method), ["PUT", "PATCH"]);
  assert.equal(shareStore.load().id, "I".repeat(20));
  assert.equal(shareStore.load().claimed, true);
});
test("an id someone else holds is replaced before the link goes out", async () => {
  const { sharer, shareStore } = setup({ replies: [401, 401, 200, 200] });     // claim, probe refused, new claim, publish
  const result = await sharer.start();
  assert.equal(result.link, linkFor("J".repeat(20)));
  assert.equal(shareStore.load().id, "J".repeat(20));
});
test("quick changes go out once, a second after the last", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [200] });
  sharer.changed(); timers.advance(500); sharer.changed(); timers.advance(500); sharer.changed();
  timers.advance(999); await settle(); assert.equal(calls.length, 0);
  timers.advance(1); await settle(); assert.equal(calls.length, 1);
});
test("failures back off, and coming back online retries at once with the latest", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers } = await sharing({ replies: ["throw", "throw", 200], getLive: () => live });
  sharer.changed(); timers.advance(1000); await settle();
  assert.equal(sharer.status(), "retrying");
  timers.advance(1999); await settle(); assert.equal(calls.length, 1);
  timers.advance(1); await settle(); assert.equal(calls.length, 2);
  live.p = "AB"; sharer.online(); await settle();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].body[`pub/${"I".repeat(20)}/live`].p, "AB");
  assert.equal(sharer.status(), "ok");
});
test("a refused write claims once more, then carries on", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [401, 200, 200] });
  sharer.changed(); timers.advance(1000); await settle();
  assert.deepEqual(calls.map((c) => c.method), ["PATCH", "PUT", "PATCH"]);
});
test("stop deletes live, then sends nothing more", async () => {
  const { sharer, calls, timers, shareStore } = await sharing({ replies: [200] });
  sharer.stop(); await settle();
  assert.equal(calls[0].body[`pub/${"I".repeat(20)}/live`], null);
  assert.equal(shareStore.load().mode, "off");
  sharer.changed(); timers.advance(60_000); await settle();
  assert.equal(calls.length, 1);
});
test("a stop that could not be sent is finished after a restart", async () => {
  const first = await sharing({ replies: ["throw"] });
  first.sharer.stop(); await settle();
  assert.equal(first.shareStore.load().mode, "stopping");
  const again = setup({ storage: first.storage, replies: [200] });
  again.sharer.resume(); await settle();
  assert.equal(again.calls[0].body[`pub/${"I".repeat(20)}/live`], null);
  assert.equal(again.shareStore.load().mode, "off");
});
test("history changed mid-flight is sent again", async () => {
  const { sharer, calls, timers, historyStore, release } = await sharing({ replies: ["hold", 200] });  // "hold" = pending until release()
  historyStore.save([entry("a")]); sharer.historyChanged(); timers.advance(1000); await settle();
  historyStore.save([entry("a"), entry("b")]); sharer.historyChanged();
  release(200); await settle(); timers.advance(1000); await settle();
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/history`].b);
  assert.equal(historyStore.load().dirty, false);
});
```

(`setup({ storage?, replies?, history?, getLive? })` builds a sharer on the given or a fresh `fakeStorage`, with no replies by default, and returns `{ sharer, calls, timers, storage, shareStore, historyStore, release }`. `sharing()` is `setup()`, then a successful `start()` that uses two extra 200 replies, with `calls` cleared afterwards. `entry(id)` is a minimal valid `Entry`. `pickMode` picks `claimed` and `mode`. `fakeFetch` supports `"hold"` with `release(status)`.)

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: FAIL, `Cannot find module './sharing.js'`.

- [ ] **Step 3: Implement `src/sharing.js`.** The behaviour list above is the specification. No `fetch` call may sit outside the guard on mode.

- [ ] **Step 4: Run and see them pass.** Run: `npm test`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/sharing.js src/sharing.test.js
git commit -m "Send the match while sharing is on, and keep trying until it lands"
```

---

### Task 8: Android: internet only for sharing, a share menu, and the keyboard's height

**Files:**
- Modify: `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/com/norom/padelaudio/MainActivity.kt`

**Interfaces:**
- Produces: the `PadelNative.share(text: String)` bridge method, which opens an Android `ACTION_SEND` chooser with `text/plain`. The CSS variable `--keyboard` on `document.documentElement` is the IME inset in CSS px (`0px` when the keyboard is closed).

- [ ] **Step 1: Manifest.** Add `android.permission.INTERNET` and `android.permission.ACCESS_NETWORK_STATE`. Rewrite the top comment to say that the app connects to nothing until Share is tapped, that it sends only the match and results to the Firebase database named in `src/share-config.js`, and that the network-state permission is what lets the page know the signal has returned.

- [ ] **Step 2: Bridge.** Add `@JavascriptInterface fun share(text: String)` to `Bridge`. Inside `runOnUiThread`, call `startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))`.

- [ ] **Step 3: Keyboard height.** In `onCreate`, call `web.setOnApplyWindowInsetsListener`. Read `insets.getInsets(WindowInsets.Type.ime()).bottom`, convert it to CSS px by dividing by `resources.displayMetrics.density`, and `evaluateJavascript("document.documentElement.style.setProperty('--keyboard','${px}px')", null)`. Then return `v.onApplyWindowInsets(insets)`. Only the platform API is used (minSdk 31), with no new dependency.

- [ ] **Step 4: Build.** Run: `cd android && ./gradlew assembleDebug`. Expected: `BUILD SUCCESSFUL`.

- [ ] **Step 5: Commit**

```bash
git add android/app/src/main/AndroidManifest.xml android/app/src/main/java/com/norom/padelaudio/MainActivity.kt
git commit -m "Let the app reach the internet for sharing, open the share menu, and report the keyboard"
```

---

### Task 9: Board rendering split from the controls, with names on the board

**Files:**
- Create: `src/board-ui.js`
- Modify: `src/ui.js`, `index.html`, `styles.css`

**Interfaces:**
- Consumes: `View` with `names` (Task 4).
- Produces: `createBoardUI() -> { render(view: View), flash(team: Team), setBadge(text), showHeard(text), clearHeard(), fitScores() }`. It finds by id `format, sideA, sideB, scoreA, scoreB, setsA, setsB, gamesA, gamesB, serveA, serveB, netBadge, netResult, scoreProbe, nameLabelA, nameLabelB`, and `.board`. It must not touch any control. `src/ui.js` builds its own rendering on top of it: `render(view)` calls `board.render(view)`, then sets the buttons (`btnA/btnB` disabled, `btnUndo`, `endBtn`) and the control labels `"+ " + view.names.A` / `"+ " + view.names.B`.

- [ ] **Step 1: Markup.** In both `.team` headings, wrap the label text in `<span class="team-name" id="nameLabelA">Team A</span>` (and `B`), leaving the `.serve` span where it is. Long names: `.team-name` gets `overflow: hidden; text-overflow: ellipsis; max-width: 100%` with `display: inline-block`, and the same for `.control` labels.

- [ ] **Step 2: Move the code.** Move `fitScores`, `apply`, `overflowsVertically`, `spillsUpwards`, `renderResult`, `reserveResultLines`, `setBadge`, `showHeard`, `clearHeard`, `flash` and the score part of `render` from `src/ui.js` into `src/board-ui.js` unchanged, then set `nameLabelA/B` from `view.names`. `src/ui.js` keeps sheets, touch lock, voice diagnostics and wiring, and re-exports `showHeard`, `clearHeard` and `flash` from its `board` instance in its return value, so `app.js` is untouched apart from Task 4's change.

- [ ] **Step 3: Check nothing changed.** Run `npm test` (expected: all pass). Then serve the repo root with `python3 -m http.server 8000` and check in a desktop browser at `http://localhost:8000/`: scoring by touch, Undo, ⇄, End match / Resume, the lock, and the score sizes in a narrow and a wide window behave as before. The headings read "TEAM A" / "TEAM B", because `.team` is uppercase in CSS.

- [ ] **Step 4: Commit**

```bash
git add src/board-ui.js src/ui.js index.html styles.css
git commit -m "Draw the board separately from its buttons, and show team names on it"
```

---

### Task 10: Team names at New match

**Files:**
- Modify: `index.html`, `src/ui.js`, `src/app.js`, `styles.css`

**Interfaces:**
- Consumes: `cleanName` (Task 2), `store.startMatch(firstServer, { matchId, names })` (Task 3), `randomId`, `MATCH_ID_LENGTH` (Task 2).
- Produces: `handlers.onNewMatch(format, firstServer, names: Names)`; `ui.renderNames(names: Names)`, which fills the two boxes.

- [ ] **Step 1: Markup.** In `#confirmSheet`, after the intro `<p>`, add two inputs `#nameA` and `#nameB` (`type="text"`, `maxlength="40"`, `enterkeyhint="done"`, `autocomplete="off"`, `autocapitalize="words"`) with the placeholders "Team A — names (optional)" and "Team B — names (optional)". Each sits on its team's colour (`--court-a` / `--court-b`). Because `body` has `user-select: none`, the inputs need `user-select: text`.

- [ ] **Step 2: Keyboard.** Pressing Enter in a box blurs it, which closes the keyboard. `.sheet` gets `padding-bottom: var(--keyboard, 0px)` so its card can scroll above the keyboard. On `focus`, call `scrollIntoView({ block: "center" })` on the box. Tapping a format row while a box has focus must start the match on that one tap.

- [ ] **Step 3: Wiring.** When a format row is clicked, `ui.js` passes `{ A: cleanName(nameA.value), B: cleanName(nameB.value) }`. `app.newMatch(chosen, firstServer, names)` makes a new `matchId` with `randomId(MATCH_ID_LENGTH)`, calls `store.startMatch(firstServer, { matchId, names })`, and keeps `names` and `matchId` in its state for `currentMatch()`. At startup, `ui.renderNames(saved.names)`. Opening the sheet shows the current match's names, which is "filled in from the last match".

- [ ] **Step 4: Check.** `npm test` passes. In the browser: New match → type "Петя / Ваня" for A → tap "Best of 3". The heading shows ПЕТЯ / ВАНЯ, the button reads "+ Петя / Ваня", and a reload keeps them. Open New match again: the boxes hold the names. Clear box A and start: the heading reads TEAM A. Paste 60 characters: 40 are kept. Score a best-of-3 to the end: the badge reads "Петя / Ваня wins".

- [ ] **Step 5: Commit**

```bash
git add index.html src/ui.js src/app.js styles.css
git commit -m "Name the teams at New match, filled in from the last one"
```

---

### Task 11: Share and Results in the app

**Files:**
- Create: `src/results-ui.js`
- Modify: `index.html`, `src/ui.js`, `src/app.js`, `styles.css`

**Interfaces:**
- Consumes: `createSharer`, `Status`, `Mode` (Task 7); `createShareStore` (Task 6); `createHistoryStore`, `shouldFile`, `isDecided`, `entryOf`, `fileEntry`, `removeEntry`, `historyLine` (Task 5); `toWire` (Task 2); `DATABASE_URL`, `linkFor` (Task 1); `PadelNative.share` (Task 8).
- Produces: `renderResults(list: HTMLElement, entries: Entry[], onDelete?: (id: string) => void)` in `src/results-ui.js`, used again by the viewer in Task 12. Each entry is one `<li class="result">` with three lines: `date · time · length` (empty parts dropped); `left  sets  right`; `outcome · format`. With `onDelete`, each row has a delete button that asks by turning into "Delete?" for 3 s. **Not `window.confirm`: the WebView has no dialog handler, so `confirm()` returns false at once.** An empty list renders `<li class="result result--none">No results yet</li>`.
- Produces (`ui.js`): `handlers.onShare()`, `onShareSend()`, `onStopSharing()`, `onDeleteResult(id)`, `onDeleteAllResults()`; `ui.renderShare({ mode: Mode, status: Status, link: string|null })`, `ui.showShareProblem(text)`, `ui.renderResultsList(entries, { sharing: boolean })`.

- [ ] **Step 1: Markup.** In the bar, before `#voiceBtn`, add `<button class="bar-btn bar-btn--share" id="shareBtn" data-share="off">Share</button>`. Its dot works like Voice's: `data-share="ok"` is green, `"busy"` (sending/retrying/stopping) is amber, `"off"` shows no dot. Add `#shareSheet`, a `.sheet` holding `#shareLink` (the link as text), `#shareProblem` (hidden), and the buttons `#shareSend` "Send link", `#shareResults` "Results", `#shareStop` (class `danger`) "Stop sharing" and `#shareDone` "Done". Add `#resultsSheet` holding `<ul id="resultsList">`, `#resultsNote` (shown only when sharing is off: "Deletions reach the web page next time you share."), `#resultsDeleteAll` "Delete all results" (asks the same way as a row), and `#resultsDone`. In `#confirmSheet`, add `#confirmResults` "Past results" in `.sheet-actions`. The touch lock covers all of these, as the existing capture-phase listener already covers every click.

- [ ] **Step 2: Share flow in `app.js`.** Create `shareStore`, `historyStore`, and `sharer = createSharer({ db: DATABASE_URL, fetch: window.fetch.bind(window), setTimeout, clearTimeout, shareStore, historyStore, getLive: () => toWire(currentMatch()), onStatus: renderShare })`. Then call `sharer.resume()` at startup, `window.addEventListener("online", sharer.online)`, and `renderShare` from the initial state.
  - `onShare`: in mode `off` or `stopping`, `await sharer.start()`. `{ ok: true, link }` → `shareLink(link)`. `{ ok: false }` → open `#shareSheet` in its problem state: "No internet. Sharing needs a connection to start — try again when you have a signal." (only Done shown). In mode `on`, open `#shareSheet`.
  - `shareLink(link)`: `PadelNative.share(link)` if present, else `navigator.share({ url: link })`, else `navigator.clipboard.writeText(link)` and show "Link copied" in `#shareProblem`.
  - `onStopSharing`: `file("stopped-sharing")`, then `sharer.stop()`, close the sheet.
- [ ] **Step 3: Filing in `app.js`.** `file(trigger)`: if `shouldFile(trigger, currentMatch())`, then `historyStore.save(fileEntry(historyStore.load().entries, entryOf(currentMatch(), Date.now())))`, re-render the Results list, and call `sharer.historyChanged()`. Call it:
  - in `apply()`: `"decided"` when `!isDecided(before) && isDecided(after)` (compare the match before and after the change);
  - in `setEnded(true)`: `"ended"`;
  - in `newMatch`: `"replaced"`, before anything is reset.

  `sharer.changed()` is called at the end of `apply`, `swapSides`, `setAutoEnds`, `setEnded` and `newMatch`. `setTouchLocked` does not call it.
- [ ] **Step 4: Results list.** `#shareResults` and `#confirmResults` open `#resultsSheet` (closing the sheet they came from), rendered by `renderResults(list, entries, onDeleteResult)`. Deleting one entry or all of them: `historyStore.save(...)`, then `sharer.historyChanged()`, then re-render.
- [ ] **Step 5: Check.** `npm test` passes. In the browser, using a test link on the real database:
  - Share → the link is copied; the dot goes amber, then green.
  - `curl <db>/pub/<id>.json` shows `live` with the current points within about 2 s of a point.
  - End match → `history` has one entry reading "ended". Resume, score, End match → still one entry.
  - New match during play → a "not finished" entry.
  - Devtools offline → score 3 points → online → one PATCH with the latest record.
  - Stop sharing → `live` is gone, the history remains, and no requests appear in the network tab while scoring.
  - Delete an entry while sharing is off → Share → the entry is gone from `history`.

  Afterwards, remove the test data by deleting this browser's link with Delete all, then Stop sharing.
- [ ] **Step 6: Commit**

```bash
git add src/results-ui.js index.html src/ui.js src/app.js styles.css
git commit -m "Share the match from the top bar, and list past results"
```

---

### Task 12: The viewer page

**Files:**
- Create: `watch.html`, `src/watch.js`, `src/watch-state.js`, `src/watch-state.test.js`, `.nojekyll`
- Modify: `styles.css`

**Interfaces:**
- Consumes: `fromWire` (Task 2), `boardView` (Task 4), `createBoardUI` (Task 9), `renderResults` (Task 11), `streamUrl` (Task 6), `DATABASE_URL` (Task 1).
- Produces (`src/watch-state.js`, pure):
  - `idFromHash(hash: string) -> string|null`: strips `#`, accepts only `/^[A-Za-z0-9_-]{16,40}$/`.
  - `applyStreamEvent(doc: object|null, type: "put"|"patch", payload: { path: string, data: any }) -> object|null`: a new doc. `put` sets the value at `path` (`"/"` is the whole doc; `null` deletes). `patch` merges `data`'s keys at `path`. Path segments are split on `/`.
  - `liveStatus(doc, nowMs: number, connected: boolean) -> { kind: "live" } | { kind: "stale", minutes: number } | { kind: "off" } | { kind: "unreachable" }`. `!connected` → unreachable. No valid `doc.live` → off. `nowMs − live.t > 60_000` → stale, with whole minutes (clock skew clamps at 0). Otherwise live.
  - `statusText(status) -> string`: `"Live"`, `"Last update N min ago"`, `"Not shared right now"`, `"Can't reach the score — retrying"`.
  - `historyOf(doc) -> Entry[]`: valid entries from `doc.history`, newest first.

- [ ] **Step 1: Write the failing tests**

```js
const live = { v: 1, id: "m1", p: "A", fs: "A", fmt: { kind: "unlimited" }, sw: false, ae: false, end: false, n: { A: "", B: "" }, t: 1_000_000 };
test("an empty id is incomplete", () => {
  assert.equal(idFromHash(""), null);
  assert.equal(idFromHash("#"), null);
  assert.equal(idFromHash("#a/b"), null);
  assert.equal(idFromHash("#" + "x".repeat(20)), "x".repeat(20));
});
test("put and patch build the doc", () => {
  let doc = applyStreamEvent(null, "put", { path: "/", data: { live } });
  doc = applyStreamEvent(doc, "put", { path: "/live/p", data: "AB" });
  assert.equal(doc.live.p, "AB");
  doc = applyStreamEvent(doc, "patch", { path: "/history", data: { m0: { id: "m0" } } });
  assert.deepEqual(Object.keys(doc.history), ["m0"]);
  doc = applyStreamEvent(doc, "put", { path: "/live", data: null });
  assert.equal(doc.live, undefined);
});
test("nothing at the link reads as not shared", () => {
  assert.deepEqual(liveStatus(null, 0, true), { kind: "off" });
  assert.equal(statusText(liveStatus({ history: {} }, 0, true)), "Not shared right now");
});
test("fresh, stale and unreachable", () => {
  assert.deepEqual(liveStatus({ live }, 1_000_000 + 59_000, true), { kind: "live" });
  assert.deepEqual(liveStatus({ live }, 1_000_000 + 180_000, true), { kind: "stale", minutes: 3 });
  assert.equal(statusText({ kind: "stale", minutes: 3 }), "Last update 3 min ago");
  assert.deepEqual(liveStatus({ live }, 0, false), { kind: "unreachable" });
});
test("history is the valid entries, newest first", () => {
  const e = (id, fin) => ({ ...live, id, fin });
  assert.deepEqual(historyOf({ history: { a: e("a", 1), b: e("b", 2), bad: { v: 9 } } }).map((x) => x.id), ["b", "a"]);
});
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test`. Expected: FAIL, `Cannot find module './watch-state.js'`.

- [ ] **Step 3: Implement `src/watch-state.js`,** then run `npm test`. Expected: all pass.

- [ ] **Step 4: `watch.html` and `src/watch.js`.** `watch.html` uses the same `<head>` as `index.html` (title "Callscore — live") and `<body class="watch">`. It contains the `.board` markup from `index.html` with only `.bar` (holding `#format` and `<span id="watchStatus">`) and `.court` (the full `.side`/`.net` markup with `nameLabelA/B`), then `<section class="watch-results"><h2>Past results</h2><ul id="resultsList"></ul></section>`. It has no controls, sheets or `app.js`.
  - `src/watch.js` reads `idFromHash(location.hash)`. With `null`, it shows "This link is incomplete — ask for it again" in `#watchStatus` and stops.
  - Otherwise it opens **one** `new EventSource(streamUrl(DATABASE_URL, id))`, listening to `put` and `patch`. `keep-alive` is ignored, and `cancel` / `auth_revoked` count as "not shared".
  - On every event: `doc = applyStreamEvent(...)`. With a valid live record, `createBoardUI().render(boardView(fromWire(doc.live)))`, and `renderResults(list, historyOf(doc))` with no delete.
  - Every 15 s, and on `error` / `open`, refresh `#watchStatus` with `statusText(liveStatus(doc, Date.now(), connected))`. `EventSource` reconnects by itself, so `connected` is false between `error` and the next `open`.
  - It flashes a side when its points grew, as the app does; this is the builder's call in the spec, and it is cheap here.
  - CSS: `.watch` lets `html, body` scroll (`height: auto`, `overflow-y: auto`, `overscroll-behavior: auto`). `.watch .board` keeps `height: 100dvh`, so the board fills the first screen. `.watch-results` is styled like the sheets' text on the `--surround` background, with `.result` rows readable at arm's length.

- [ ] **Step 5: Check.** Serve the repo root with `python3 -m http.server 8000` and open `http://localhost:8000/watch.html#<test id>` while sharing from `index.html` in a second window:
  - the score follows within about 2 s;
  - Stop sharing → "Not shared right now", with the results still listed;
  - `#` alone → "This link is incomplete";
  - the devtools network tab shows exactly one stream;
  - in a narrow (portrait) window the board fills the screen and the results are below it.

- [ ] **Step 6: Commit**

```bash
git add watch.html src/watch.js src/watch-state.js src/watch-state.test.js styles.css .nojekyll
git commit -m "Watch the match and past results from a link"
```

---

### Task 13: Pages, documentation, and release 0.4.0

**Files:**
- Create: `docs/sharing-setup.md`
- Modify: `README.md`, `android/app/build.gradle.kts` (`versionCode = 5`, `versionName = "0.4.0"`)

- [ ] **Step 1: `docs/sharing-setup.md`.** Write the spec's five setup steps for someone doing them for the first time, with the Firebase console's own names for each screen. Include how to clear the database after abuse, which also explains the app re-claiming its link on its own.

- [ ] **Step 2: README.**
  - Replace "Nothing leaves the phone: … the app has no internet permission" with "Nothing leaves the phone unless you share the match".
  - Add a **Sharing** section: what Share does, the one permanent link, what viewers see, Stop sharing, and that the first share needs a signal.
  - Add a **Results** section: when a match is filed and how it reads (won / ended / not finished / draw), deleting, and "Results stay online after uninstalling: use Delete all results first."
  - Mention names under New match.
  - Add a short **Limits and risks** paragraph: the free plan, 100 viewers at once across everyone, the accepted risk worded as in the spec, and that it never costs money.
  - Update the Layout table with the new modules and `watch.html`, and the status line to v0.4.0.

- [ ] **Step 3: Version bump** in `android/app/build.gradle.kts`, then `./gradlew assembleDebug` → `BUILD SUCCESSFUL`. Copy the APK to `dist/callscore-0.4.0.apk`, and check that its certificate matches v0.3.0 (`apksigner verify --print-certs`, as in the release memory).

- [ ] **Step 4: Commit**

```bash
git add docs/sharing-setup.md README.md android/app/build.gradle.kts
git commit -m "Share the match, keep results, name the teams, and release 0.4.0"
```

- [ ] **Step 5: Hand over to the user.** Do not push, tag or release without their go-ahead. Ask them to:
  1. push `main` and turn on Pages (spec setup step 4);
  2. confirm `https://norom.github.io/callscore/watch.html#<their id>` loads;
  3. install the APK over v0.3.0 and check that the match in progress survived;
  4. share to a second phone and play a few points.

  Release with `gh release create v0.4.0 dist/callscore-0.4.0.apk` once they say so. `gh` must be installed first.
