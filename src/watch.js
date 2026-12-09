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

/** How long to wait before opening the stream again after the server refused it, growing. */
const REOPEN_MS = [15_000, 30_000, 60_000];

const board = document.querySelector(".board");
const statusEl = document.getElementById("watchStatus");
const offEl = document.getElementById("watchOff");
const list = document.getElementById("resultsList");

function say(text) {
  statusEl.textContent = text;
  offEl.textContent = text;
}

/**
 * Without a live record there is no board to show: a score left from before,
 * or the 0 : 0 the page starts with, would read as a match being played. The
 * message takes its place, and the results move up. The page starts this way.
 */
function showBoard(on) {
  board.classList.toggle("board--off", !on);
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
    // Shown before it is drawn: the score is sized to the room it has.
    showBoard(Boolean(match));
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
    showBoard(false);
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

  let refusals = 0; // streams the server closed for good in a row

  /**
   * One stream at a time. EventSource reconnects by itself after a dropped
   * connection, but gives up for good when the server answers with an error
   * (a refusal, or a database that is down); then a new one is opened after a
   * wait, so "retrying" stays true. Its first event is the whole node again.
   */
  function open() {
    const stream = new EventSource(streamUrl(DATABASE_URL, id));
    stream.addEventListener("put", onEvent("put"));
    stream.addEventListener("patch", onEvent("patch"));
    // Access was taken away: what was shown is no longer shared.
    stream.addEventListener("cancel", () => notShared());
    stream.addEventListener("auth_revoked", () => notShared());
    stream.addEventListener("open", () => {
      connected = true;
      refusals = 0;
      refreshStatus();
    });
    // Until it reconnects, the score may be stale.
    stream.addEventListener("error", () => {
      connected = false;
      refreshStatus();
      if (stream.readyState !== EventSource.CLOSED) return;
      stream.close();
      setTimeout(open, REOPEN_MS[Math.min(refusals, REOPEN_MS.length - 1)]);
      refusals += 1;
    });
  }

  renderResults(list, []);
  say("Connecting…");
  open();

  setInterval(refreshStatus, REFRESH_MS);
}

start();
