/**
 * Where a share goes, and the link friends open to watch it.
 *
 * DATABASE_URL is filled in once the Firebase Realtime Database exists (no
 * trailing slash). It is public by design: it ships inside the app, and the
 * database rules (firebase/database.rules.json) are the protection, not
 * keeping the address secret.
 */

export const DATABASE_URL = "";

export const VIEWER_URL = "https://norom.github.io/callscore/watch.html";

/** The id goes after "#", so it never reaches GitHub Pages in a request. */
export function linkFor(id) {
  return VIEWER_URL + "#" + id;
}
