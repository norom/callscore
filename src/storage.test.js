import test from "node:test";
import assert from "node:assert/strict";

import { createStore, EMPTY } from "./storage.js";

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

test("an empty store reads as a fresh match", () => {
  const store = createStore(fakeStorage());

  assert.deepEqual(store.load(), EMPTY);
});

test("points survive a reload", () => {
  const storage = fakeStorage();

  createStore(storage).savePoints([..."AAB"]);

  assert.deepEqual(createStore(storage).load().points, ["A", "A", "B"]);
});

test("which way round the board is survives a reload", () => {
  const storage = fakeStorage();

  createStore(storage).saveSwapped(true);

  assert.equal(createStore(storage).load().swapped, true);
  assert.equal(createStore(fakeStorage()).load().swapped, false);
});

test("changing ends automatically is off unless switched on", () => {
  const storage = fakeStorage();
  assert.equal(createStore(storage).load().autoEnds, false);

  createStore(storage).saveAutoEnds(true);
  assert.equal(createStore(storage).load().autoEnds, true);
});

test("a fresh store has team A serving first", () => {
  assert.equal(createStore(fakeStorage()).load().firstServer, "A");
});

test("starting a match records who serves first and clears the points", () => {
  const storage = fakeStorage();
  const store = createStore(storage);

  store.savePoints([..."AAB"]);
  store.startMatch("B");

  const loaded = createStore(storage).load();
  assert.deepEqual(loaded.points, []);
  assert.equal(loaded.firstServer, "B");
});

test("saving points leaves the first server alone", () => {
  const storage = fakeStorage();
  const store = createStore(storage);

  store.startMatch("B");
  store.savePoints([..."AB"]);

  const loaded = createStore(storage).load();
  assert.equal(loaded.firstServer, "B");
  assert.deepEqual(loaded.points, ["A", "B"]);
});

test("a first server that is not a team falls back to team A", () => {
  const store = createStore(fakeStorage({ "padel-audio": '{"firstServer":"Z"}' }));

  assert.equal(store.load().firstServer, "A");
});

test("corrupt stored data reads as a fresh match instead of throwing", () => {
  const store = createStore(fakeStorage({ "padel-audio": "{not json" }));

  assert.deepEqual(store.load(), EMPTY);
});

test("stored data of the wrong shape is discarded", () => {
  const store = createStore(fakeStorage({ "padel-audio": '{"points":"AAB"}' }));

  assert.deepEqual(store.load().points, []);
});

test("unknown teams in stored points are rejected", () => {
  const store = createStore(fakeStorage({ "padel-audio": '{"points":["A","Z","B"]}' }));

  assert.deepEqual(store.load().points, []);
});

test("a storage that throws does not take the scoreboard down", () => {
  const hostile = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
    removeItem() {
      throw new Error("denied");
    },
  };

  const store = createStore(hostile);

  assert.deepEqual(store.load(), EMPTY);
  assert.doesNotThrow(() => store.savePoints([..."A"]));
});

test("a fresh store plays unlimited sets", () => {
  assert.deepEqual(createStore(fakeStorage()).load().format, { kind: "unlimited" });
});

test("the chosen format survives a reload", () => {
  const storage = fakeStorage();

  createStore(storage).saveFormat({ kind: "americano", target: 21 });

  assert.deepEqual(createStore(storage).load().format, { kind: "americano", target: 21 });
});

test("saving the format leaves the match alone", () => {
  const storage = fakeStorage();
  const store = createStore(storage);

  store.startMatch("B");
  store.savePoints([..."AB"]);
  store.saveFormat({ kind: "americano", target: 24 });

  const loaded = createStore(storage).load();
  assert.equal(loaded.firstServer, "B");
  assert.deepEqual(loaded.points, ["A", "B"]);
  assert.deepEqual(loaded.format, { kind: "americano", target: 24 });
});

test("an unknown format falls back to tennis", () => {
  const store = createStore(fakeStorage({ "padel-audio": '{"format":{"kind":"chess"}}' }));

  assert.deepEqual(store.load().format, { kind: "tennis" });
});

test("an americano target that is not a sensible number falls back to the default", () => {
  const nonsense = ['{"format":{"kind":"americano","target":"lots"}}',
                    '{"format":{"kind":"americano","target":0}}',
                    '{"format":{"kind":"americano"}}'];

  for (const raw of nonsense) {
    const loaded = createStore(fakeStorage({ "padel-audio": raw })).load();
    assert.deepEqual(loaded.format, { kind: "americano", target: 24 }, raw);
  }
});

test("a match ended by hand is still ended after a reload", () => {
  const storage = fakeStorage();
  assert.equal(createStore(storage).load().ended, false);

  createStore(storage).saveEnded(true);

  assert.equal(createStore(storage).load().ended, true);
});

test("starting a match clears the end of the one before", () => {
  const storage = fakeStorage();
  const store = createStore(storage);

  store.saveEnded(true);
  store.startMatch("A");

  assert.equal(createStore(storage).load().ended, false);
});

test("the touch lock is off until someone turns it on", () => {
  assert.equal(createStore(fakeStorage()).load().touchLocked, false);
});

test("the touch lock is still on after a reload", () => {
  const storage = fakeStorage();

  createStore(storage).saveTouchLocked(true);
  assert.equal(createStore(storage).load().touchLocked, true);

  createStore(storage).saveTouchLocked(false);
  assert.equal(createStore(storage).load().touchLocked, false);
});

test("anything but true leaves touch unlocked, so the board cannot be stuck", () => {
  const store = createStore(fakeStorage({ "padel-audio": '{"touchLocked":"yes"}' }));

  assert.equal(store.load().touchLocked, false);
});

test("scoring leaves the touch lock alone", () => {
  const storage = fakeStorage();

  createStore(storage).saveTouchLocked(true);
  createStore(storage).savePoints([..."AB"]);

  assert.equal(createStore(storage).load().touchLocked, true);
});

const pick = ({ firstAt, lastAt }) => ({ firstAt, lastAt });

test("point times follow the point list", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.savePoints(["A"], 1000);
  store.savePoints(["A", "B"], 2000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: 1000, lastAt: 2000 });
  store.savePoints([], 3000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: null, lastAt: null });
});

test("a new match carries its id and names, and no point times", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.savePoints(["A"], 1000);
  store.startMatch("B", { matchId: "m2", names: { A: "Петя", B: "" } });
  const loaded = createStore(storage).load();
  assert.equal(loaded.matchId, "m2");
  assert.deepEqual(loaded.names, { A: "Петя", B: "" });
  assert.equal(loaded.firstAt, null);
});

test("a v0.3.0 record loads with defaults", () => {
  const old = '{"points":["A","B"],"firstServer":"B","format":{"kind":"unlimited"},"swapped":false,"autoEnds":false,"ended":false,"touchLocked":false}';
  const loaded = createStore(fakeStorage({ "padel-audio": old })).load();
  assert.deepEqual(loaded.points, ["A", "B"]);
  assert.equal(loaded.matchId, null);
  assert.deepEqual(loaded.names, { A: "", B: "" });
  assert.equal(loaded.firstAt, null);
});

test("hostile names and ids are cleaned", () => {
  const raw = JSON.stringify({ matchId: 7, names: { A: 5, B: "x".repeat(100) }, firstAt: "soon" });
  const loaded = createStore(fakeStorage({ "padel-audio": raw })).load();
  assert.equal(loaded.matchId, null);
  assert.deepEqual(loaded.names, { A: "", B: "x".repeat(40) });
  assert.equal(loaded.firstAt, null);
});

test("a v0.3.0 match played on after the update gets no start time, so no length", () => {
  const old = '{"points":["A","B"],"firstServer":"A","format":{"kind":"unlimited"},"swapped":false,"autoEnds":false,"ended":false,"touchLocked":false}';
  const storage = fakeStorage({ "padel-audio": old });
  createStore(storage).savePoints([..."ABA"], 5000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: null, lastAt: 5000 });
  createStore(storage).savePoints([], 6000);
  createStore(storage).savePoints(["B"], 7000);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: 7000, lastAt: 7000 });
});

test("a non-finite time leaves the times alone, and the id is saved on its own", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.savePoints(["A"], 1000);
  store.savePoints(["A", "B"], NaN);
  assert.deepEqual(pick(createStore(storage).load()), { firstAt: 1000, lastAt: 1000 });
  store.saveMatchId("abc");
  assert.equal(createStore(storage).load().matchId, "abc");
});
