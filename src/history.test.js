process.env.TZ = "UTC";

import test from "node:test";
import assert from "node:assert/strict";

import {
  createHistoryStore, entryOf, fileEntry, historyLine, outcomeOf, shouldFile,
} from "./history.js";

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

const game = (t) => t.repeat(4);
const other = (t) => (t === "A" ? "B" : "A");
const set = (winner, w, l) => game(other(winner)).repeat(l) + game(winner).repeat(w);
const at = Date.UTC(2026, 11, 8, 19, 30);
const m = (over) => ({ matchId: "m1", points: [], firstServer: "A", format: { kind: "tennis" },
  swapped: false, autoEnds: false, ended: false, names: { A: "Петя / Ваня", B: "" },
  firstAt: at, lastAt: at + 92 * 60000, ...over, points: [...(over.points ?? "")] });

test("a decided best-of-3 reads as won, team A first", () => {
  const line = historyLine(entryOf(m({ points: set("A", 6, 3) + set("B", 6, 4) + set("A", 6, 4) }), at + 93 * 60000));
  assert.deepEqual(line, { id: "m1", date: "Tue 8 Dec", time: "19:30", length: "1 h 32 min",
    left: "Петя / Ваня", right: "Team B", sets: "6:3 4:6 6:4", outcome: "Петя / Ваня won", format: "Best of 3" });
});
test("an unlimited match ended by hand reads as ended", () => {
  const line = historyLine(entryOf(m({ format: { kind: "unlimited" }, ended: true, points: set("A", 6, 2) + game("A") }), at));
  assert.equal(line.outcome, "ended");
  assert.equal(line.sets, "6:2 1:0");
  assert.equal(line.format, "Unlimited sets");
});
test("a match replaced while in play reads as not finished", () => {
  assert.equal(outcomeOf(m({ format: { kind: "unlimited" }, points: "A" })).kind, "not-finished");
});
test("a match with no game won yet still shows a score", () => {
  assert.equal(historyLine(entryOf(m({ points: "AB" }), at)).sets, "0:0");
  assert.equal(historyLine(entryOf(m({ format: { kind: "unlimited" }, points: "A" }), at)).sets, "0:0");
  assert.equal(historyLine(entryOf(m({ points: game("A") }), at)).sets, "1:0");
});
test("a level Americano round is a draw", () => {
  const line = historyLine(entryOf(m({ format: { kind: "americano", target: 2 }, points: "AB" }), at));
  assert.equal(line.outcome, "draw");
  assert.equal(line.sets, "1:1");
});
test("lengths under an hour, and whole hours", () => {
  assert.equal(historyLine(entryOf(m({ points: "A", lastAt: at + 58 * 60000 }), at)).length, "58 min");
  assert.equal(historyLine(entryOf(m({ points: "A", lastAt: at + 120 * 60000 }), at)).length, "2 h");
});
test("no first point time means no length, and the date of filing", () => {
  const line = historyLine(entryOf(m({ points: "A", firstAt: null, lastAt: null }), Date.UTC(2026, 11, 6, 10, 5)));
  assert.equal(line.length, "");
  assert.equal(line.date, "Sun 6 Dec");
  assert.equal(line.time, "10:05");
});
test("what gets filed, and when", () => {
  const playing = m({ format: { kind: "unlimited" }, points: "A" });
  assert.equal(shouldFile("replaced", m({ points: "" })), false);
  assert.equal(shouldFile("replaced", playing), true);
  assert.equal(shouldFile("stopped-sharing", playing), true);
  assert.equal(shouldFile("replaced", { ...playing, ended: true }), false);
  assert.equal(shouldFile("ended", { ...playing, ended: true }), true);
  assert.equal(shouldFile("decided", m({ points: set("A", 6, 0).repeat(2) })), true);
  assert.equal(shouldFile("replaced", m({ points: set("A", 6, 0).repeat(2) })), false);
});
test("one entry per match: filing again replaces it and moves it up", () => {
  const a = entryOf(m({ matchId: "a", points: "A" }), 1), b = entryOf(m({ matchId: "b", points: "A" }), 2);
  const again = entryOf(m({ matchId: "a", points: "AB" }), 3);
  assert.deepEqual(fileEntry(fileEntry([a], b), again).map((e) => [e.id, e.fin]), [["a", 3], ["b", 2]]);
});
test("only the last 50 are kept", () => {
  let list = [];
  for (let i = 0; i < 55; i++) list = fileEntry(list, entryOf(m({ matchId: `m${i}`, points: "A" }), i));
  assert.equal(list.length, 50);
  assert.equal(list[0].id, "m54");
  assert.equal(list.at(-1).id, "m5");
});
test("markClean ignores a stale rev", () => {
  const store = createHistoryStore(fakeStorage());
  store.save([]);
  const { rev } = store.load();
  store.save([]);
  store.markClean(rev);
  assert.equal(store.load().dirty, true);
  store.markClean(store.load().rev);
  assert.equal(store.load().dirty, false);
});
test("a damaged history keeps what it can", () => {
  const good = entryOf(m({ points: "A" }), 5);
  const raw = JSON.stringify({ entries: [good, { v: 9 }, { ...good, id: "x", fin: "later" }], dirty: true, rev: 3 });
  assert.deepEqual(createHistoryStore(fakeStorage({ "padel-audio-history": raw })).load().entries, [good]);
});
