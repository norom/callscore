/**
 * Local persistence.
 *
 * Only the point list, who served first, the format, which way round the
 * board is, whether the match was ended by hand and whether touch is locked are
 * stored — everything else on the scoreboard is derived, so this stays small and cheap to write on every
 * point. Storage is treated as untrusted: a courtside phone that half-wrote a
 * value or has storage blocked must still show a working scoreboard.
 */

import { parseFormat } from "./record.js";

const KEY = "padel-audio";
const TEAMS = new Set(["A", "B"]);

const UNLIMITED = Object.freeze({ kind: "unlimited" });

const DEFAULT_FIRST_SERVER = "A";

export const EMPTY = Object.freeze({
  points: [],
  firstServer: DEFAULT_FIRST_SERVER,
  format: UNLIMITED,
  swapped: false,
  autoEnds: false,
  ended: false,
  touchLocked: false,
});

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
    return true;
  } catch {
    // Storage blocked or full. The match stays playable, it just will not
    // survive a restart — better than a scoreboard that throws mid-point.
    return false;
  }
}

function parse(raw) {
  if (!raw) return EMPTY;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY;
  }

  if (!data || typeof data !== "object") return EMPTY;

  const points =
    Array.isArray(data.points) && data.points.every((team) => TEAMS.has(team))
      ? data.points
      : [];

  const firstServer = TEAMS.has(data.firstServer) ? data.firstServer : DEFAULT_FIRST_SERVER;

  return {
    points,
    firstServer,
    format: parseFormat(data.format),
    swapped: data.swapped === true,
    autoEnds: data.autoEnds === true,
    ended: data.ended === true,
    touchLocked: data.touchLocked === true,
  };
}

export function createStore(storage, key = KEY) {
  const read = () => parse(readRaw(storage, key));
  const write = (next) => writeRaw(storage, key, JSON.stringify(next));

  return {
    load() {
      return read();
    },

    savePoints(points) {
      write({ ...read(), points: [...points] });
    },

    saveFormat(format) {
      write({ ...read(), format });
    },

    /** Which side of the screen Team A is on: the players changed ends. */
    saveSwapped(swapped) {
      write({ ...read(), swapped });
    },

    /** Whether the board changes ends by itself after odd games. */
    saveAutoEnds(autoEnds) {
      write({ ...read(), autoEnds });
    },

    /** The players stopped before the score decided it, and that is the result. */
    saveEnded(ended) {
      write({ ...read(), ended });
    },

    /** Whether the screen is ignoring touches, so a pocket cannot change the match. */
    saveTouchLocked(touchLocked) {
      write({ ...read(), touchLocked });
    },

    /** A new match: no points yet, and the team that serves the first game. */
    startMatch(firstServer) {
      write({ ...read(), points: [], firstServer, ended: false });
    },
  };
}
