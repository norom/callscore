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
 */

const KEY = "padel-audio-share";
const MODES = new Set(["off", "on", "stopping"]);

const OFF = Object.freeze({ id: null, key: null, claimed: false, mode: "off" });

const textOrNull = (value) => (typeof value === "string" && value ? value : null);

function parse(raw) {
  if (!raw) return OFF;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return OFF;
  }

  if (!data || typeof data !== "object") return OFF;

  const id = textOrNull(data.id);
  const key = textOrNull(data.key);
  let mode = MODES.has(data.mode) ? data.mode : "off";
  // Sharing without an identity cannot publish or clean up; treat it as off.
  if (mode !== "off" && (!id || !key)) mode = "off";

  return { id, key, claimed: data.claimed === true, mode };
}

export function createShareStore(storage, key = KEY) {
  return {
    load() {
      try {
        return parse(storage.getItem(key));
      } catch {
        return OFF;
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
