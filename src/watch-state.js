/**
 * What the viewer page knows: the link it was opened with, the shared record
 * as the database streams it, and how fresh that record is.
 *
 * Pure, so the page itself only has to wire these to the screen. Everything
 * here arrives from the network and is treated as untrusted.
 */

import { fromWire } from "./record.js";
import { clockText, dayText } from "./history.js";

const ID_PATTERN = /^[A-Za-z0-9_-]{16,40}$/;

/** A record older than this is no longer being updated. */
export const STALE_MS = 60_000;

/** The id after "#", or null if the link is missing it or it is not one. */
export function idFromHash(hash) {
  const id = String(hash ?? "").replace(/^#/, "");
  return ID_PATTERN.test(id) ? id : null;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A copy of `node` with `value` at `segments`; null removes, and empty parents go with it. */
function setAt(node, segments, value) {
  if (segments.length === 0) return value ?? null;

  const [head, ...rest] = segments;
  const copy = isObject(node) ? { ...node } : {};
  const next = setAt(copy[head], rest, value);

  if (next === null || next === undefined) delete copy[head];
  else copy[head] = next;

  return Object.keys(copy).length === 0 ? null : copy;
}

const segmentsOf = (path) => String(path ?? "/").split("/").filter(Boolean);

/**
 * Applies one `put` or `patch` event of the database's stream and returns the
 * new doc. `put` replaces what is at the path; `patch` replaces only the
 * children named in the data.
 */
export function applyStreamEvent(doc, type, { path, data }) {
  const at = segmentsOf(path);

  if (type === "put") return setAt(doc, at, data);

  let next = doc;
  if (isObject(data)) {
    for (const [key, value] of Object.entries(data)) {
      next = setAt(next, [...at, ...segmentsOf(key)], value);
    }
  }
  return next;
}

export function liveStatus(doc, nowMs, connected) {
  if (!connected) return { kind: "unreachable" };

  const live = doc?.live;
  if (!fromWire(live)) return { kind: "off" };

  const age = Number.isFinite(live.t) ? Math.max(0, nowMs - live.t) : 0;
  if (age > STALE_MS) return { kind: "stale", minutes: Math.floor(age / 60_000), at: live.t };
  return { kind: "live" };
}

/** Minutes for the first hour, then hours, then, after a day, when it was. */
function sinceText({ minutes, at }) {
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const d = new Date(at);
  return `${dayText(d)}, ${clockText(d)}`;
}

export function statusText(status) {
  switch (status.kind) {
    case "live":
      return "Live";
    case "stale":
      return `Last update ${sinceText(status)}`;
    case "unreachable":
      return "Can't reach the score — retrying";
    default:
      return "Not shared right now";
  }
}

/** The entries that can be read, newest first. */
export function historyOf(doc) {
  const entries = isObject(doc?.history) ? Object.values(doc.history) : [];
  return entries
    .filter((entry) => fromWire(entry) && Number.isFinite(entry.fin))
    .sort((a, b) => b.fin - a.fin);
}
