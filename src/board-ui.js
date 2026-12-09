/**
 * The board: the score, the names, the serve mark and the result line.
 *
 * It knows no controls, so the same module draws the scoreboard in the app and
 * on a page that only watches. It holds no match state; it is handed a view.
 * The only thing it remembers is which side scored last, so it can flash that
 * field.
 */

const FLASH_MS = 420;

const el = (id) => document.getElementById(id);

export function createBoardUI() {
  const nodes = {
    format: el("format"),
    sideA: el("sideA"),
    sideB: el("sideB"),
    scoreA: el("scoreA"),
    scoreB: el("scoreB"),
    setsA: el("setsA"),
    setsB: el("setsB"),
    gamesA: el("gamesA"),
    gamesB: el("gamesB"),
    serveA: el("serveA"),
    serveB: el("serveB"),
    badge: el("netBadge"),
    result: el("netResult"),
    probe: el("scoreProbe"),
    nameLabelA: el("nameLabelA"),
    nameLabelB: el("nameLabelB"),
    board: document.querySelector(".board"),
  };

  const flashTimers = { A: null, B: null };

  // ------------------------------------------------------------- rendering

  /**
   * Takes a view model rather than a match state, so the same screen serves
   * both formats without knowing how either of them scores.
   */
  function render(view) {
    nodes.scoreA.textContent = view.labels.A;
    nodes.scoreB.textContent = view.labels.B;

    // Sets and games mean nothing in Americano, so the row goes away entirely
    // rather than sitting there reading zero.
    const showStats = Boolean(view.stats);
    for (const stats of document.querySelectorAll(".stats")) stats.hidden = !showStats;

    // With the stats gone there are only two things left in the column, and
    // spreading two items evenly leaves the score sitting below centre.
    nodes.sideA.classList.toggle("side--simple", !showStats);
    nodes.sideB.classList.toggle("side--simple", !showStats);

    if (showStats) {
      nodes.setsA.textContent = view.stats.sets.A;
      nodes.setsB.textContent = view.stats.sets.B;
      nodes.gamesA.textContent = view.stats.games.A;
      nodes.gamesB.textContent = view.stats.games.B;
    }

    nodes.board.classList.toggle("board--swapped", Boolean(view.swapped));

    nodes.serveA.hidden = view.server !== "A";
    nodes.serveB.hidden = view.server !== "B";

    nodes.sideA.classList.toggle("side--advantage", view.advantage === "A");
    nodes.sideB.classList.toggle("side--advantage", view.advantage === "B");

    setBadge(view.badge);
    renderResult(view.result);
    nodes.nameLabelA.textContent = view.names.A;
    nodes.nameLabelB.textContent = view.names.B;

    nodes.format.textContent = view.status;

    fitScores();
  }

  /**
   * Size the score to the widest string the slot can ever hold, not to the
   * string currently in it, so digits do not jump between 40 and AD. The system
   * font is whatever the device provides, so this is measured rather than
   * assumed.
   */
  const SIDE_GUTTER = 20;
  const MIN_SCORE_PX = 28;

  function fitScores() {
    reserveResultLines();

    nodes.scoreA.style.fontSize = "";
    nodes.scoreB.style.fontSize = "";

    let size = parseFloat(getComputedStyle(nodes.scoreA).fontSize);
    if (!Number.isFinite(size) || size <= 0) return;

    const available = nodes.sideA.clientWidth - SIDE_GUTTER;
    nodes.probe.style.fontSize = `${size}px`;

    const widest = nodes.probe.getBoundingClientRect().width;
    if (widest > available && widest > 0) {
      size = Math.max(MIN_SCORE_PX, Math.floor((size * available) / widest));
    }
    apply(size);

    // The slot can also be short rather than narrow, which happens in landscape
    // on a small phone.
    let guard = 0;
    while (guard++ < 14 && size > MIN_SCORE_PX && overflowsVertically()) {
      size = Math.max(MIN_SCORE_PX, Math.floor(size * 0.92));
      apply(size);
    }
  }

  function apply(size) {
    nodes.scoreA.style.fontSize = `${size}px`;
    nodes.scoreB.style.fontSize = `${size}px`;
  }

  function overflowsVertically() {
    return [nodes.sideA, nodes.sideB].some(
      (side) => side.scrollHeight > side.clientHeight + 1 || spillsUpwards(side),
    );
  }

  /**
   * A centred column that is too tall spills out of the top as much as the
   * bottom, and nothing scrolls upwards, so that half has to be looked for.
   */
  function spillsUpwards(side) {
    const ceiling = side.getBoundingClientRect().top + parseFloat(getComputedStyle(side).paddingTop);

    return side.firstElementChild.getBoundingClientRect().top < ceiling - 1;
  }

  /**
   * The games of each set, written across the net once the match is over. The
   * fields make room for the line, so the numbers above it are never under it.
   */
  function renderResult(sets = []) {
    const shown = sets.length > 0;

    nodes.result.textContent = sets.join(" ");
    nodes.result.hidden = !shown;
    nodes.board.classList.toggle("board--result", shown);
  }

  /**
   * Unlimited sets can outgrow one line, and the fields have to give up room
   * for however many lines it took at this width.
   */
  function reserveResultLines() {
    if (nodes.result.hidden) return;

    const style = getComputedStyle(nodes.result);
    const text = nodes.result.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const lines = Math.max(1, Math.round(text / parseFloat(style.lineHeight)));

    nodes.board.style.setProperty("--result-lines", lines);
  }

  let badgeText = "";

  function setBadge(text) {
    badgeText = text;
    if (nodes.badge.hasAttribute("data-pending")) return;

    nodes.badge.textContent = text;
    if (text) nodes.badge.setAttribute("data-shown", "");
    else nodes.badge.removeAttribute("data-shown");
  }

  /**
   * Shows a spoken command as it arrives, while the score itself stays put.
   * The score moving word by word would read as the number changing by itself;
   * it moves once, when the phrase is complete.
   */
  function showHeard(text) {
    nodes.badge.textContent = text;
    nodes.badge.setAttribute("data-shown", "");
    nodes.badge.setAttribute("data-pending", "yes");
  }

  function clearHeard() {
    if (!nodes.badge.hasAttribute("data-pending")) return;

    nodes.badge.removeAttribute("data-pending");
    setBadge(badgeText);
  }

  /** Brief lift of a whole field — the at-distance confirmation that a press landed. */
  function flash(team) {
    const side = team === "A" ? nodes.sideA : nodes.sideB;

    side.classList.remove("side--scored");
    void side.offsetWidth; // restart the transition if points come quickly
    side.classList.add("side--scored");

    clearTimeout(flashTimers[team]);
    flashTimers[team] = setTimeout(() => side.classList.remove("side--scored"), FLASH_MS);
  }

  window.addEventListener("resize", fitScores);
  // Android reports the new size a beat after the rotation animation.
  window.addEventListener("orientationchange", () => setTimeout(fitScores, 150));

  return { render, flash, setBadge, showHeard, clearHeard, fitScores };
}
