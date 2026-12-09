/**
 * The page friends open to watch a match: the same board as the app, fed from
 * the shared database instead of a match in progress, and the past results.
 * It only reads.
 */

import { boardView } from "./board.js";
import { createBoardUI } from "./board-ui.js";
import { streamUrl } from "./firebase.js";
import { fromWire } from "./record.js";
import { renderResults } from "./results-ui.js";
import { DATABASE_URL } from "./share-config.js";
import { applyStreamEvent, historyOf, idFromHash, liveStatus, statusText } from "./watch-state.js";

const REFRESH_MS = 15_000;

const statusEl = document.getElementById("watchStatus");
const list = document.getElementById("resultsList");

function say(text) {
  statusEl.textContent = text;
}

/** The points `after` adds to `before`, or none if it is not a continuation. */
function added(before, after) {
  const continues = after.length > before.length && before.every((team, i) => team === after[i]);
  return continues ? after.slice(before.length) : [];
}

function start() {
  const id = idFromHash(location.hash);
  if (id === null) return say("This link is incomplete — ask for it again");
  if (DATABASE_URL === "") return say("Sharing isn't set up yet");

  const ui = createBoardUI();
  let doc = null;
  let connected = false;
  let shown = null; // the match last drawn, to see which side scored

  function refreshStatus() {
    say(statusText(liveStatus(doc, Date.now(), connected)));
  }

  function draw() {
    const match = fromWire(doc?.live);
    if (match) {
      ui.render(boardView(match));
      if (shown && shown.matchId === match.matchId) {
        for (const team of new Set(added(shown.points, match.points))) ui.flash(team);
      }
    }
    shown = match;
    renderResults(list, historyOf(doc));
    refreshStatus();
  }

  function notShared() {
    doc = null;
    shown = null;
    renderResults(list, []);
    refreshStatus();
  }

  function onEvent(type) {
    return (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!payload || typeof payload !== "object") return;
      doc = applyStreamEvent(doc, type, payload);
      draw();
    };
  }

  renderResults(list, []);
  say("Connecting…");

  const stream = new EventSource(streamUrl(DATABASE_URL, id));
  stream.addEventListener("put", onEvent("put"));
  stream.addEventListener("patch", onEvent("patch"));
  // Access was taken away: what was shown is no longer shared.
  stream.addEventListener("cancel", () => notShared());
  stream.addEventListener("auth_revoked", () => notShared());
  stream.addEventListener("open", () => {
    connected = true;
    refreshStatus();
  });
  // EventSource reconnects by itself; until it does, the score may be stale.
  stream.addEventListener("error", () => {
    connected = false;
    refreshStatus();
  });

  setInterval(refreshStatus, REFRESH_MS);
}

start();
