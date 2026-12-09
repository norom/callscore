/**
 * The history of finished matches.
 *
 * An entry is a match as it travels (see record.js) plus `fin`, when it was
 * filed. One entry per match id, newest first, the last HISTORY_LIMIT kept, so
 * the list stays small enough to sit in localStorage and to read at a glance.
 * Storage is treated as untrusted, as in storage.js.
 */

import { toWire, fromWire } from "./record.js";
import { rulesOf, teamName } from "./board.js";
import { derive, setScores } from "./match.js";
import { deriveAmericano } from "./americano.js";

export const HISTORY_LIMIT = 50;

const KEY = "padel-audio-history";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isAmericano = (match) => match.format.kind === "americano";

function stateOf(match) {
  return isAmericano(match)
    ? deriveAmericano(match.points, match.format.target)
    : derive(match.points, rulesOf(match.format));
}

/** The score ended it: a tennis winner, or an Americano round played out. */
export function isDecided(match) {
  return stateOf(match).matchOver;
}

/**
 * Whether a match belongs in the history. Deciding or ending it files it; being
 * replaced or no longer shared files it only if it never reached a result,
 * since a finished match was already filed when it finished.
 */
export function shouldFile(trigger, match) {
  if (match.points.length === 0) return false;
  if (trigger === "decided" || trigger === "ended") return true;
  return !match.ended && !isDecided(match);
}

export function outcomeOf(match) {
  const state = stateOf(match);
  if (state.matchOver) {
    if (isAmericano(match) && state.draw) return { kind: "draw" };
    return { kind: "won", team: state.winner };
  }
  return match.ended ? { kind: "ended" } : { kind: "not-finished" };
}

export function entryOf(match, fin) {
  return { ...toWire(match), fin };
}

/** Files an entry in place of any earlier one for the same match, newest first. */
export function fileEntry(entries, entry) {
  return [...entries.filter((e) => e.id !== entry.id), entry]
    .sort((a, b) => b.fin - a.fin)
    .slice(0, HISTORY_LIMIT);
}

export function removeEntry(entries, id) {
  return entries.filter((e) => e.id !== id);
}

const pad = (n) => String(n).padStart(2, "0");

/**
 * "Tue 8 Dec" and "19:30", in the phone's own time zone. Formatted by hand
 * rather than with Intl or toLocale*: a WebView's locale would change what
 * the line says.
 */
export const dayText = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
export const clockText = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function lengthText(t0, t1) {
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return "";
  const minutes = Math.round((t1 - t0) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function setsText(match) {
  if (isAmericano(match)) {
    const { A, B } = stateOf(match).points;
    return `${A}:${B}`;
  }
  // Before the first game is won there are no games to list, but a line with
  // no score in it reads as a fault: it shows the set in play, at 0:0.
  const sets = setScores(stateOf(match));
  return sets.length === 0 ? "0:0" : sets.map((s) => `${s.A}:${s.B}`).join(" ");
}

function formatText(format) {
  if (format.kind === "americano") return `Americano to ${format.target}`;
  return format.kind === "unlimited" ? "Unlimited sets" : "Best of 3";
}

/** One line of the history, as text. */
export function historyLine(entry) {
  const match = fromWire(entry);
  const outcome = outcomeOf(match);
  const d = new Date(match.firstAt ?? entry.fin);

  let text = "not finished";
  if (outcome.kind === "won") text = `${teamName(match.names, outcome.team)} won`;
  else if (outcome.kind === "draw") text = "draw";
  else if (outcome.kind === "ended") text = "ended";

  return {
    id: match.matchId,
    date: dayText(d),
    time: clockText(d),
    length: lengthText(match.firstAt, match.lastAt),
    left: teamName(match.names, "A"),
    right: teamName(match.names, "B"),
    sets: setsText(match),
    outcome: text,
    format: formatText(match.format),
  };
}

function readRaw(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage blocked or full: the history just will not survive a restart.
  }
}

function parse(raw) {
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!data || typeof data !== "object") return { entries: [], dirty: false, rev: 0 };

  const entries = Array.isArray(data.entries)
    ? data.entries.filter((e) => fromWire(e) !== null && Number.isFinite(e.fin))
    : [];
  return {
    entries,
    dirty: data.dirty === true,
    rev: Number.isInteger(data.rev) ? data.rev : 0,
  };
}

/**
 * `dirty` says the list has changed since it was last sent somewhere; `rev`
 * counts saves, so markClean(rev) cannot clear a change made after that rev.
 */
export function createHistoryStore(storage, key = KEY) {
  const read = () => parse(readRaw(storage, key));
  const write = (next) => writeRaw(storage, key, JSON.stringify(next));

  return {
    load: read,

    save(entries) {
      write({ entries, dirty: true, rev: read().rev + 1 });
    },

    markClean(rev) {
      const current = read();
      if (current.rev === rev) write({ ...current, dirty: false });
    },
  };
}
