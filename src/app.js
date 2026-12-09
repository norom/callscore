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

const store = createStore(window.localStorage);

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
  session = next;
  const now = Date.now();
  store.savePoints(session.points, now);
  // The rule storage applies: no points, no times; else first kept, last is now.
  if (session.points.length === 0) {
    firstAt = null;
    lastAt = null;
  } else {
    firstAt = firstAt ?? now;
    lastAt = now;
  }
  show();

  // Flash whoever just scored — the at-distance sign that it landed. An undo or
  // a corrected game is not a point won, so it does not flash.
  for (const team of new Set(added(before, session.points))) ui.flash(team);

  // A point by touch can start or end a tie-break just as a spoken one can.
  voice.sync();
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
}

function setAutoEnds(on) {
  autoEnds = on;
  store.saveAutoEnds(on);
  show();
}

/**
 * Stop here and call it the result — or, tapped by mistake, carry on. Nothing
 * is lost either way: the points stay as they are, only the board is frozen.
 */
function setEnded(on) {
  ended = on;
  store.saveEnded(on);
  syncVoiceEnabled();
  show();
}

/** Voice is not part of this: the whole point is to play on by voice alone. */
function setTouchLocked(on) {
  store.saveTouchLocked(on);
  ui.renderTouchLock(on);
}

function newMatch(chosen, firstServer, chosenNames) {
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

// Tell the native side the page is listening, then what it should listen for.
callNative("ready");
syncVoiceEnabled();
voice.resync();

// A wake lock needs a user gesture on some builds, so try immediately and
// again on the first interaction.
keepAwake();
document.addEventListener("pointerdown", () => keepAwake(), { once: true });
