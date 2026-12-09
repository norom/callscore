/**
 * The board's view model, worked out from a match alone.
 *
 * Nothing here reads module state or the page, so the scoreboard and any other
 * page that shows the same match (a viewer, say) describe it identically.
 */

import { derive, pointLabel, setScores, BEST_OF_3, UNLIMITED_SETS } from "./match.js";
import { deriveAmericano, americanoLabel } from "./americano.js";
import { serverAt } from "./serve.js";
import { endsChanged } from "./ends.js";

/** How many sets decide a match in this format. */
export function rulesOf(chosen) {
  return chosen.kind === "unlimited" ? UNLIMITED_SETS : BEST_OF_3;
}

/** What a team is called on the board: its given name, or "Team A" if it has none. */
export function teamName(names, team) {
  return names[team] || "Team " + team;
}

const isAmericano = (match) => match.format.kind === "americano";

function currentState(match, rules) {
  return isAmericano(match) ? deriveAmericano(match.points, match.format.target) : derive(match.points, rules);
}

/**
 * Which way round the board is: where the rules put the teams, if the board
 * follows the rules, corrected by however many times somebody said «смена».
 */
function sidesSwapped(match, rules) {
  const byRule = match.autoEnds && !isAmericano(match) && endsChanged(match.points, rules);
  return match.swapped !== byRule;
}

/**
 * Turns a match into what the screen shows. Keeping this here rather than
 * in the UI means a format is described in one place: how it scores, what it
 * calls itself, and which parts of the scoreboard apply to it.
 */
export function boardView(match) {
  const rules = rulesOf(match.format);
  const state = currentState(match, rules);
  const names = { A: teamName(match.names, "A"), B: teamName(match.names, "B") };

  if (isAmericano(match)) {
    return {
      labels: { A: americanoLabel(state, "A"), B: americanoLabel(state, "B") },
      stats: null,
      advantage: null,
      server: null,
      swapped: sidesSwapped(match, rules),
      badge: state.draw ? "Draw" : state.winner ? `${names[state.winner]} wins` : "",
      status: state.matchOver ? "Round complete" : `Americano · to ${match.format.target}`,
      locked: state.matchOver,
      names,
    };
  }

  if (state.matchOver || match.ended) return resultView(match, rules, state, names);

  return {
    labels: { A: pointLabel(state, "A"), B: pointLabel(state, "B") },
    stats: { sets: state.setsWon, games: state.games },
    advantage: state.advantage,
    server: serverAt(match.points, match.firstServer, rules),
    swapped: sidesSwapped(match, rules),
    badge: state.tieBreak ? "Tie-break" : "",
    status: match.format.kind === "unlimited" ? "Unlimited sets" : "Best of 3",
    locked: false,
    end: "end",
    names,
  };
}

/**
 * A match that is over, by the score or because the players stopped: the big
 * numbers become the sets, and the games of each set are written between them.
 * A match stopped early has no winner to announce, only a score.
 */
function resultView(match, rules, state, names) {
  const flipped = sidesSwapped(match, rules);
  const [left, right] = flipped ? ["B", "A"] : ["A", "B"];

  return {
    labels: { A: String(state.setsWon.A), B: String(state.setsWon.B) },
    stats: null,
    // Left-hand team first, so the line reads the way the board is standing.
    result: setScores(state).map((set) => `${set[left]}:${set[right]}`),
    advantage: null,
    server: null,
    swapped: flipped,
    badge: state.matchOver ? `${names[state.winner]} wins` : "",
    status: state.matchOver ? "Match complete" : "Match ended",
    locked: true,
    // Undo takes back the point that decided a match. One stopped by hand has
    // Resume for that, and a point quietly missing afterwards would be a surprise.
    undoLocked: !state.matchOver,
    end: state.matchOver ? null : "resume",
    names,
  };
}
