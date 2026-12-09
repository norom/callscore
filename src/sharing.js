/**
 * The sender: keeps this phone's match on the web while sharing is on.
 *
 * A small state machine over the saved mode (share-store.js):
 *
 *   off --start()--> claim the id --> on --stop()--> stopping --delete lands--> off
 *                                      ^                 |
 *                                      +----start()------+
 *
 * - off: nothing here touches the network. Every request goes through one
 *   function that checks the mode; the only way past it while off is start()
 *   claiming the id, which must land before the link goes out, or someone
 *   holding the link could claim the id first and lock this phone out.
 * - on: after each change, wait DEBOUNCE_MS for corrections to settle, then
 *   send the current record, plus the history if it changed since it last went
 *   up. One request at a time, so an older state can never land after a newer
 *   one; a change made during a send goes out right after it.
 * - stopping: delete the live record, so viewers see "not shared right now",
 *   and keep at it, across restarts, until it lands. Only then is it off.
 *
 * A failed send waits RETRY_MS, longer each time, or goes at once when the
 * phone is back online, and it sends whatever is current then: old states are
 * never queued. A request with no answer after REQUEST_TIMEOUT_MS has failed:
 * when the signal drops mid-request, fetch can wait for minutes, and every
 * send would wait behind it.
 *
 * It is called from scoring code, so nothing in here throws to its caller,
 * and start()'s promise always resolves.
 */

import { claimRequest, publishRequest, isRefused } from "./firebase.js";
import { randomId, LINK_ID_LENGTH, KEY_LENGTH } from "./ids.js";
import { linkFor } from "./share-config.js";

export const DEBOUNCE_MS = 1000;
export const RETRY_MS = [2000, 5000, 15000, 30000];
export const REQUEST_TIMEOUT_MS = 15000;

// What became of a request.
const LANDED = "landed";
const REFUSED = "refused"; // the rules said no: the same request will not do better
const FAILED = "failed"; // no signal or a server problem: worth trying again
const PROBED = "probed"; // the claim was ours after all, and the first publish is done

export function createSharer({
  db, fetch, setTimeout, clearTimeout, shareStore, historyStore, getLive,
  makeId = randomId, onStatus = () => {},
}) {
  // Kept in memory and written through, so blocked storage costs only the
  // state across a restart, as share-store.js promises.
  let state = shareStore.load();
  // A sharing phone has not sent anything yet this session, and resume() is
  // about to: amber until that lands.
  let status = state.mode === "on" ? "sending" : state.mode;

  let starting = null; // the promise of a start() under way
  let claiming = false; // start() is claiming while still off: the one exception to the guard
  let missed = false; // a change came in while claiming
  let inFlight = false;
  let again = false; // send once more when the request in flight is done
  let timer = null;
  let retrying = false; // the timer is a retry, not a debounce
  let failures = 0;
  let reclaimed = false; // a refused write has claimed again since the last success
  let fullHistory = false; // the next send carries the whole history, changed or not

  function save(changes) {
    state = { ...state, ...changes };
    shareStore.save(state);
  }

  function setStatus(next) {
    if (next === status) return;
    status = next;
    try {
      onStatus(next);
    } catch {
      // A display that failed to draw must not stop the sending.
    }
  }

  const busy = () => (state.mode === "stopping" ? "stopping" : "sending");

  const identity = () => ({ id: makeId(LINK_ID_LENGTH), key: makeId(KEY_LENGTH), claimed: false });

  /** The only place that touches the network, behind the guard on mode. */
  async function request({ url, method, body }) {
    if (state.mode === "off" && !claiming) return FAILED;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, { method, body, signal: controller.signal });
      if (response.status >= 200 && response.status < 300) return LANDED;
      return isRefused(response.status) ? REFUSED : FAILED;
    } catch {
      return FAILED; // no signal, or no answer in time
    } finally {
      clearTimeout(timeout);
    }
  }

  /** The current record, or its deletion while stopping, with the history if it is due. */
  function build() {
    const deleting = state.mode === "stopping";
    const live = deleting ? null : getLive();
    const history = historyStore.load();
    const full = fullHistory;
    const withHistory = full || history.dirty;
    const req = publishRequest(db, state.id, state.key, {
      live,
      history: withHistory ? history.entries : undefined,
    });
    fullHistory = false;
    return { req, deleting, full, rev: withHistory ? history.rev : null };
  }

  function cancelTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    retrying = false;
  }

  function wait(ms, isRetry) {
    cancelTimer();
    retrying = isRetry;
    timer = setTimeout(() => {
      timer = null;
      retrying = false;
      flush();
    }, ms);
  }

  /** Sends now, or right after the request in flight; resolves once a send it started is done. */
  function flush() {
    if (state.mode === "off") return Promise.resolve();
    if (inFlight) {
      again = true;
      setStatus(busy());
      return Promise.resolve();
    }
    cancelTimer();
    return send();
  }

  async function send() {
    inFlight = true;
    again = false;
    setStatus(busy());

    let sent = null;
    let outcome = FAILED;
    try {
      sent = build();
      outcome = await request(sent.req);
      if (outcome === REFUSED && !reclaimed) {
        // If the database was cleared, our id went with it: claim it again (the
        // rules refuse this while it is still registered) and try once more.
        reclaimed = true;
        await request(claimRequest(db, state.id, state.key));
        outcome = await request(sent.req);
      }
    } catch {
      outcome = FAILED; // the record or the history could not be read
    }

    inFlight = false;
    if (outcome === LANDED) landed(sent);
    else failed(sent);
  }

  function landed(sent) {
    failures = 0;
    reclaimed = false;
    if (sent.rev !== null) historyStore.markClean(sent.rev);

    // A delete that lands after start() turned sharing back on is not the end.
    if (sent.deleting && state.mode === "stopping") {
      save({ mode: "off" });
      again = false;
      cancelTimer();
      setStatus("off");
      return;
    }

    if (again) flush();
    else setStatus("ok");
  }

  function failed(sent) {
    if (sent?.full) fullHistory = true; // the whole history still has to go up
    if (state.mode === "off") return;
    again = false; // the retry sends whatever is current then
    setStatus("retrying");
    wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)], true);
    failures += 1;
  }

  /**
   * Registers the key under the id, making the id first if there is none.
   * Saved before it is sent, so if the answer is lost the next try uses the
   * same id and key and can recognise the claim as its own.
   */
  async function claimId() {
    claiming = true;
    missed = false;
    setStatus("sending");
    try {
      if (!state.id || !state.key) save(identity());

      for (let fresh = false; ; fresh = true) {
        const claim = await request(claimRequest(db, state.id, state.key));
        if (claim === LANDED) {
          save({ claimed: true });
          return LANDED;
        }
        // A refused claim of an id made a moment ago is not a lost answer;
        // trying id after id would not help either.
        if (claim === FAILED || fresh) return FAILED;

        // Refused: perhaps our own earlier claim landed and only its answer
        // was lost. Only the key's owner can publish, so the first publish
        // tells, and if it lands it counts as the first one.
        fullHistory = true;
        const probe = build();
        const outcome = await request(probe.req);
        if (outcome === LANDED) {
          save({ claimed: true, mode: "on" });
          landed(probe);
          if (missed) changed();
          return PROBED;
        }
        if (outcome === FAILED) return FAILED;

        save(identity()); // someone else holds this id: the link never went out, so use another
      }
    } catch {
      return FAILED;
    } finally {
      claiming = false;
    }
  }

  async function turnOn() {
    save({ claimed: true, mode: "on" });
    fullHistory = true; // results deleted while sharing was off go from the web too
    await flush();
    return { ok: true, link: linkFor(state.id) };
  }

  async function begin() {
    if (state.mode === "on") return { ok: true, link: linkFor(state.id) };

    // Only an id never claimed needs claiming. Off after a stop, or still
    // stopping, the id is ours and its link already went out; a delete still
    // in flight is followed by the record, as any send is.
    if (state.mode === "off" && !state.claimed) {
      const claim = await claimId();
      if (claim === FAILED) {
        setStatus("off");
        return { ok: false };
      }
      if (claim === PROBED) return { ok: true, link: linkFor(state.id) };
    }
    return turnOn();
  }

  function start() {
    if (!starting) {
      starting = begin()
        .catch(() => ({ ok: false }))
        .finally(() => {
          starting = null;
        });
    }
    return starting;
  }

  /** A pending retry already sends what is current, so a change does not hurry it. */
  function changed() {
    if (state.mode === "off") {
      if (claiming) missed = true;
      return;
    }
    if (!retrying) wait(DEBOUNCE_MS, false);
  }

  /** A request in flight is left alone: REQUEST_TIMEOUT_MS already bounds it. */
  function online() {
    if (retrying) flush();
  }

  function stop() {
    if (state.mode !== "on") return;
    save({ mode: "stopping" });
    flush(); // now, with any changed history, not after the debounce
  }

  /** At app start: on sends the current record, stopping the delete, off nothing. */
  function resume() {
    flush();
  }

  return {
    start,
    stop,
    changed,
    // The history goes up with the next send whenever it is marked changed.
    historyChanged: changed,
    online,
    resume,
    link: () => (state.claimed && state.id ? linkFor(state.id) : null),
    mode: () => state.mode,
    status: () => status,
  };
}
