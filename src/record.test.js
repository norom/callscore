import test from "node:test";
import assert from "node:assert/strict";

import { toWire, fromWire, cleanName, parseNames } from "./record.js";

const match = {
  matchId: "m1", points: [..."ABBA"], firstServer: "B", format: { kind: "americano", target: 21 },
  swapped: true, autoEnds: false, ended: false, names: { A: "Петя / Ваня", B: "" },
  firstAt: 1000, lastAt: 5000,
};

test("a match goes on the wire compactly", () => {
  assert.deepEqual(toWire(match), {
    v: 1, id: "m1", p: "ABBA", fs: "B", fmt: { kind: "americano", target: 21 },
    sw: true, ae: false, end: false, n: { A: "Петя / Ваня", B: "" }, t0: 1000, t1: 5000,
  });
});

test("no point times means no t0 or t1 on the wire", () => {
  const wire = toWire({ ...match, firstAt: null, lastAt: null });
  assert.equal("t0" in wire, false);
  assert.equal("t1" in wire, false);
});

test("the wire comes back as the same match", () => {
  assert.deepEqual(fromWire(toWire(match)), match);
});

test("names missing on the wire read as empty", () => {
  const { n, ...wire } = toWire(match);
  assert.deepEqual(fromWire(wire).names, { A: "", B: "" });
});

test("a record this version cannot read is refused", () => {
  for (const bad of [null, "x", { ...toWire(match), v: 2 }, { ...toWire(match), p: "AXB" },
                     { ...toWire(match), fs: "C" }, { ...toWire(match), id: 5 }]) {
    assert.equal(fromWire(bad), null);
  }
});

test("names are trimmed, spaces collapsed, and cut at 40 characters", () => {
  assert.equal(cleanName("  Петя   /  Ваня  "), "Петя / Ваня");
  assert.equal(cleanName("x".repeat(50)).length, 40);
  assert.equal(cleanName(5), "");
  assert.deepEqual(parseNames({ A: 5, B: "  Саша " }), { A: "", B: "Саша" });
});

test("a cut never leaves half an emoji behind", () => {
  assert.equal(cleanName("x".repeat(39) + "😀"), "x".repeat(39));
});
