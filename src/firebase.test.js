import test from "node:test";
import assert from "node:assert/strict";

import { claimRequest, publishRequest, streamUrl, isRefused } from "./firebase.js";

const DB = "https://x.firebasedatabase.app";
const W = { v: 1, id: "m1", p: "A" };

test("a claim puts the key under owners", () => {
  assert.deepEqual(claimRequest(DB, "ID", "KEY"), {
    url: `${DB}/owners/ID.json?print=silent`, method: "PUT", body: '"KEY"',
  });
});

test("every publish carries the proof under the key", () => {
  const req = publishRequest(DB, "ID", "KEY", { live: W });
  assert.equal(req.url, `${DB}/.json?print=silent`);
  assert.equal(req.method, "PATCH");
  assert.deepEqual(JSON.parse(req.body), {
    "proof/ID/KEY": { ".sv": "timestamp" },
    "pub/ID/live": { ...W, t: { ".sv": "timestamp" } },
  });
});

test("stopping deletes live; history goes up keyed by match", () => {
  assert.deepEqual(JSON.parse(publishRequest(DB, "ID", "K", { live: null }).body)["pub/ID/live"], null);
  const h = JSON.parse(publishRequest(DB, "ID", "K", { history: [{ id: "a", fin: 1 }, { id: "b", fin: 2 }] }).body);
  assert.deepEqual(h["pub/ID/history"], { a: { id: "a", fin: 1 }, b: { id: "b", fin: 2 } });
  assert.equal("pub/ID/live" in h, false);
  assert.equal(JSON.parse(publishRequest(DB, "ID", "K", { history: [] }).body)["pub/ID/history"], null);
});

test("the stream url is the public node", () => {
  assert.equal(streamUrl(DB, "ID"), `${DB}/pub/ID.json`);
});

test("refusals are 401 and 403", () => {
  assert.deepEqual([401, 403, 500, 200].map(isRefused), [true, true, false, false]);
});
