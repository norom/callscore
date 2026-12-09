/**
 * The requests a share sends to the Firebase Realtime Database over REST.
 *
 * Pure: these only describe a request (url, method, body); the sender does the
 * fetching. The database rules accept a change under `pub/<id>` only when the
 * same multi-location PATCH at the root also writes `proof/<id>/<key>` as the
 * server's timestamp, where `<key>` is this install's secret, stored once in
 * `owners/<id>`. So every publish carries that proof.
 *
 * Writes ask for `print=silent`: the database then answers 204 with no body
 * instead of echoing the whole write back, up to 50 KB of history over mobile
 * data for nothing. Only the status is read.
 */

/** Firebase fills this in with its own clock, so a phone's wrong clock cannot fake a proof. */
export const SERVER_TIME = Object.freeze({ ".sv": "timestamp" });

const SILENT = "?print=silent";

/** Registers the install's key under its id; the rules allow this only once per id. */
export function claimRequest(db, id, key) {
  return { url: `${db}/owners/${id}.json${SILENT}`, method: "PUT", body: JSON.stringify(key) };
}

/**
 * One atomic PATCH at the root. `live` undefined leaves the live record alone,
 * null deletes it, a wire record replaces it (stamped with the server time).
 * `history` undefined leaves it alone; a list replaces the whole node, keyed by
 * match id so the same match never appears twice, and an empty list deletes it.
 */
export function publishRequest(db, id, key, { live, history } = {}) {
  const body = { [`proof/${id}/${key}`]: SERVER_TIME };

  if (live !== undefined) {
    body[`pub/${id}/live`] = live === null ? null : { ...live, t: SERVER_TIME };
  }

  if (history !== undefined) {
    body[`pub/${id}/history`] = history.length === 0
      ? null
      : Object.fromEntries(history.map((entry) => [entry.id, entry]));
  }

  return { url: `${db}/.json${SILENT}`, method: "PATCH", body: JSON.stringify(body) };
}

/** Where a viewer reads the whole public node: live record and history. */
export function streamUrl(db, id) {
  return `${db}/pub/${id}.json`;
}

/** The rules said no (or the key is wrong); retrying the same request will not help. */
export function isRefused(status) {
  return status === 401 || status === 403;
}
