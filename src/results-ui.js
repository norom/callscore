/**
 * The list of past results, drawn the same way in the app and on the page
 * friends watch. In the app each row can be deleted; on the page it cannot.
 *
 * Every name here was typed by someone, and on the page it arrives from the
 * network, so text goes in as text, never as markup.
 */

import { historyLine } from "./history.js";

/** How long a delete button waits for the second tap that confirms it. */
export const ASK_MS = 3000;

/**
 * A confirming tap sooner than this after the question is ignored. The app's
 * page cannot be zoomed, so a double tap arrives as two clicks 100–200 ms
 * apart, and the second must not answer a question that was never read.
 */
export const ARM_MS = 500;

const browserTimers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  now: () => performance.now(),
};

/** The three lines of a row; parts with nothing to say are left out. */
export function resultParts(entry) {
  const line = historyLine(entry);
  const joined = (...parts) => parts.filter(Boolean).join(" · ");
  return {
    id: line.id,
    when: joined(line.date, line.time, line.length),
    left: line.left,
    sets: line.sets,
    right: line.right,
    how: joined(line.outcome, line.format),
  };
}

/**
 * A button that asks before it acts: the first tap turns it into "Delete?",
 * and only a second tap between ARM_MS and ASK_MS later does it. Not
 * window.confirm: the app's WebView has no dialog handler, so confirm()
 * returns false at once.
 *
 * Returns a reset, for when whatever holds the button is closed or redrawn.
 */
export function askFirst(button, act, timers = browserTimers) {
  const label = button.textContent;
  let timer = null;
  let askedAt = 0;

  function reset() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    button.textContent = label;
    button.removeAttribute("data-asking");
  }

  button.addEventListener("click", () => {
    if (timer === null) {
      button.textContent = "Delete?";
      button.setAttribute("data-asking", "");
      timer = timers.setTimeout(reset, ASK_MS);
      askedAt = timers.now();
      return;
    }
    if (timers.now() - askedAt < ARM_MS) return; // the second half of a double tap
    reset();
    act();
  });

  return reset;
}

function line(className, ...children) {
  const div = document.createElement("div");
  div.className = className;
  div.append(...children);
  return div;
}

function span(className, text) {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function row(entry, onDelete) {
  const parts = resultParts(entry);
  const li = document.createElement("li");
  li.className = "result";
  li.append(
    line("result-when", parts.when),
    line(
      "result-score",
      span("result-team result-team--a", parts.left),
      span("result-sets", parts.sets),
      span("result-team result-team--b", parts.right),
    ),
    line("result-how", parts.how),
  );

  if (onDelete) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "result-delete";
    button.textContent = "Delete";
    askFirst(button, () => onDelete(parts.id));
    li.append(button);
  }
  return li;
}

/** Newest first, as the entries come; with onDelete, each row can be deleted. */
export function renderResults(list, entries, onDelete) {
  // Emptied by hand rather than with replaceChildren, which a WebView older
  // than Chrome 86 does not have.
  list.textContent = "";

  if (entries.length === 0) {
    const none = document.createElement("li");
    none.className = "result result--none";
    none.textContent = "No results yet";
    list.append(none);
    return;
  }
  list.append(...entries.map((entry) => row(entry, onDelete)));
}
