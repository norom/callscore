/**
 * Wiring: touch and voice in, scoreboard out, everything persisted.
 */

import { addPoint } from "./match.js";
import { addAmericanoPoint } from "./americano.js";
import { createStore } from "./storage.js";
import { randomId, MATCH_ID_LENGTH } from "./ids.js";
import { createSession, commit, undo } from "./session.js";
import { createVoice, voiceOffReason } from "./voice.js";
import { createUI } from "./ui.js";
import { boardView, rulesOf } from "./board.js";
import { createSharer } from "./sharing.js";
import { createShareStore } from "./share-store.js";
import { createHistoryStore, shouldFile, isDecided, entryOf, fileEntry, removeEntry } from "./history.js";
import { toWire } from "./record.js";
import { DATABASE_URL } from "./share-config.js";

const store = createStore(window.localStorage);
const historyStore = createHistoryStore(window.localStorage);

let saved = store.load();
// Keep the new id even if storage is blocked, so a re-load cannot leave it null.
let matchId = saved.matchId ?? randomId(MATCH_ID_LENGTH);
if (!saved.matchId) {
  store.saveMatchId(matchId);
  saved = store.load();
}
let format = saved.format;
let swapped = saved.swapped;
let autoEnds = saved.autoEnds;
let ended = saved.ended;
// What the store holds about names and times, kept current beside its writes.
let names = saved.names;
let firstAt = saved.firstAt;
let lastAt = saved.lastAt;
let session = createSession({ ...saved, rules: rulesOf(saved.format) });

const ui = createUI({
  onPoint: score,
  onUndo: undoPoint,
  onNewMatch: newMatch,
  onSwap: swapSides,
  onAutoEnds: setAutoEnds,
  onEnd: setEnded,
  onTouchLock: setTouchLocked,
  onShare: share,
  onShareSend: sendLink,
  onStopSharing: stopSharing,
  onDeleteResult: deleteResult,
  onDeleteAllResults: deleteAllResults,
});

const sharer = createSharer({
  db: DATABASE_URL,
  fetch: window.fetch.bind(window),
  setTimeout: window.setTimeout.bind(window),
  clearTimeout: window.clearTimeout.bind(window),
  shareStore: createShareStore(window.localStorage),
  historyStore,
  getLive: () => toWire(currentMatch()),
  onStatus: renderShare,
});

// ------------------------------------------------------------------ formats

const isAmericano = () => format.kind === "americano";

/** The match as the board module wants it, from what this page holds. */
function currentMatch() {
  return {
    matchId,
    points: session.points,
    firstServer: session.firstServer,
    format,
    swapped,
    autoEnds,
    ended,
    names,
    firstAt,
    lastAt,
  };
}

function show() {
  ui.render(boardView(currentMatch()));
}

// ------------------------------------------------------------------ actions

/** The points `after` adds to `before`, or none if it is not a continuation. */
function added(before, after) {
  const continues = after.length > before.length && before.every((team, i) => team === after[i]);
  return continues ? after.slice(before.length) : [];
}

/** Every change to the match, from a finger or a voice, goes through here. */
function apply(next) {
  if (next === session || ended) return;

  const before = session.points;
  const wasDecided = isDecided(currentMatch());
  session = next;
  const now = Date.now();
  store.savePoints(session.points, now);
  // The rule storage applies: no points, no times; the first point dates the
  // start (a v0.3.0 match played on has none), and the last is now.
  if (session.points.length === 0) {
    firstAt = null;
    lastAt = null;
  } else {
    if (before.length === 0) firstAt = now;
    lastAt = now;
  }
  show();

  // Flash whoever just scored — the at-distance sign that it landed. An undo or
  // a corrected game is not a point won, so it does not flash.
  for (const team of new Set(added(before, session.points))) ui.flash(team);

  // A point by touch can start or end a tie-break just as a spoken one can.
  voice.sync();

  if (!wasDecided && isDecided(currentMatch())) file("decided");
  sharer.changed();
}

function score(team) {
  const next = isAmericano()
    ? addAmericanoPoint(session.points, team, format.target)
    : addPoint(session.points, team, session.rules);

  apply(commit(session, next));
}

function undoPoint() {
  apply(undo(session));
}

/** The players changed ends: the board mirrors so each score stays on its side. */
function swapSides() {
  swapped = !swapped;
  store.saveSwapped(swapped);
  show();
  sharer.changed();
}

function setAutoEnds(on) {
  autoEnds = on;
  store.saveAutoEnds(on);
  show();
  sharer.changed();
}

/**
 * Stop here and call it the result — or, tapped by mistake, carry on. Nothing
 * is lost either way: the points stay as they are, only the board is frozen.
 */
function setEnded(on) {
  ended = on;
  store.saveEnded(on);
  if (on) file("ended");
  syncVoiceEnabled();
  show();
  sharer.changed();
}

/** Voice is not part of this, nor is sharing: neither is what viewers watch. */
function setTouchLocked(on) {
  store.saveTouchLocked(on);
  ui.renderTouchLock(on);
}

function newMatch(chosen, firstServer, chosenNames) {
  // The match being replaced, as it stands, before any of it is reset.
  file("replaced");

  format = chosen;
  names = chosenNames;
  matchId = randomId(MATCH_ID_LENGTH);
  firstAt = null;
  lastAt = null;
  session = createSession({ points: [], firstServer, rules: rulesOf(chosen) });
  swapped = false;
  ended = false;
  store.saveSwapped(false);

  store.saveFormat(format);
  store.startMatch(firstServer, { matchId, names });

  ui.renderNames(names);

  ui.renderFormats(format);
  syncVoiceEnabled();
  show();
  voice.sync();
  sharer.changed();
}

// ------------------------------------------------------------------ results

/** The Results list, with its note while deletions cannot reach the web. */
function showResults() {
  ui.renderResultsList(historyStore.load().entries, { sharing: sharer.mode() === "on" });
}

/**
 * Files the match in the history, as it stands, if `trigger` is a reason to
 * (see shouldFile). The same match filed again replaces its earlier entry.
 */
function file(trigger) {
  const match = currentMatch();
  if (!shouldFile(trigger, match)) return;

  historyStore.save(fileEntry(historyStore.load().entries, entryOf(match, Date.now())));
  showResults();
  sharer.historyChanged();
}

function deleteResult(id) {
  historyStore.save(removeEntry(historyStore.load().entries, id));
  sharer.historyChanged();
  showResults();
}

function deleteAllResults() {
  historyStore.save([]);
  sharer.historyChanged();
  showResults();
}

// ------------------------------------------------------------------ sharing

const NOT_SET_UP = "Sharing isn't set up in this build yet.";
const NO_INTERNET =
  "No internet. Sharing needs a connection to start — try again when you have a signal.";

let shownMode = null;

function renderShare() {
  const mode = sharer.mode();
  ui.renderShare({ mode, status: sharer.status(), link: sharer.link() });

  // Whether deletions reach the web changes with the mode, not with each send.
  if (mode !== shownMode) {
    shownMode = mode;
    showResults();
  }
}

let starting = false;

/**
 * Off, the first tap turns sharing on and sends the link once the id is
 * claimed; on, it opens the sheet with the link, Results and Stop sharing.
 */
async function share() {
  // Before the database exists, there is nowhere to send to.
  if (!DATABASE_URL) {
    ui.showShareProblem(NOT_SET_UP);
    return;
  }
  if (sharer.mode() === "on") {
    ui.openShare();
    return;
  }

  // A second tap while the first is still claiming would send the link twice.
  if (starting) return;
  starting = true;
  const result = await sharer.start();
  starting = false;

  // The link box is drawn when the dot changes, and a point scored during the
  // first send keeps the dot amber past this: "Link copied" must show the link.
  renderShare();
  if (result.ok) shareLink(result.link);
  else ui.showShareProblem(NO_INTERNET);
}

function sendLink() {
  const link = sharer.link();
  if (link) shareLink(link);
}

/**
 * Android's share menu through the bridge. In a browser, the system share
 * sheet where there is one, else the clipboard.
 */
async function shareLink(link) {
  if (native && typeof native.share === "function") {
    native.share(link);
    return;
  }

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ url: link });
      return;
    } catch (error) {
      // Closed by the person: nothing to do. Refused (it needs a fresh tap,
      // and the claim took a while): copy it instead.
      if (error && error.name === "AbortError") return;
    }
  }

  try {
    await navigator.clipboard.writeText(link);
    ui.openShare("Link copied");
  } catch {
    ui.openShare("Copy the link above to send it.");
  }
}

/** Filed first, as it stands: once the live record is gone it would be on the web nowhere. */
function stopSharing() {
  file("stopped-sharing");
  sharer.stop();
}

// -------------------------------------------------------------------- voice

/**
 * The native side, when there is one. In a browser tab there is no recogniser,
 * and the scoreboard is simply a touch scoreboard.
 */
const native = window.PadelNative;
const callNative = (method, ...args) => {
  if (native && typeof native[method] === "function") native[method](...args);
};

const clock = (t) => new Date(t).toTimeString().slice(0, 8);

function logLine(entry) {
  const heard = entry.tokens
    ? `  [${entry.before ?? "·"} | ${entry.tokens.join(" ")} | ${entry.after ?? "·"}]`
    : "";
  const level = Number.isFinite(entry.rms) ? `  ${entry.rms.toFixed(0)} dB` : "";

  return `${clock(entry.t)}  ${entry.action.padEnd(14)} «${entry.text}»${heard}${level}`;
}

/**
 * Americano counts plain points with no server to call them, so it stays on
 * touch. A match that was ended is a result, and a result does not take calls.
 */
const offReason = () => voiceOffReason(format, ended);
const voiceOn = () => !offReason();

const voice = createVoice({
  now: () => Date.now(),
  isEnabled: voiceOn,
  getMatch: () => session,
  commit: (points) => apply(commit(session, points)),
  undo: () => apply(undo(session)),
  swap: swapSides,
  tone: (kind) => callNative("tone", kind),
  setGrammar: (name, phrases) => callNative("setGrammar", name, JSON.stringify(phrases)),
  log: (entry) => ui.logVoice(logLine(entry)),
  showHeard: ui.showHeard,
  clearHeard: ui.clearHeard,
});

function syncVoiceEnabled() {
  callNative("setVoiceEnabled", voiceOn());
}

const parse = (json) => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

window.padelVoice = {
  partial: voice.partial,
  final: voice.final,
  /** The native side's own account of what it did, kept with everything heard. */
  log(json) {
    const entry = parse(json);
    if (entry) ui.logVoice(`${clock(entry.t)}  native         ${entry.text}`);
  },
  status(json) {
    const status = parse(json);
    if (!status) return;

    // The native side knows voice is off; only the page knows why.
    const off = status.state === "off" && offReason();
    ui.showVoiceStatus(off ? { ...status, message: off } : status);
  },
};

// -------------------------------------------------------------- screen wake

let wakeLock = null;

async function keepAwake() {
  if (!("wakeLock" in navigator)) return;

  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch {
    // Denied or unsupported. The scoreboard still works, the screen just sleeps.
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !wakeLock) keepAwake();
});

// ------------------------------------------------------------------- start

ui.renderFormats(format);
ui.renderNames(names);
ui.renderFirstServer(session.firstServer);
ui.renderAutoEnds(autoEnds);
ui.renderTouchLock(saved.touchLocked);
show();

// Sharing as it was left: on sends the current record, stopping the delete.
renderShare();
sharer.resume();
window.addEventListener("online", () => sharer.online());

// Tell the native side the page is listening, then what it should listen for.
callNative("ready");
syncVoiceEnabled();
voice.resync();

// A wake lock needs a user gesture on some builds, so try immediately and
// again on the first interaction.
keepAwake();
document.addEventListener("pointerdown", () => keepAwake(), { once: true });
