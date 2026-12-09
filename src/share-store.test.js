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

test("sharing starts off, and junk reads as off", () => {
  assert.deepEqual(createShareStore(fakeStorage()).load(), OFF);
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": '{"mode":"on"}' })).load().mode, "off");
  assert.equal(createShareStore(fakeStorage({ "padel-audio-share": "{oops" })).load().mode, "off");
  assert.deepEqual(createShareStore(fakeStorage({ "padel-audio-share": "null" })).load(), OFF);
  assert.equal(
    createShareStore(fakeStorage({ "padel-audio-share": '{"id":"I","key":"K","mode":"bogus"}' })).load().mode,
    "off",
  );
});

test("sharing state survives a reload", () => {
  const storage = fakeStorage();
  createShareStore(storage).save({ id: "I", key: "K", claimed: true, mode: "stopping" });
  assert.deepEqual(createShareStore(storage).load(), { id: "I", key: "K", claimed: true, mode: "stopping" });
});

test("blocked storage never throws", () => {
  const blocked = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
  };
  const store = createShareStore(blocked);
  store.save({ id: "I", key: "K", claimed: true, mode: "on" });
  assert.deepEqual(store.load(), OFF);
});
