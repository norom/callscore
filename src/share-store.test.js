import test from "node:test";
import assert from "node:assert/strict";

import { createShareStore } from "./share-store.js";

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

const OFF = { id: null, key: null, claimed: false, mode: "off" };
const ID = "I".repeat(20);
const KEY = "K".repeat(32);
const stored = (data) => fakeStorage({ "padel-audio-share": JSON.stringify(data) });

test("sharing starts off, and junk reads as off", () => {
  assert.deepEqual(createShareStore(fakeStorage()).load(), OFF);
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": '{"mode":"on"}' })).load().mode, "off");
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": "{oops" })).load().mode, "off");
  assert.deepEqual(createShareStore(fakeStorage({ "padel-audio-share": "null" })).load(), OFF);
  assert.equal(
    createShareStore(stored({ id: ID, key: KEY, mode: "bogus" })).load().mode,
    "off",
  );
});

test("sharing state survives a reload", () => {
  const storage = fakeStorage();
  createShareStore(storage).save({ id: ID, key: KEY, claimed: true, mode: "stopping" });
  assert.deepEqual(createShareStore(storage).load(), { id: ID, key: KEY, claimed: true, mode: "stopping" });
});

test("blocked storage never throws", () => {
  const blocked = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
  };
  const store = createShareStore(blocked);
  store.save({ id: ID, key: KEY, claimed: true, mode: "on" });
  assert.deepEqual(store.load(), OFF);
});

test("an id or key that a share could not have made reads as none, so sharing is off", () => {
  const bad = [
    { id: "short", key: KEY },
    { id: "I".repeat(41), key: KEY },
    { id: "I".repeat(19) + "/", key: KEY },
    { id: ID, key: "K".repeat(31) },
    { id: ID, key: "K".repeat(64) + "K" },
    { id: ID, key: "K".repeat(31) + "." },
    { id: 12345678901234567890, key: KEY },
  ];
  for (const ids of bad) {
    const state = createShareStore(stored({ ...ids, claimed: true, mode: "on" })).load();
    assert.equal(state.mode, "off", JSON.stringify(ids));
    assert.equal(state.claimed, false, JSON.stringify(ids));
  }
  assert.equal(createShareStore(stored({ id: "short", key: KEY, mode: "on" })).load().id, null);
  assert.equal(createShareStore(stored({ id: ID, key: "short", mode: "on" })).load().key, null);
  const edges = createShareStore(stored({ id: "a-_Z".repeat(4), key: "9".repeat(64), claimed: true, mode: "on" })).load();
  assert.equal(edges.mode, "on");
});

test("what load returns belongs to the caller", () => {
  const store = createShareStore(fakeStorage());
  const first = store.load();
  first.mode = "on";
  first.id = ID;
  assert.deepEqual(store.load(), OFF);
  assert.equal(Object.isFrozen(createShareStore(stored(null)).load()), false);
});
