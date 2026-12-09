/**
 * The record of a match that travels to the shared database and back.
 *
 * It is the stored match in a short form, with the point list packed into one
 * string like "ABBA", so a long match stays far under the database's size
 * limits and a viewer can rebuild the whole scoreboard from it. What comes
 * back is untrusted, like local storage: anything this version cannot read
 * becomes null rather than a half-valid match.
 */

export const WIRE_VERSION = 1;
export const MAX_POINTS = 4000;
export const MAX_NAME = 40;

const TEAMS = new Set(["A", "B"]);

const TENNIS = Object.freeze({ kind: "tennis" });
const UNLIMITED = Object.freeze({ kind: "unlimited" });
const DEFAULT_AMERICANO_TARGET = 24;

/**
 * Anything that is not a format this app knows how to play is treated as
 * tennis. A scoreboard that refuses to open because of a stored value is worse
 * than one that opens on the wrong format, which is one tap to correct. It is
 * tennis rather than the default for a fresh install because a stored match
 * without a format predates the others, and it must not reopen a decided result.
 */
export function parseFormat(value) {
  if (!value || typeof value !== "object") return TENNIS;
  if (value.kind === "unlimited") return UNLIMITED;
  if (value.kind !== "americano") return TENNIS;

  const target = Number(value.target);
  return {
    kind: "americano",
    target: Number.isInteger(target) && target > 0 ? target : DEFAULT_AMERICANO_TARGET,
  };
}

/** A team name as typed: no stray spaces, one line's worth, never too long. */
export function cleanName(text) {
  if (typeof text !== "string") return "";
  const cut = text.trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
  // Length is counted in UTF-16 units, as the database rules count it, so an
  // emoji can be cut in half: drop the orphaned first half.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function parseNames(value) {
  const names = value && typeof value === "object" ? value : {};
  return { A: cleanName(names.A), B: cleanName(names.B) };
}

export function toWire(match) {
  const wire = {
    v: WIRE_VERSION,
    id: match.matchId,
    p: match.points.join(""),
    fs: match.firstServer,
    fmt: match.format,
    sw: match.swapped,
    ae: match.autoEnds,
    end: match.ended,
    n: match.names,
  };
  if (match.firstAt != null) wire.t0 = match.firstAt;
  if (match.lastAt != null) wire.t1 = match.lastAt;
  return wire;
}

const timeOrNull = (value) => (Number.isFinite(value) ? value : null);

export function fromWire(value) {
  if (!value || typeof value !== "object") return null;
  if (value.v !== WIRE_VERSION) return null;
  if (typeof value.id !== "string") return null;
  if (typeof value.p !== "string" || value.p.length > MAX_POINTS || !/^[AB]*$/.test(value.p)) {
    return null;
  }
  if (!TEAMS.has(value.fs)) return null;

  return {
    matchId: value.id,
    points: [...value.p],
    firstServer: value.fs,
    format: parseFormat(value.fmt),
    swapped: value.sw === true,
    autoEnds: value.ae === true,
    ended: value.end === true,
    names: parseNames(value.n),
    firstAt: timeOrNull(value.t0),
    lastAt: timeOrNull(value.t1),
  };
}
