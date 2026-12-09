# Callscore — live score, past results and team names on the web

*Design, 2026-12-08 / 09. Status: approved and implemented.*

## Why

While a match is scored on the S22 Ultra, friends should be able to open a link on their
own phones, see the score change as it happens, and look back at past results, with who
played. It should cost nothing and need as little setup as possible.

## What it does

- A **Share** button in the app's top bar. The first tap turns sharing on and opens
  Android's share menu with the link, to send by Telegram, WhatsApp or anything else.
- While sharing is on, the app sends the match to a small free online database after every
  change. The person with the link sees the same board, without buttons, update within a
  second or two.
- **Past results** sit below the live board on the same link: date, start time and length,
  format, team names, set scores, and who won, "ended" or "not finished".
- **Optional team names**, entered at **New match** and filled in from the previous match,
  so usually nothing is typed. They replace "Team A" / "Team B" on the app's board, the
  web board and in the history.
- **One permanent link per installed app.** Send it once and it always shows the match
  being played now, including after **New match**. Another person who installs Callscore
  gets their own link, matches and history. Nobody signs in.
- Only the phone that made the link can change what the link shows.
- Turning sharing off stops all sending. The link then shows "not shared right now" in
  place of the live board, and the past results stay visible.

## Goals, non-goals, anti-goals

**Goals**
- Live score and past results on any phone with a browser, from a link, with no app to
  install.
- No money, ever: the free Firebase plan, with no payment method on the account.
- Works on mobile data at the court, and catches up after the signal drops.
- One link per install, stable across app updates.
- Names cost no typing when the same people play again.

**Non-goals**
- Accounts or sign-in.
- Statistics beyond the list: head-to-head tables, per-player records, search.
- Editing names after a match has started, or editing a past result (it can be deleted).
- Results of matches played before this version.
- A viewer that can change anything, comment, or react.
- A QR code (it could be added later), notifications, or an app store listing.
- Sharing the voice log or anything other than matches.

**Anti-goals (a failure even if it technically works)**
- Sharing slows down or breaks scoring. Every network step is in the background; with no
  signal the app scores exactly as it does today.
- The app connects to anything while sharing is off.
- A viewer sees an old score presented as live. The viewer always shows how fresh the score is.
- Anyone else can rewrite someone's match or history, list other people's links, or store
  data that is not a match.
- Names make starting a match slower. With the same players as last time, New match takes
  the same taps as today.

**Accepted risk (agreed with the user, 2026-12-09):** with no sign-in, nothing free stops
someone who deliberately scripts the creation of many fake links, each holding small valid
matches. That could fill the free 1 GB, or hold the 100 connections, and stop sharing for
every install until the database is cleared in the Firebase console. It can never cost
money. The README says so plainly.

## Constraints

- **Internet access is granted when the app is installed and cannot be asked for later.**
  Android has no runtime prompt for it. The promise becomes "the app connects to nothing
  until you tap Share": `INTERNET` goes in the manifest, and the code makes no network
  request while sharing is off. Update the manifest comment and the README ("Nothing leaves
  the phone unless you share the match").
- The package id `com.norom.padelaudio` and the localStorage key `padel-audio` stay as they
  are, and releases keep the debug keystore. Otherwise an update loses the saved match. A
  match saved by v0.3.0 must load in the new version: new fields get defaults.
- The JS tests run on `node --test` and the project has no npm dependencies. Keep it that way.
- The repo is public, so the database address will be public. Protection comes from the
  database rules, not from keeping the address secret.
- Voice is unchanged. Names are display only; the grammar, the calls and the tones stay as
  they are.
- Firebase free ("Spark") limits for the Realtime Database, from the pricing page on
  2026-12-08: 100 simultaneous connections (each viewer's open page is one; the app's
  writes are plain requests and hold no connection), 1 GB stored, 10 GB downloaded a month
  (360 MB a day), one database. A match is about 1 KB, a full history about 50 KB, so only
  the 100-viewer limit could ever matter. It is shared by every install, because they all
  use the same project. The viewer must therefore use **one** connection, not one each for
  the live board and the history.

## Approaches considered

**Where the live score goes:**

| | Trade-off | |
|---|---|---|
| GitHub Pages alone | Static hosting: it can serve the viewer page but cannot receive a score | Rejected |
| Server on the phone, viewer on the same Wi-Fi or hotspot | No service at all, but viewers have to be at the court on the phone's network, and there would be no history for friends elsewhere | Rejected |
| ntfy.sh (public message service) | No account or setup at all; limited to about 250 messages a day per internet address, which one long session could reach; keeps messages only 12 hours, so no history | Considered |
| **Firebase Realtime Database** | One-time setup of about 10 minutes in a Google account; limits nobody will reach; built for exactly this | **Picked by the user** |

Firebase is used without its SDK. The app writes with plain HTTPS requests, and the viewer
listens with the browser's built-in `EventSource`. Firebase documents both: REST writes,
and REST streaming via `Accept: text/event-stream`.

**How only the owner can write**, with no sign-in:

| | Trade-off | |
|---|---|---|
| No protection | Anyone with the link and some skill could write a fake score | Rejected (proposed by Claude, accepted) |
| Firebase anonymous sign-in | The standard way, but it needs a token refreshed every hour, and anonymous accounts can be removed after inactivity, which would silently change the link | Considered; the fallback |
| **A secret key per install, checked by the database rules** | No tokens or sign-in; the rules are a little unusual and must be tested | **Picked** |

**Link:** one permanent link per install (picked by the user) rather than a new link for
each match. The trade-off: anyone who ever got the link can watch whenever sharing is on,
and can always see the past results.

**History:** on the web page for friends (picked by the user), rather than only in the
app. **Names:** optional names at New match, filled in from the last match (picked by the
user), rather than date and score only.

## Design

### The match record

Today's saved match (`src/storage.js`) gains three fields:

- `matchId`: random, made at New match. It is what makes a resumed match update its
  history entry rather than add a second one.
- `firstAt` / `lastAt`: when the first point was scored, and when the point list last
  changed. A history line's start time and length come from these, not from when New match
  was tapped or the entry was filed: a board cleared at the end of an evening, or an
  Unlimited match filed days later, must not read "19 h 32 min". Undo back to no points
  clears `firstAt`. *(Claude's call, after the second builder review.)*
- `names`: `{ A, B }`, each a trimmed string of at most 40 characters, or empty for
  "Team A" / "Team B".

A match saved by v0.3.0 gets a new `matchId`, empty names, and no `firstAt` / `lastAt`;
its history line shows the date it was filed and no length.

What is sent is this record minus `touchLocked`, plus a version and a server timestamp:

```json
{
  "v": 1,
  "id": "k3Jx…",          // matchId
  "p": "ABBAAB…",          // who won each point, as a string, at most 4000 characters
  "fs": "A",               // first server
  "fmt": { "kind": "unlimited" } | { "kind": "tennis" } | { "kind": "americano", "target": 24 },
  "sw": false,             // swapped by hand
  "ae": false,             // ends change automatically
  "end": false,            // ended by hand
  "n": { "A": "Петя / Ваня", "B": "" },
  "t0": 1765300000000,     // firstAt, or absent
  "t1": 1765305500000,     // lastAt, or absent
  "t": { ".sv": "timestamp" }   // set by the server
}
```

(Comments are for this document only. Field names are the builder's call; the content is
not.) The viewer works out everything on the board from this record using the same engine
(`match.js`, `americano.js`, `serve.js`, `ends.js`). So it always shows what the app shows,
and a viewer page updated on Pages works with older apps as long as `v` is understood.

### History

- **A history entry is the match record as it stood when it went into history**, plus
  `fin`: when that happened. The viewer derives the result line from it with the same
  engine, so the history and the live board can never disagree.
- **When a match goes in:** when the score decides it, when **End match** is confirmed,
  when **New match** replaces a match that has at least one point and was not ended, and
  when **Stop sharing** is confirmed during a match that has at least one point (otherwise
  it would vanish from the web, being neither live nor filed). The last two save it as it
  stood.
- **How it reads,** consistent with the board, which names no winner for a match ended by
  hand: decided by the score → "Петя / Ваня won"; ended with End match → "ended"; filed
  by New match or Stop sharing while still in play → "not finished". The set scores are
  always shown. *(Claude's call: an Unlimited match, the default, only ends by hand, so
  its entries read "ended" with the set scores, never "won".)*
- **One entry per match.** Entries are keyed by `matchId`, so a later save of the same
  match (after Undo of the deciding point, or **Resume**, then a new end) replaces the
  entry. An entry stays while a resumed match is played on, and is replaced when it ends
  again.
- **Kept on the phone** under a new localStorage key, separate from `padel-audio`, read
  as untrusted the way `storage.js` reads the match. It is the last 50 entries; the oldest
  drops off. This list is the truth, and the web copy mirrors it.
- **Uploaded only while sharing is on.** Each upload replaces the whole web history with
  the phone's list (about 50 KB at most), in one request. It is sent when the list changes
  while sharing is on, and once when sharing is turned on. A "history changed since the last
  upload" flag is saved, so a change made while sharing was off, or not yet landed, goes up
  next time. *(Claude's call: replacing the whole list makes deletions and the 50-entry cap
  mirror themselves, and history changes only a few times a match.)* It travels with the
  live record until such a request fails or is refused; then the live record (or Stop
  sharing's delete) goes alone, and the history in its own request once that has landed,
  so a history that will not go up never holds up the board or a stop. A refused history
  is sent again only when it changes. *(Added after the final review.)*
- **In the app:** a **Results** list, reachable from the Share sheet and from the New
  match sheet, newest first, the same lines the web shows, each with a delete, plus
  **Delete all results**. Deleting asks first. While sharing is off, the list says that
  deletions reach the web next time sharing is on. *(Claude's call for where it lives; the
  builder may place it better without adding a top-bar button.)*
- **Results outlive the phone's copy.** Uninstalling or clearing app data leaves the old
  link's results, friends' names included, online; only the Firebase project owner can
  then remove them, in the console. The README says to use Delete all results first.
- **Stop sharing removes only the live board.** The history stays on the web until it is
  deleted from the app.

### Names

- The **New match** sheet gets two text boxes, one per team, above the format rows and in
  team colours, filled in with the last match's names. One box per team holds the whole
  team ("Петя / Ваня"), because padel is doubles. Empty means "Team A" / "Team B".
- Choosing a format starts the match as it does today, so with the same players, starting
  a match takes the same taps as now. When a name is typed, the keyboard's Enter closes it,
  and the sheet must keep the format rows reachable (scrolled into view above the
  keyboard). The app runs full-screen, so the page probably has to be told the keyboard's
  height from Kotlin. *(Claude's call: in landscape the keyboard covers most of the screen,
  so "no extra tap" holds for unchanged names only.)*
- Names show in the team headings, in the result badge (`Петя / Ваня wins`), on the web
  board, and in history lines. Long names are shortened on the board, not wrapped, so the
  scores keep their size; the history shows them in full.
- Americano uses the names too. Partners change between Americano rounds, so the filled-in
  names will often need retyping or clearing there; that is accepted.

### Database layout and rules

```
/pub/$id                  readable by anyone who knows $id; one stream for the viewer.
                          /pub itself is not readable, so nobody can list links.
/pub/$id/live             the current match record; absent when sharing is off
/pub/$id/history/$matchId one history entry
/owners/$id               the install's secret key. Written once, on first share. Never readable.
/proof/$id/$key           the server time, at a path named by the secret key, written in
                          the same request as every change under /pub/$id. Never readable.
```

Every change (a live update, Stop sharing's delete, a history upload) is one
multi-location `PATCH` at the root that includes
`"proof/<id>/<secret>": {".sv": "timestamp"}`. In the rules, `newData` is the whole
database as it would be *after* the write, merged with what is already stored. So a proof
written by an earlier request is still there for a stranger's write, and a stranger can
refresh any part of it they can name. Two earlier layouts failed this way: a key-only proof
(no proof sent, old one reused), and `{key, t}` (only `t` refreshed, old key reused). Putting
the key in the path means the one value that must be fresh can only be written by someone
who knows the key:

- `owners/$id`: write only if nothing is there yet and the value is a string of the
  expected length.
- `proof/$id/$key`: write only if `owners/$id` exists, `$key` equals it, and the value is
  `now`. There is no write rule at `proof` or `proof/$id`, so nobody can replace or delete
  the whole branch.
- `pub/$id`: read true; write only if `owners/$id` exists and
  `newData.parent().parent().child('proof').child($id).child(root.child('owners').child($id).val())`
  equals `now`, and the proof stored *before* this write is not `now`. The last part
  refuses a stranger's write that lands in the same server millisecond as the owner's, when
  the owner's fresh proof would otherwise vouch for it.
- Validation of `live` and of each `history/$matchId`: `p` is a string of `A` and `B`
  (`.matches(/^[AB]*$/)` and `length <= 4000`), `fs` is `A` or `B`, `fmt.kind` is one of
  the three formats, `fmt.target` is a positive number when present, the booleans are
  booleans, each name is a string of at most 40 characters, `id`, `t0`, `t1` and `fin` have
  the expected types, `t` is `now` on `live`, and any other child is rejected. Anything
  under `pub/$id` other than `live` and `history` is rejected. `$matchId` is at most 40
  characters. `pub/$id`, `pub/$id/history` and `n` must have children, so none can be
  replaced by a string or a number.

*(Claude's call, after two builder reviews found holes in the earlier proof layouts. Same
intent: only the phone holding the key can change its link.)*

The rules live in the repo (`firebase/database.rules.json`) and are pasted into the
Firebase console. A script, `tools/check-rules.sh` (curl), runs against the real database
and must pass before the app ships. It covers: claiming a new id, writing live and history
with the right key, refusing a wrong key, **refusing a write with no proof after a correct
one**, **refusing a write that only refreshes a timestamp it can name** (both holes found in
review), refusing any write to an id nobody has claimed, refusing writes to `proof` or
`proof/<id>` as a whole, refusing a second claim of an existing id, refusing
to list `/pub`, refusing to read `/owners` and `/proof`, refusing a badly shaped record and
history entry, refusing an oversized `p`, an over-long name and an over-long history key, refusing an
unknown child under `pub/$id`, refusing to replace `pub/$id` or `history` with a string,
accepting an empty match and empty names, accepting a name of 40 Cyrillic letters (the
database counts letters, not bytes), refusing a stranger's delete, and deleting with
the proof. (A write in the same millisecond as the owner's cannot be timed from outside,
so that one rule is not checked.) It deletes the `pub` data it made; the rules
allow no deletion of `owners` and `proof`, so each run leaves about 200 bytes behind,
which is accepted *(Claude's call: no admin secret to set up and keep)*. **Whether
`newData.parent()` sees the other half of a multi-location update, and whether `now` equals
the `.sv` timestamp written in the same request, are the assumptions to confirm first.** If
either fails, fall back to anonymous sign-in and say so before building on it.

### The app

- **Identity.** On the first share, the app makes a public id (about 20 random characters,
  URL-safe) and a secret key (32+ random characters) with `crypto.getRandomValues`, claims
  `owners/<id>`, and keeps both in localStorage under a new key, separate from
  `padel-audio`. They survive app updates. Clearing app data or uninstalling makes a new link
  and loses the phone's history.
- **The link goes out only once it is claimed.** The first Share waits for the claim to
  land before opening the share menu; with no signal it says so and stays off. Otherwise
  someone holding the link could claim the id first and lock the owner out for good.
- **Re-claiming.** If a write is refused, the app tries to claim its id again once (this
  succeeds only if `owners/<id>` is missing, as after the database is cleared in the
  console), then carries on retrying as usual. The same link keeps working after a clean-up.
- **Sending** (new pure JS module, node-tested with an injected clock and `fetch`). After
  each change, wait about a second for corrections to settle, then send only the latest
  live record. If a send fails, retry with growing delays (capped at about 30 s), and
  right away when the browser reports it is back online. Never queue old states, and never
  block or throw into scoring. When the app opens with sharing on, send the current record,
  and the history if it is flagged as changed.
- **What counts as a live change:** points, New match, ⇄ / «смена», auto-ends on/off,
  End match / Resume, names. Everything that is saved, except the touch lock.
- **Share button.** It sits in the top bar and carries a small dot like the Voice button:
  green when the last send landed, amber while sending or retrying, none when off.
  - Off → tap: sharing on, open the share menu with the link.
  - On → tap: a small sheet with **Send link** (the share menu again), **Results**, and
    **Stop sharing**. *(Claude's call: a single tap that silently stops sharing is too
    easy to hit by accident.)*
  - Stop sharing deletes `pub/<id>/live` (in a proof-carrying `PATCH`), so viewers see
    "not shared right now". The id and key are kept, so turning sharing on again revives
    the same link.
  - If the delete cannot be sent (no signal), the app stays in a saved *stopping* state
    and retries the delete as it retries updates, across app restarts, until it lands. The
    dot stays amber meanwhile. "Off" means the delete has landed; only then does the app
    stop connecting. *(Claude's call: otherwise a link the owner turned off would keep
    showing the last score.)*
  - The touch lock covers the Share button like every other control.
  - The sharing state is saved and survives closing the app.
- **Share menu.** Through the bridge: `PadelNative.share(text)` → an Android
  `ACTION_SEND` chooser. In a plain browser, where there is no bridge, use `navigator.share`
  if present, otherwise copy the link to the clipboard and say so.
- **Kotlin side:** the `INTERNET` and `ACCESS_NETWORK_STATE` permissions (the second,
  also granted at install with no prompt, is what lets the WebView report going back
  online), the `share` bridge method, and telling the page the keyboard's height if the
  New match sheet needs it. Requests go from the page with `fetch`; `WebViewAssetLoader`
  already passes through any URL that is not the app's own origin.
- **Config.** The database URL sits in one small module (e.g. `src/share-config.js`),
  committed.

### The viewer page

- `watch.html` at the repo root, served by **GitHub Pages from `main`, root folder**, so it
  loads `styles.css` and `src/*.js` as they are. Link:
  `https://norom.github.io/callscore/watch.html#<id>`. The id is in the `#` part, so it
  never reaches GitHub's servers.
- It opens **one** `EventSource` on `<db>/pub/<id>.json`, applies `put`/`patch` events to
  its copy, and renders both parts.
- **Live board** first, filling the screen as the app's board does, without buttons,
  sheets, or the voice and lock controls, plus one status line: **Live**, **Last update N
  min ago** (once the record is older than about a minute), **Not shared right now** (no
  live record), or **Can't reach the score — retrying**. It works in portrait and landscape.
- **Past results** below, reached by scrolling, newest first:

  ```
  ┌────────────────────────────────────┐
  │ ● Live · Unlimited sets            │
  │   Петя / Ваня        Саша / Миша   │
  │       30       ·       15          │
  │   Sets 1  Games 3   Sets 0 Games 2 │
  ├────────────────────────────────────┤
  │ Past results                       │
  │ Tue 8 Dec · 19:30 · 1 h 32 min     │
  │ Петя / Ваня   6:3 4:6 6:4   Саша / Миша │
  │ Петя / Ваня won · Best of 3        │
  │                                    │
  │ Sun 6 Dec · 10:05 · 58 min         │
  │ Team A   6:2 4:6 3:1   Team B      │
  │ ended · Unlimited sets             │
  └────────────────────────────────────┘
  ```

  History lines put team A first, unlike the result line on the board, which follows the
  ends. With no entries, the section says so.
- **Shared rendering:** `view()` and `resultView()` move out of `app.js` into a pure module
  (e.g. `src/board.js`) that takes the record and returns the view model, with tests, and
  the app, the viewer and the history lines all use it. The rendering part of `ui.js`
  (render, score fitting, result line, badge) splits from the controls so the viewer can
  use it without the app's markup. The module boundaries are the builder's call; one copy
  of the board logic is not.
- Side effect of turning on Pages: `index.html` also becomes reachable at
  `norom.github.io/callscore/`, as a touch-only scoreboard in the browser. That is
  acceptable, and it can share too.

### Setup the user does (once)

The builder writes these steps out in the README or a short doc. Step 1 is a go/no-go
before any app code is written:

1. Create a Firebase project (Spark plan, no payment method) and a Realtime Database in
   the nearest region, in locked mode. Confirm it can be created from the user's account.
2. Paste `firebase/database.rules.json` into the database's Rules tab and publish.
3. Put the database URL into the config module.
4. Turn on GitHub Pages for `norom/callscore` (Deploy from branch: `main`, `/ (root)`).
5. Run `tools/check-rules.sh` and see it pass.

### Release

Bump to v0.4.0 and release as usual (debug keystore, `gh release`). The release note says
that the app now holds internet permission and uses it only while sharing is on, and that
results are kept from this version on.

## Left to the builder

- Exact Share button look, sheet and Results list wording and layout, the name boxes'
  look, and the viewer's status line wording and placement.
- Debounce and retry timings, within "about a second" and "capped at about 30 s".
- Field names in the record, module names and boundaries, and how `ui.js` is split.
- How the public id, secret key and match id are encoded, within the lengths above.
- Whether the viewer flashes the side that just scored, as the app does.
- Date and length formatting in history lines, and the viewer's language (the app's
  screen is in English today).
- Whether to add `.nojekyll` for Pages.
