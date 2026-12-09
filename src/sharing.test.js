import test from "node:test";
import assert from "node:assert/strict";

import { createSharer, DEBOUNCE_MS, RETRY_MS, REQUEST_TIMEOUT_MS } from "./sharing.js";
import { createShareStore } from "./share-store.js";
import { createHistoryStore } from "./history.js";
import { LINK_ID_LENGTH } from "./ids.js";
import { linkFor } from "./share-config.js";

const DB = "https://x.firebasedatabase.app";

/** Stand-in for localStorage. */
function fakeStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    get size() {
      return data.size;
    },
  };
}

/**
 * Timers on a clock that moves only when the test says so. Due callbacks run
 * in time order (ties in the order they were set), and a callback may set new
 * timers, which run in the same advance if they fall due within it.
 */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map();

  return {
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      pending.set(id, { id, at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due = null;
        for (const timer of pending.values()) {
          if (timer.at > end) continue;
          if (!due || timer.at < due.at || (timer.at === due.at && timer.id < due.id)) due = timer;
        }
        if (!due) break;
        pending.delete(due.id);
        now = due.at;
        due.fn();
      }
      now = end;
    },
    get pending() {
      return pending.size;
    },
  };
}

const response = (status) => ({ status, ok: status >= 200 && status < 300 });

/**
 * Answers each request with the next reply: a status, "throw" (no signal), or
 * "hold" (pending until release(status), or until its signal aborts it, as a
 * real fetch would). Running out of replies is a network error, so an
 * unexpected request shows up in `calls` rather than hanging.
 */
function fakeFetch(replies) {
  const calls = [];
  let held = null;

  const fetch = (url, { method, body, signal }) => {
    calls.push({ url, method, body: JSON.parse(body), signal });
    const reply = replies.shift();
    if (reply === undefined || reply === "throw") return Promise.reject(new TypeError("Failed to fetch"));
    if (reply === "hold") {
      return new Promise((resolve, reject) => {
        held = resolve;
        signal?.addEventListener("abort", () => {
          held = null;
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    }
    return Promise.resolve(response(reply));
  };

  const release = (status) => {
    const resolve = held;
    held = null;
    resolve(response(status));
  };

  return { fetch, calls, release };
}

/** The first id it makes is all "I", later ones all "J"; keys go "K" then "L". */
function fakeMakeId() {
  const made = new Map();
  return (length) => {
    const count = made.get(length) ?? 0;
    made.set(length, count + 1);
    const [first, later] = length === LINK_ID_LENGTH ? ["I", "J"] : ["K", "L"];
    return (count === 0 ? first : later).repeat(length);
  };
}

const wire = (over = {}) => ({
  v: 1, id: "m1", p: "AB", fs: "A", fmt: { kind: "unlimited" }, sw: false, ae: false, end: false,
  n: { A: "", B: "" }, ...over,
});
const entry = (id) => ({ ...wire({ id }), fin: 1 });
const pickMode = ({ claimed, mode }) => ({ claimed, mode });
const settle = () => new Promise((r) => setImmediate(r));
const I = "I".repeat(20);

/** What a request carried: "claim", "both", "live" (the record or its deletion) or "history". */
function kindOf({ method, body }) {
  if (method === "PUT") return "claim";
  const live = `pub/${I}/live` in body;
  const history = `pub/${I}/history` in body;
  if (live && history) return "both";
  return live ? "live" : "history";
}

function setup({ storage = fakeStorage(), replies = [], history, getLive = () => wire(), onStatus } = {}) {
  const timers = fakeTimers();
  const { fetch, calls, release } = fakeFetch([...replies]);
  const shareStore = createShareStore(storage);
  const historyStore = createHistoryStore(storage);
  if (history) historyStore.save(history);
  const statuses = [];
  const sharer = createSharer({
    db: DB,
    fetch,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    shareStore,
    historyStore,
    getLive,
    makeId: fakeMakeId(),
    onStatus: onStatus ?? ((status) => statuses.push(status)),
  });
  return { sharer, calls, timers, storage, shareStore, historyStore, release, statuses };
}

/** Sharing already on: a first share that landed, with what it sent forgotten. */
async function sharing(options = {}) {
  const shared = setup({ ...options, replies: [200, 200, ...(options.replies ?? [])] });
  assert.equal((await shared.sharer.start()).ok, true);
  shared.calls.length = 0;
  shared.statuses.length = 0;
  return shared;
}

test("the timings are the spec's", () => {
  assert.equal(DEBOUNCE_MS, 1000);
  assert.deepEqual(RETRY_MS, [2000, 5000, 15000, 30000]);
  assert.equal(REQUEST_TIMEOUT_MS, 15000);
});

test("off sends nothing", async () => {
  const { sharer, calls, timers } = setup();          // fetch replies: none
  sharer.changed(); sharer.historyChanged(); sharer.online();
  timers.advance(60_000); await settle();
  assert.equal(calls.length, 0);
});

test("stopping, resuming or coming online while off sends nothing either", async () => {
  const never = setup();
  never.sharer.stop(); never.sharer.resume(); never.sharer.online();
  never.timers.advance(60_000); await settle();
  assert.equal(never.calls.length, 0);
  assert.equal(never.shareStore.load().mode, "off");

  const stopped = await sharing({ replies: [200] });
  stopped.sharer.stop(); await settle();
  stopped.sharer.stop(); stopped.sharer.resume(); stopped.sharer.online(); stopped.sharer.historyChanged();
  stopped.timers.advance(60_000); await settle();
  assert.equal(stopped.calls.length, 1);
  assert.equal(stopped.sharer.status(), "off");
});

test("the first share claims, then sends the match and history", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [200, 200], history: [entry("m0")] });
  const result = await sharer.start();
  assert.deepEqual(result, { ok: true, link: linkFor("I".repeat(20)) });
  assert.equal(calls[0].method, "PUT");
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/live`]);
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/history`].m0);
  assert.deepEqual(pickMode(shareStore.load()), { claimed: true, mode: "on" });
});

test("no signal at the first share: nothing goes out, sharing stays off", async () => {
  const { sharer, calls, shareStore } = setup({ replies: ["throw"] });
  assert.deepEqual(await sharer.start(), { ok: false });
  assert.equal(shareStore.load().mode, "off");
  assert.equal(calls.length, 1);
});

test("a claim whose answer was lost is recognised as ours", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [401, 200] });   // claim refused; the probe is the first publish
  assert.equal((await sharer.start()).ok, true);
  assert.deepEqual(calls.map((c) => c.method), ["PUT", "PATCH"]);
  assert.equal(shareStore.load().id, "I".repeat(20));
  assert.equal(shareStore.load().claimed, true);
});

test("an id someone else holds is replaced before the link goes out", async () => {
  const { sharer, shareStore } = setup({ replies: [401, 401, 200, 200] });     // claim, probe refused, new claim, publish
  const result = await sharer.start();
  assert.equal(result.link, linkFor("J".repeat(20)));
  assert.equal(shareStore.load().id, "J".repeat(20));
});

test("quick changes go out once, a second after the last", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [200] });
  sharer.changed(); timers.advance(500); sharer.changed(); timers.advance(500); sharer.changed();
  timers.advance(999); await settle(); assert.equal(calls.length, 0);
  timers.advance(1); await settle(); assert.equal(calls.length, 1);
});

test("failures back off, and coming back online retries at once with the latest", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers } = await sharing({ replies: ["throw", "throw", 200], getLive: () => live });
  sharer.changed(); timers.advance(1000); await settle();
  assert.equal(sharer.status(), "retrying");
  timers.advance(1999); await settle(); assert.equal(calls.length, 1);
  timers.advance(1); await settle(); assert.equal(calls.length, 2);
  live.p = "AB"; sharer.online(); await settle();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].body[`pub/${"I".repeat(20)}/live`].p, "AB");
  assert.equal(sharer.status(), "ok");
});

test("a refused write claims once more, then carries on", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [401, 200, 200] });
  sharer.changed(); timers.advance(1000); await settle();
  assert.deepEqual(calls.map((c) => c.method), ["PATCH", "PUT", "PATCH"]);
});

test("stop deletes live, then sends nothing more", async () => {
  const { sharer, calls, timers, shareStore } = await sharing({ replies: [200] });
  sharer.stop(); await settle();
  assert.equal(calls[0].body[`pub/${"I".repeat(20)}/live`], null);
  assert.equal(shareStore.load().mode, "off");
  sharer.changed(); timers.advance(60_000); await settle();
  assert.equal(calls.length, 1);
});

test("a stop that could not be sent is finished after a restart", async () => {
  const first = await sharing({ replies: ["throw"] });
  first.sharer.stop(); await settle();
  assert.equal(first.shareStore.load().mode, "stopping");
  const again = setup({ storage: first.storage, replies: [200] });
  again.sharer.resume(); await settle();
  assert.equal(again.calls[0].body[`pub/${"I".repeat(20)}/live`], null);
  assert.equal(again.shareStore.load().mode, "off");
});

test("history changed mid-flight is sent again", async () => {
  const { sharer, calls, timers, historyStore, release } = await sharing({ replies: ["hold", 200] });  // "hold" = pending until release()
  historyStore.save([entry("a")]); sharer.historyChanged(); timers.advance(1000); await settle();
  historyStore.save([entry("a"), entry("b")]); sharer.historyChanged();
  release(200); await settle(); timers.advance(1000); await settle();
  assert.ok(calls[1].body[`pub/${"I".repeat(20)}/history`].b);
  assert.equal(historyStore.load().dirty, false);
});

// Beyond the plan's list: the paths where the sender has to choose.

test("status follows the sends, and every change is reported", async () => {
  const { sharer, timers, statuses } = setup({ replies: [200, 200, "throw", 200, 200] });
  assert.equal(sharer.status(), "off");
  await sharer.start();
  assert.deepEqual(statuses, ["sending", "ok"]);
  sharer.changed(); timers.advance(1000); await settle();
  sharer.online(); await settle();
  sharer.stop(); await settle();
  assert.deepEqual(statuses, ["sending", "ok", "sending", "retrying", "sending", "ok", "stopping", "off"]);
  assert.equal(sharer.mode(), "off");
});

test("a write still refused after the claim backs off, and claims again only after a success", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [401, 401, 401, 401, 200, 401, 401, 200] });
  const methods = () => calls.map((c) => c.method);
  sharer.changed(); timers.advance(1000); await settle();
  assert.deepEqual(methods(), ["PATCH", "PUT", "PATCH"]);
  assert.equal(sharer.status(), "retrying");
  timers.advance(RETRY_MS[0]); await settle();
  assert.deepEqual(methods(), ["PATCH", "PUT", "PATCH", "PATCH"]);
  assert.equal(sharer.status(), "retrying");
  timers.advance(RETRY_MS[1]); await settle();
  assert.deepEqual(methods(), ["PATCH", "PUT", "PATCH", "PATCH", "PATCH"]);
  assert.equal(sharer.status(), "ok");
  sharer.changed(); timers.advance(1000); await settle();
  assert.deepEqual(methods().slice(5), ["PATCH", "PUT", "PATCH"]);
  assert.equal(sharer.status(), "ok");
});

test("backing off waits longer each time, then keeps to the longest", async () => {
  const { sharer, calls, timers } = await sharing({ replies: Array(6).fill("throw") });
  sharer.changed(); timers.advance(1000); await settle();
  for (const wait of [...RETRY_MS, RETRY_MS.at(-1)]) {
    const before = calls.length;
    timers.advance(wait - 1); await settle(); assert.equal(calls.length, before);
    timers.advance(1); await settle(); assert.equal(calls.length, before + 1);
  }
});

test("sharing again while a stop is still going out keeps the link and sends the match", async () => {
  const { sharer, calls, shareStore } = await sharing({ replies: ["throw", 200] });
  sharer.stop(); await settle();
  assert.equal(sharer.status(), "retrying");
  assert.deepEqual(await sharer.start(), { ok: true, link: linkFor(I) });
  await settle();
  assert.deepEqual(calls.map((c) => c.method), ["PATCH", "PATCH"]);
  assert.ok(calls[1].body[`pub/${I}/live`]);
  assert.ok(`pub/${I}/history` in calls[1].body);
  assert.deepEqual(pickMode(shareStore.load()), { claimed: true, mode: "on" });
  assert.equal(sharer.status(), "ok");
});

test("a send already out when sharing stops is followed by the delete", async () => {
  const { sharer, calls, timers, shareStore, release } = await sharing({ replies: ["hold", 200] });
  sharer.changed(); timers.advance(1000); await settle();
  sharer.stop(); await settle();
  assert.equal(calls.length, 1);
  assert.equal(sharer.status(), "stopping");
  release(200); await settle();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body[`pub/${I}/live`], null);
  assert.equal(shareStore.load().mode, "off");
});

test("one request at a time: a change made during a send goes out right after it", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers, release } = await sharing({ replies: ["hold", 200], getLive: () => live });
  sharer.changed(); timers.advance(1000); await settle();
  live.p = "AB"; sharer.changed(); timers.advance(1000); await settle();
  assert.equal(calls.length, 1);
  release(200); await settle();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body[`pub/${I}/live`].p, "AB");
});

test("a probe that gets no answer keeps sharing off and the id for next time", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [401, "throw", 401, 200] });
  assert.deepEqual(await sharer.start(), { ok: false });
  assert.deepEqual(pickMode(shareStore.load()), { claimed: false, mode: "off" });
  assert.equal(sharer.status(), "off");
  assert.equal(sharer.link(), null);
  assert.deepEqual(await sharer.start(), { ok: true, link: linkFor(I) });
  assert.deepEqual(calls.map((c) => c.method), ["PUT", "PATCH", "PUT", "PATCH"]);
});

test("a new id that is refused too gives up rather than trying ids forever", async () => {
  const { sharer, calls, shareStore } = setup({ replies: [401, 401, 401] });
  assert.deepEqual(await sharer.start(), { ok: false });
  assert.equal(calls.length, 3);
  assert.equal(shareStore.load().mode, "off");
});

test("a database that answers with an error does not start sharing", async () => {
  const { sharer, shareStore } = setup({ replies: [500] });
  assert.deepEqual(await sharer.start(), { ok: false });
  assert.equal(shareStore.load().mode, "off");
});

test("opening the app while sharing sends the match, and the history only if it changed", async () => {
  const first = await sharing();
  const again = setup({ storage: first.storage, replies: [200, 200] });
  again.sharer.resume(); await settle();
  assert.ok(again.calls[0].body[`pub/${I}/live`]);
  assert.equal(`pub/${I}/history` in again.calls[0].body, false);
  again.historyStore.save([entry("a")]);
  again.sharer.historyChanged(); again.timers.advance(1000); await settle();
  assert.ok(again.calls[1].body[`pub/${I}/history`].a);
  assert.equal(again.sharer.link(), linkFor(I));
});

test("a broken record or status display never throws into scoring", async () => {
  let broken = false;
  const { sharer, calls, timers } = await sharing({
    replies: [200],
    getLive: () => { if (broken) throw new Error("bad match"); return wire(); },
    onStatus: () => { throw new Error("bad screen"); },
  });
  broken = true;
  assert.doesNotThrow(() => { sharer.changed(); timers.advance(1000); });
  await settle();
  assert.equal(calls.length, 0);
  assert.equal(sharer.status(), "retrying");
  broken = false;
  assert.doesNotThrow(() => sharer.online());
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(sharer.status(), "ok");
});

test("a delete that lands after sharing was turned back on is followed by the match", async () => {
  const { sharer, calls, shareStore, release } = await sharing({ replies: ["hold", 200] });
  sharer.stop(); await settle();
  assert.deepEqual(await sharer.start(), { ok: true, link: linkFor(I) });
  assert.equal(sharer.status(), "sending");
  release(200); await settle();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].body[`pub/${I}/live`]);
  assert.equal(shareStore.load().mode, "on");
  assert.equal(sharer.status(), "ok");
});

test("a change while a retry is waiting does not hurry it", async () => {
  const { sharer, calls, timers } = await sharing({ replies: ["throw", 200] });
  sharer.changed(); timers.advance(1000); await settle();
  sharer.changed(); timers.advance(1000); await settle();
  assert.equal(calls.length, 1);
  timers.advance(RETRY_MS[0] - 1000); await settle();
  assert.equal(calls.length, 2);
});

test("a point scored while the probe is out still goes up", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers, release } = setup({ replies: [401, "hold", 200], getLive: () => live });
  const started = sharer.start(); await settle();
  live.p = "AB"; sharer.changed();
  release(200);
  assert.equal((await started).ok, true);
  timers.advance(1000); await settle();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].body[`pub/${I}/live`].p, "AB");
});

test("coming online with nothing waiting to retry sends nothing extra", async () => {
  const { sharer, calls, timers } = await sharing({ replies: [200] });
  sharer.online(); await settle();
  assert.equal(calls.length, 0);
  sharer.changed(); sharer.online(); await settle();
  assert.equal(calls.length, 0);
  timers.advance(1000); await settle();
  assert.equal(calls.length, 1);
});

test("a request that never answers is given up after 15 s, and the backoff takes over", async () => {
  const { sharer, calls, timers } = await sharing({ replies: ["hold", 200] });
  sharer.changed(); timers.advance(1000); await settle();
  sharer.online(); await settle();
  assert.equal(calls.length, 1, "online() leaves a request in flight alone");
  timers.advance(REQUEST_TIMEOUT_MS - 1); await settle();
  assert.equal(sharer.status(), "sending");
  assert.equal(calls[0].signal.aborted, false);
  timers.advance(1); await settle();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(sharer.status(), "retrying");
  timers.advance(RETRY_MS[0] - 1); await settle(); assert.equal(calls.length, 1);
  timers.advance(1); await settle(); assert.equal(calls.length, 2);
  assert.equal(sharer.status(), "ok");
});

test("a request answered in time leaves no timer to abort it later", async () => {
  const { sharer, calls, timers, release } = await sharing({ replies: ["hold"] });
  sharer.changed(); timers.advance(1000); await settle();
  sharer.online();
  release(200); await settle();
  assert.equal(timers.pending, 0);
  timers.advance(60_000); await settle();
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(calls.length, 1);
  assert.equal(sharer.status(), "ok");
});

test("a claim or probe that never answers at the first share leaves sharing off", async () => {
  const claim = setup({ replies: ["hold"] });
  const started = claim.sharer.start(); await settle();
  claim.timers.advance(REQUEST_TIMEOUT_MS);
  assert.deepEqual(await started, { ok: false });
  assert.equal(claim.shareStore.load().mode, "off");
  assert.equal(claim.sharer.status(), "off");
  assert.equal(claim.calls.length, 1);

  const probe = setup({ replies: [401, "hold"] });
  const probing = probe.sharer.start(); await settle();
  probe.timers.advance(REQUEST_TIMEOUT_MS);
  assert.deepEqual(await probing, { ok: false });
  assert.deepEqual(pickMode(probe.shareStore.load()), { claimed: false, mode: "off" });
  assert.deepEqual(probe.calls.map((c) => c.method), ["PUT", "PATCH"]);
});

// The live record and the history apart: a history problem never holds up the board.

test("a history upload that keeps timing out does not hold back live updates", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers, historyStore } = await sharing({
    replies: ["hold", 200, "hold", 200, "hold", 200, 200], getLive: () => live,
  });
  const kinds = () => calls.map(kindOf);

  // A match filed with its last point: the two go together, and get no answer.
  live.p = "AB"; sharer.changed();
  historyStore.save([entry("a")]); sharer.historyChanged();
  timers.advance(DEBOUNCE_MS); await settle();
  timers.advance(REQUEST_TIMEOUT_MS); await settle();
  assert.equal(sharer.status(), "retrying");

  // The retry sends the board alone; once it lands, the history follows on its own.
  timers.advance(RETRY_MS[0]); await settle();
  assert.deepEqual(kinds(), ["both", "live", "history"]);
  assert.equal(calls[1].body[`pub/${I}/live`].p, "AB");

  // A point while the history is out: the history gives way, and the board
  // goes a second after the point, not when the history gives up.
  live.p = "ABA"; sharer.changed(); timers.advance(DEBOUNCE_MS); await settle();
  assert.equal(calls[2].signal.aborted, true);
  assert.deepEqual(kinds().slice(3), ["live"]);
  assert.equal(calls[3].body[`pub/${I}/live`].p, "ABA");
  assert.equal(sharer.status(), "retrying", "the history is still to go");

  // The history waits its own back-off, and gets no answer again.
  timers.advance(RETRY_MS[0]); await settle();
  assert.deepEqual(kinds().slice(4), ["history"]);
  timers.advance(REQUEST_TIMEOUT_MS); await settle();

  // A point while it waits longer goes out after the usual second.
  live.p = "ABAB"; sharer.changed(); timers.advance(DEBOUNCE_MS); await settle();
  assert.deepEqual(kinds().slice(5), ["live"]);
  assert.equal(calls[5].body[`pub/${I}/live`].p, "ABAB");

  timers.advance(RETRY_MS[1] - DEBOUNCE_MS); await settle();
  assert.deepEqual(kinds().slice(6), ["history"]);
  assert.ok(calls[6].body[`pub/${I}/history`].a);
  assert.equal(historyStore.load().dirty, false);
  assert.equal(sharer.status(), "ok");
  assert.equal(timers.pending, 0);
});

test("a refused history does not hold back the board, and is not sent again until it changes", async () => {
  const live = { p: "A" };
  const { sharer, calls, timers, historyStore } = await sharing({
    replies: [401, 401, 200, 401, 200, 200, 200], getLive: () => live,
  });
  const kinds = () => calls.map(kindOf);

  live.p = "AB"; sharer.changed();
  historyStore.save([entry("bad")]); sharer.historyChanged();
  timers.advance(DEBOUNCE_MS); await settle();
  // Refused together, and the id is still ours: the board goes alone, then
  // the history, which is refused again.
  assert.deepEqual(kinds(), ["both", "claim", "live", "history"]);
  assert.equal(calls[2].body[`pub/${I}/live`].p, "AB");
  assert.equal(sharer.status(), "ok");

  live.p = "ABA"; sharer.changed(); timers.advance(DEBOUNCE_MS); await settle();
  sharer.online(); timers.advance(10 * 60_000); await settle();
  assert.deepEqual(kinds().slice(4), ["live"]);
  assert.equal(historyStore.load().dirty, true);

  // Once the list changes it goes again, still on its own.
  historyStore.save([entry("good")]); sharer.historyChanged();
  timers.advance(DEBOUNCE_MS); await settle();
  assert.deepEqual(kinds().slice(5), ["history"]);
  assert.equal(historyStore.load().dirty, false);

  // It landed, so the two travel together again.
  live.p = "ABAB"; sharer.changed();
  historyStore.save([entry("good"), entry("next")]); sharer.historyChanged();
  timers.advance(DEBOUNCE_MS); await settle();
  assert.deepEqual(kinds().slice(6), ["both"]);
  assert.equal(sharer.status(), "ok");
});

test("a stop finishes even when the history going with it is refused", async () => {
  const { sharer, calls, timers, historyStore, shareStore } = await sharing({ replies: [401, 401, 200] });
  historyStore.save([entry("bad")]); sharer.historyChanged();
  sharer.stop(); await settle();
  assert.deepEqual(calls.map(kindOf), ["both", "claim", "live"]);
  assert.equal(calls[2].body[`pub/${I}/live`], null);
  assert.equal(shareStore.load().mode, "off");
  assert.equal(sharer.status(), "off");
  assert.equal(historyStore.load().dirty, true, "it stays marked for the next share");
  assert.equal(timers.pending, 0);
  timers.advance(10 * 60_000); await settle();
  assert.equal(calls.length, 3);
});

test("a stop finishes when the history going with it gets no answer, and the history goes with the next share", async () => {
  const { sharer, calls, timers, historyStore, shareStore } = await sharing({ replies: ["hold", 200, 200, 200] });
  historyStore.save([entry("a")]); sharer.historyChanged();
  sharer.stop(); await settle();
  timers.advance(REQUEST_TIMEOUT_MS); await settle();
  timers.advance(RETRY_MS[0]); await settle();
  assert.deepEqual(calls.map(kindOf), ["both", "live"]);
  assert.equal(calls[1].body[`pub/${I}/live`], null);
  assert.equal(shareStore.load().mode, "off");
  assert.equal(historyStore.load().dirty, true);

  assert.equal((await sharer.start()).ok, true); await settle();
  assert.deepEqual(calls.slice(2).map(kindOf), ["live", "history"]);
  assert.ok(calls[3].body[`pub/${I}/history`].a);
  assert.equal(historyStore.load().dirty, false);
});

test("after the database is cleared, claiming the id again puts the whole history back", async () => {
  const { sharer, calls, timers, historyStore } = await sharing({ replies: [401, 200, 200], history: [entry("a")] });
  assert.equal(historyStore.load().dirty, false, "it went up with the first share");
  sharer.changed(); timers.advance(DEBOUNCE_MS); await settle();
  assert.deepEqual(calls.map(kindOf), ["live", "claim", "both"]);
  assert.ok(calls[2].body[`pub/${I}/history`].a);
  assert.equal(sharer.status(), "ok");
});

test("a write answered 204, as print=silent asks, has landed", async () => {
  const { sharer, calls } = setup({ replies: [204, 204] });
  assert.equal((await sharer.start()).ok, true);
  assert.ok(calls.every((c) => c.url.endsWith("?print=silent")));
  assert.equal(sharer.status(), "ok");
});
