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
 *   up. One request at a time, so states go out in order, and a change made
 *   during a send goes out right after it. A request given up on (no answer in
 *   time, or making way for a live update) may still reach the database later
 *   than the one after it; that is rare, and the next change puts it right.
 * - stopping: delete the live record, so viewers see "not shared right now",
 *   and keep at it, across restarts, until it lands. Only then is it off. A
 *   history change that has not gone up by then stays marked, and goes up
 *   with the next share.
 *
 * The live record and the history travel in one request until a request
 * carrying the history fails or is refused. From then on they go apart: the
 * live record (or the delete) first and alone, and the history in a request
 * of its own only once that has landed. The history can be fifty times the
 * size of the live record, so on a weak signal it may keep timing out, and an
 * entry the rules refuse would be refused every time: neither may hold up the
 * board, or keep a stop from finishing. Apart, a history upload in flight
 * gives way to a live update, one that failed waits its own RETRY_MS, and one
 * the rules refused is not sent again until the history changes. They travel
 * together again once the history has landed.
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

// What a request carries.
const BOTH = "both"; // the live record (or its deletion), and the history if it is due
const LIVE = "live"; // the live record (or its deletion) alone
const HISTORY = "history"; // the history alone

const backoff = (count) => RETRY_MS[Math.min(count, RETRY_MS.length - 1)];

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
  let inFlight = null; // what the request out now carries, or null
  let abortInFlight = null; // gives up on that request
  let again = false; // send once more when the request in flight is done
  let timer = null;
  let retrying = false; // the timer is a retry, not a debounce
  let failures = 0;
  let reclaimed = false; // a refused write has claimed again since the last success
  let fullHistory = false; // the next history sent is the whole of it, changed or not

  // The live record (or its deletion) is owed until a request carrying it
  // lands with no change made since it was built. Owed from the start: this
  // session has not sent anything yet.
  let liveRev = 1;
  let liveLanded = 0;

  let apart = false; // the history travels on its own, after the live record
  let historyTimer = null; // a history upload that failed waits for this
  let historyFailures = 0;
  let refusedRev = null; // the history the rules refused, by rev: not sent again until it changes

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

  const liveOwed = () => liveLanded !== liveRev;

  const historyDue = (history) => (fullHistory || history.dirty) && history.rev !== refusedRev;

  /** The only place that touches the network, behind the guard on mode. */
  async function request({ url, method, body }) {
    if (state.mode === "off" && !claiming) return FAILED;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    abortInFlight = () => controller.abort();
    try {
      const response = await fetch(url, { method, body, signal: controller.signal });
      if (response.status >= 200 && response.status < 300) return LANDED;
      return isRefused(response.status) ? REFUSED : FAILED;
    } catch {
      return FAILED; // no signal, no answer in time, or given up for a live update
    } finally {
      clearTimeout(timeout);
      abortInFlight = null;
    }
  }

  /**
   * What the next request should carry, or null if nothing is owed now:
   * apart, the history waits while the live record is owed, while its retry
   * is pending, and after a refusal until it changes.
   */
  function nextKind() {
    if (!apart) return BOTH;
    if (liveOwed()) return LIVE;
    return historyTimer === null && historyDue(historyStore.load()) ? HISTORY : null;
  }

  /** The request for `kind`; the live record is its deletion while stopping. */
  function build(kind) {
    const deleting = state.mode === "stopping";
    const withLive = kind !== HISTORY;
    const history = historyStore.load();
    const withHistory = kind === HISTORY || (kind === BOTH && historyDue(history));
    const req = publishRequest(db, state.id, state.key, {
      live: withLive ? (deleting ? null : getLive()) : undefined,
      history: withHistory ? history.entries : undefined,
    });
    const full = withHistory && fullHistory;
    if (withHistory) fullHistory = false;
    return {
      req,
      kind,
      deleting: withLive && deleting,
      full,
      rev: withHistory ? history.rev : null,
      liveRev: withLive ? liveRev : null,
    };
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

  function cancelHistoryTimer() {
    if (historyTimer !== null) clearTimeout(historyTimer);
    historyTimer = null;
  }

  /** A pending debounce or retry sends the live record first, and the history follows it. */
  function waitForHistory(ms) {
    cancelHistoryTimer();
    historyTimer = setTimeout(() => {
      historyTimer = null;
      if (timer === null) flush();
    }, ms);
  }

  /** Sends now, or right after the request in flight; resolves once a send it started is done. */
  function flush() {
    if (state.mode === "off") return Promise.resolve();
    if (inFlight) {
      again = true;
      // A history upload on a weak signal could hold the board up for
      // REQUEST_TIMEOUT_MS: it gives way, and is tried again later.
      if (inFlight === HISTORY && liveOwed() && abortInFlight) abortInFlight();
      setStatus(busy());
      return Promise.resolve();
    }
    cancelTimer();
    return send();
  }

  async function send() {
    again = false;
    let sent = null;
    let outcome = FAILED;
    try {
      const kind = nextKind();
      if (kind === null) {
        settled();
        return;
      }
      inFlight = kind;
      setStatus(busy());
      sent = build(kind);
      outcome = await request(sent.req);
      // Only a request carrying the live record says much about the id: the
      // history goes alone just after one of those landed.
      if (outcome === REFUSED && sent.liveRev !== null && !reclaimed) {
        // If the database was cleared, our id went with it: claim it again (the
        // rules refuse this while it is still registered) and try once more.
        reclaimed = true;
        if ((await request(claimRequest(db, state.id, state.key))) === LANDED) {
          // The clean-up took the history too: all of it goes up again.
          fullHistory = true;
          refusedRev = null;
        } else if (sent.rev !== null) {
          // Still ours, so the history may be what the rules refused: the
          // board goes on without it.
          if (sent.full) fullHistory = true;
          apart = true;
        }
        sent = build(nextKind() ?? LIVE);
        inFlight = sent.kind;
        outcome = await request(sent.req);
      }
    } catch {
      outcome = FAILED; // the record or the history could not be read
    }

    inFlight = null;
    if (outcome === LANDED) landed(sent);
    else if (sent?.kind === HISTORY) historyMissed(sent, outcome);
    else failed(sent);
  }

  function landed(sent) {
    reclaimed = false;
    if (sent.liveRev !== null) {
      failures = 0;
      liveLanded = sent.liveRev;
    }
    if (sent.rev !== null) {
      historyStore.markClean(sent.rev);
      historyFailures = 0;
      apart = false; // the history got through: the two can travel together again
    }

    // A delete that lands after start() turned sharing back on is not the end.
    if (sent.deleting && state.mode === "stopping") {
      save({ mode: "off" });
      again = false;
      cancelTimer();
      cancelHistoryTimer();
      setStatus("off");
      return;
    }

    settled();
  }

  /** After a request: anything waiting goes now, else the dot says where things stand. */
  function settled() {
    if (again || (apart && nextKind() === HISTORY)) {
      flush();
      return;
    }
    setStatus(historyTimer !== null ? "retrying" : "ok");
  }

  function failed(sent) {
    if (sent?.full) fullHistory = true; // the whole history still has to go up
    // The history may be what failed, by its size on a weak signal or by an
    // entry the rules refuse: the next tries send the live record alone.
    if (sent && sent.rev !== null) apart = true;
    if (state.mode === "off") return;
    again = false; // the retry sends whatever is current then
    setStatus("retrying");
    wait(backoff(failures), true);
    failures += 1;
  }

  /** A history upload on its own that did not land; the live record is not held up by it. */
  function historyMissed(sent, outcome) {
    if (sent.full) fullHistory = true;
    if (outcome === REFUSED) {
      refusedRev = sent.rev; // the same list would be refused again
      historyFailures = 0;
    } else if (state.mode === "on") {
      waitForHistory(backoff(historyFailures));
      historyFailures += 1;
    }
    settled();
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
        liveRev += 1;
        const probe = build(BOTH);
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
    liveRev += 1;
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
  function schedule() {
    if (state.mode === "off") {
      if (claiming) missed = true;
      return;
    }
    if (!retrying) wait(DEBOUNCE_MS, false);
  }

  /** The match changed: the live record is owed. */
  function changed() {
    liveRev += 1;
    schedule();
  }

  /** A request in flight is left alone: REQUEST_TIMEOUT_MS already bounds it. */
  function online() {
    const historyWaiting = historyTimer !== null;
    cancelHistoryTimer();
    if (retrying || historyWaiting) flush();
  }

  function stop() {
    if (state.mode !== "on") return;
    save({ mode: "stopping" });
    liveRev += 1; // the delete is owed now
    cancelHistoryTimer(); // apart, the history does not go while stopping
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
    historyChanged: schedule,
    online,
    resume,
    link: () => (state.claimed && state.id ? linkFor(state.id) : null),
    mode: () => state.mode,
    status: () => status,
  };
}
