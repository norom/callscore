/**
 * Where a share goes, and the link friends open to watch it.
 *
 * DATABASE_URL is the address of the Firebase Realtime Database (no trailing
 * slash). It is public by design: it ships inside the app, and the database
 * rules (firebase/database.rules.json) are the protection, not keeping the
 * address secret.
 */

export const DATABASE_URL = "https://callscore-2d599-default-rtdb.europe-west1.firebasedatabase.app";

export const VIEWER_URL = "https://norom.github.io/callscore/watch.html";

/** The id goes after "#", so it never reaches GitHub Pages in a request. */
export function linkFor(id) {
  return VIEWER_URL + "#" + id;
}
