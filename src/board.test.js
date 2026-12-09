import { test } from "node:test";
import assert from "node:assert/strict";
import { boardView, teamName } from "./board.js";

const game = (team) => team.repeat(4);
const base = { matchId: "m", points: [], firstServer: "A", format: { kind: "unlimited" }, swapped: false,
               autoEnds: false, ended: false, names: { A: "", B: "" }, firstAt: null, lastAt: null };
const m = (over) => ({ ...base, ...over, points: [...(over.points ?? "")] });

test("a fresh unlimited match", () => {
  const v = boardView(m({}));
  assert.deepEqual(v.labels, { A: "0", B: "0" });
  assert.equal(v.status, "Unlimited sets");
  assert.equal(v.server, "A");
  assert.deepEqual(v.names, { A: "Team A", B: "Team B" });
  assert.equal(v.end, "end");
});
test("names replace Team A and Team B, and name the winner", () => {
  const v = boardView(m({ format: { kind: "tennis" }, points: game("A").repeat(12), names: { A: "Петя / Ваня", B: "" } }));
  assert.deepEqual(v.names, { A: "Петя / Ваня", B: "Team B" });
  assert.equal(v.badge, "Петя / Ваня wins");
  assert.deepEqual(v.result, ["6:0", "6:0"]);
  assert.equal(v.locked, true);
});
test("a match ended by hand shows the score and no winner", () => {
  const v = boardView(m({ points: game("A").repeat(2), ended: true }));
  assert.equal(v.status, "Match ended");
  assert.equal(v.badge, "");
  assert.equal(v.end, "resume");
  assert.equal(v.undoLocked, true);
});
test("a level Americano round is a draw", () => {
  assert.equal(boardView(m({ format: { kind: "americano", target: 2 }, points: "AB" })).badge, "Draw");
});
test("ends change by the rules after the first game when asked", () => {
  assert.equal(boardView(m({ autoEnds: true, points: game("A") })).swapped, true);
  assert.equal(boardView(m({ autoEnds: true, swapped: true, points: game("A") })).swapped, false);
});
test("teamName falls back to Team A or Team B", () => {
  assert.equal(teamName({ A: "", B: "Ваня" }, "A"), "Team A");
  assert.equal(teamName({ A: "", B: "Ваня" }, "B"), "Ваня");
});
