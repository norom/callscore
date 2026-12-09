import test from "node:test";
import assert from "node:assert/strict";

import { idFromHash, applyStreamEvent, liveStatus, statusText, historyOf } from "./watch-state.js";

const live = { v: 1, id: "m1", p: "A", fs: "A", fmt: { kind: "unlimited" }, sw: false, ae: false, end: false, n: { A: "", B: "" }, t: 1_000_000 };

test("an empty id is incomplete", () => {
  assert.equal(idFromHash(""), null);
  assert.equal(idFromHash("#"), null);
  assert.equal(idFromHash("#a/b"), null);
  assert.equal(idFromHash("#" + "x".repeat(20)), "x".repeat(20));
});

test("put and patch build the doc", () => {
  let doc = applyStreamEvent(null, "put", { path: "/", data: { live } });
  doc = applyStreamEvent(doc, "put", { path: "/live/p", data: "AB" });
  assert.equal(doc.live.p, "AB");
  doc = applyStreamEvent(doc, "patch", { path: "/history", data: { m0: { id: "m0" } } });
  assert.deepEqual(Object.keys(doc.history), ["m0"]);
  doc = applyStreamEvent(doc, "put", { path: "/live", data: null });
  assert.equal(doc.live, undefined);
});

test("an event never changes the doc it was given", () => {
  const before = { live };
  applyStreamEvent(before, "put", { path: "/live/p", data: "AB" });
  assert.equal(before.live.p, "A");
});

test("nothing at the link reads as not shared", () => {
  assert.deepEqual(liveStatus(null, 0, true), { kind: "off" });
  assert.equal(statusText(liveStatus({ history: {} }, 0, true)), "Not shared right now");
});

test("fresh, stale and unreachable", () => {
  assert.deepEqual(liveStatus({ live }, 1_000_000 + 59_000, true), { kind: "live" });
  assert.deepEqual(liveStatus({ live }, 1_000_000 + 180_000, true), { kind: "stale", minutes: 3 });
  assert.equal(statusText({ kind: "stale", minutes: 3 }), "Last update 3 min ago");
  assert.deepEqual(liveStatus({ live }, 0, false), { kind: "unreachable" });
  assert.equal(statusText({ kind: "live" }), "Live");
  assert.equal(statusText({ kind: "unreachable" }), "Can't reach the score — retrying");
});

test("a clock behind the server does not make a negative age", () => {
  assert.deepEqual(liveStatus({ live }, 900_000, true), { kind: "live" });
});

test("history is the valid entries, newest first", () => {
  const e = (id, fin) => ({ ...live, id, fin });
  assert.deepEqual(historyOf({ history: { a: e("a", 1), b: e("b", 2), bad: { v: 9 } } }).map((x) => x.id), ["b", "a"]);
  assert.deepEqual(historyOf(null), []);
});
