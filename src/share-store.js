/**
 * Whether this phone is sharing its match, remembered across restarts.
 *
 * Kept apart from the match's own storage so sharing can be switched off
 * without touching the match. Storage is untrusted, as in storage.js: reads
 * and writes never throw, and anything malformed reads as "not sharing".
 *
 * - id, key: the public id viewers use and the secret that proves ownership.
 * - claimed: whether the key has been registered with the database yet.
 * - mode: "off", "on", or "stopping" (live record still to be deleted).
 *
 * An id or key must look like one ids.js makes and the database rules accept
 * (URL-safe, 16–40 and 32–64 characters): anything else would be refused at
 * every write, or would put a stray "/" or "." into a request path.
 */

const KEY = "padel-audio-share";
const MODES = new Set(["off", "on", "stopping"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{16,40}$/;
const KEY_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

/** A fresh object each time: callers may change what load() gives them. */
const off = () => ({ id: null, key: null, claimed: false, mode: "off" });

const matchOrNull = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : null);

function parse(raw) {
  if (!raw) return off();

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return off();
  }

  if (!data || typeof data !== "object") return off();

  const id = matchOrNull(data.id, ID_PATTERN);
  const key = matchOrNull(data.key, KEY_PATTERN);
  // Without both there is no identity to own, publish with, or clean up:
  // nothing can be claimed, and sharing is off.
  const whole = id !== null && key !== null;
  const mode = whole && MODES.has(data.mode) ? data.mode : "off";

  return { id, key, claimed: whole && data.claimed === true, mode };
}

export function createShareStore(storage, key = KEY) {
  return {
    load() {
      try {
        return parse(storage.getItem(key));
      } catch {
        return off();
      }
    },

    save(state) {
      try {
        storage.setItem(key, JSON.stringify(state));
      } catch {
        // Blocked or full: sharing just will not survive a restart.
      }
    },
  };
}
