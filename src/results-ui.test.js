process.env.TZ = "UTC";

import test from "node:test";
import assert from "node:assert/strict";

import { ARM_MS, ASK_MS, askFirst, resultParts } from "./results-ui.js";
import { entryOf } from "./history.js";

const at = Date.UTC(2026, 11, 8, 19, 30);
const entry = (over) => entryOf({ matchId: "m1", points: [..."AAAA"], firstServer: "A",
  format: { kind: "unlimited" }, swapped: false, autoEnds: false, ended: true,
  names: { A: "Петя / Ваня", B: "" }, firstAt: at, lastAt: at + 58 * 60000, ...over }, at + 60 * 60000);

test("a row reads when, the score with team A first, then how it went", () => {
  assert.deepEqual(resultParts(entry({})), {
    id: "m1", when: "Tue 8 Dec · 19:30 · 58 min", left: "Петя / Ваня", sets: "1:0", right: "Team B",
    how: "ended · Unlimited sets",
  });
});

test("a match with no point times leaves its length out", () => {
  assert.equal(resultParts(entry({ firstAt: null, lastAt: null })).when, "Tue 8 Dec · 20:30");
});

/** Just enough of a button, and a clock that moves only when told to. */
function fakes() {
  const listeners = [];
  const attributes = new Set();
  const button = {
    textContent: "Delete all results",
    addEventListener: (type, fn) => type === "click" && listeners.push(fn),
    setAttribute: (name) => attributes.add(name),
    removeAttribute: (name) => attributes.delete(name),
    click: () => listeners.forEach((fn) => fn()),
    asking: () => attributes.has("data-asking"),
  };
  let now = 0;
  let pending = [];
  const timers = {
    setTimeout: (fn, ms) => {
      const t = { fn, at: now + ms };
      pending.push(t);
      return t;
    },
    clearTimeout: (t) => {
      pending = pending.filter((p) => p !== t);
    },
    now: () => now,
    advance(ms) {
      now += ms;
      const due = pending.filter((p) => p.at <= now);
      pending = pending.filter((p) => p.at > now);
      due.forEach((p) => p.fn());
    },
  };
  return { button, timers };
}

test("the first tap only asks, and a second tap in time acts", () => {
  const { button, timers } = fakes();
  let acted = 0;
  askFirst(button, () => acted++, timers);

  button.click();
  assert.equal(acted, 0);
  assert.equal(button.textContent, "Delete?");
  assert.ok(button.asking());

  timers.advance(ASK_MS - 1);
  button.click();
  assert.equal(acted, 1);
  assert.equal(button.textContent, "Delete all results");
  assert.ok(!button.asking());

  // The pending revert was cancelled: the next tap asks again, it does not act.
  timers.advance(ASK_MS);
  button.click();
  assert.equal(acted, 1);
});

test("unanswered, the question goes away and the next tap asks again", () => {
  const { button, timers } = fakes();
  let acted = 0;
  const reset = askFirst(button, () => acted++, timers);

  button.click();
  timers.advance(ASK_MS);
  assert.equal(button.textContent, "Delete all results");
  button.click();
  assert.equal(acted, 0);

  reset();
  assert.equal(button.textContent, "Delete all results");
  button.click();
  assert.equal(acted, 0);
  assert.equal(button.textContent, "Delete?");
});

test("a double tap only asks: the confirming tap must come a moment later", () => {
  const { button, timers } = fakes();
  let acted = 0;
  askFirst(button, () => acted++, timers);

  button.click();
  timers.advance(100);
  button.click();
  assert.equal(acted, 0);
  assert.equal(button.textContent, "Delete?");
  assert.ok(button.asking());

  timers.advance(600); // 700 ms after the question
  assert.ok(700 >= ARM_MS);
  button.click();
  assert.equal(acted, 1);
  assert.equal(button.textContent, "Delete all results");
});
