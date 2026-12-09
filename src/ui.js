import { createBoardUI } from "./board-ui.js";
import { cleanName } from "./record.js";
import { askFirst, renderResults } from "./results-ui.js";

/**
 * On-screen controls around the board.
 *
 * Holds no match state of its own — it is handed a derived state and puts it on
 * the glass. The board itself is drawn by board-ui.js.
 */

/** Long enough that a pocket or a stray palm does not do it by accident. */
const HOLD_TO_UNLOCK_MS = 2000;

const el = (id) => document.getElementById(id);

export function createUI(handlers) {
  const nodes = {
    btnA: el("btnA"),
    btnB: el("btnB"),
    btnUndo: el("btnUndo"),
    endBtn: el("endBtn"),
    newBtn: el("newBtn"),
    swapBtn: el("swapBtn"),
    autoEnds: el("autoEnds"),
    board: document.querySelector(".board"),
    lockBtn: el("lockBtn"),
    voiceBtn: el("voiceBtn"),
    fullscreenBtn: el("fullscreenBtn"),
    confirmSheet: el("confirmSheet"),
    confirmCancel: el("confirmCancel"),
    nameA: el("nameA"),
    nameB: el("nameB"),
    endSheet: el("endSheet"),
    endCancel: el("endCancel"),
    endConfirm: el("endConfirm"),
    voiceSheet: el("voiceSheet"),
    voiceDone: el("voiceDone"),
    voiceCopy: el("voiceCopy"),
    voiceStatus: el("voiceStatus"),
    voiceLog: el("voiceLog"),
    shareBtn: el("shareBtn"),
    shareSheet: el("shareSheet"),
    shareLink: el("shareLink"),
    shareProblem: el("shareProblem"),
    shareSend: el("shareSend"),
    shareResults: el("shareResults"),
    shareStop: el("shareStop"),
    shareDone: el("shareDone"),
    confirmResults: el("confirmResults"),
    resultsSheet: el("resultsSheet"),
    resultsList: el("resultsList"),
    resultsNote: el("resultsNote"),
    resultsDeleteAll: el("resultsDeleteAll"),
    resultsDone: el("resultsDone"),
  };

  const board = createBoardUI();

  // ------------------------------------------------------------- rendering

  /**
   * Takes a view model rather than a match state, so the same screen serves
   * both formats without knowing how either of them scores.
   */
  function render(view) {
    board.render(view);

    nodes.btnA.disabled = view.locked;
    nodes.btnB.disabled = view.locked;
    nodes.btnA.textContent = `+ ${view.names.A}`;
    nodes.btnB.textContent = `+ ${view.names.B}`;
    nodes.btnUndo.disabled = Boolean(view.undoLocked);

    // Offered only where there is a match to stop or to take up again.
    nodes.endBtn.hidden = !view.end;
    nodes.endBtn.dataset.end = view.end || "";
    nodes.endBtn.textContent = view.end === "resume" ? "Resume" : "End match";
  }

  // ---------------------------------------------------------------- sheets

  function openSheet(sheet) {
    sheet.hidden = false;
  }

  function closeSheet(sheet) {
    sheet.hidden = true;
  }

  function confirmNewMatch() {
    // From the match each time, so names typed and then cancelled do not linger.
    fillNames();
    openSheet(nodes.confirmSheet);
  }

  function formatOf(row) {
    return row.dataset.kind === "americano"
      ? { kind: "americano", target: Number(row.dataset.target) }
      : { kind: row.dataset.kind };
  }

  let names = { A: "", B: "" };

  function fillNames() {
    nodes.nameA.value = names.A;
    nodes.nameB.value = names.B;
  }

  /** Fills the two team-name boxes, so a new match starts from the last one's names. */
  function renderNames(current) {
    names = current;
    fillNames();
  }

  function renderAutoEnds(on) {
    nodes.autoEnds.checked = on;
  }

  let chosenServer = "A";

  function renderFirstServer(team) {
    chosenServer = team;
    for (const option of document.querySelectorAll(".serve-option")) {
      option.toggleAttribute("data-current", option.dataset.team === team);
    }
  }

  /** Marks what is being played, so the sheet also answers "which format is this?". */
  function renderFormats(format) {
    for (const row of document.querySelectorAll(".format-row")) {
      const candidate = formatOf(row);
      const same =
        candidate.kind === format.kind &&
        (format.kind !== "americano" || candidate.target === format.target);

      row.toggleAttribute("data-current", same);
    }
  }

  // ------------------------------------------------------------ touch lock

  let touchLocked = false;
  let holdTimer = null;

  /** The finger that held to unlock is about to lift, and that is not a tap. */
  let liftIsTheUnlock = false;

  function renderTouchLock(on) {
    touchLocked = on;
    nodes.board.toggleAttribute("data-locked", on);
    nodes.lockBtn.setAttribute("aria-pressed", String(on));
    nodes.lockBtn.setAttribute("aria-label", on ? "Touch locked. Hold to unlock" : "Lock touch");
    nodes.lockBtn.title = on ? "Hold to unlock" : "Ignore touches";
  }

  function endHold() {
    clearTimeout(holdTimer);
    holdTimer = null;
    nodes.lockBtn.classList.remove("is-holding");
  }

  function beginHold(event) {
    endHold();
    liftIsTheUnlock = false;
    if (!touchLocked) return;

    // Keeps the hold going if the finger drifts a little off the button.
    nodes.lockBtn.setPointerCapture(event.pointerId);
    nodes.lockBtn.classList.add("is-holding");
    holdTimer = setTimeout(() => {
      endHold();
      liftIsTheUnlock = true;
      handlers.onTouchLock(false);
    }, HOLD_TO_UNLOCK_MS);
  }

  /** Taps lock; only a hold unlocks, so no single touch can do both. */
  function tapLock() {
    if (liftIsTheUnlock) {
      liftIsTheUnlock = false;
      return;
    }
    if (!touchLocked) handlers.onTouchLock(true);
  }

  // Before anything else sees it: while locked, the only control is the lock.
  document.addEventListener(
    "click",
    (event) => {
      if (!touchLocked || nodes.lockBtn.contains(event.target)) return;

      event.stopPropagation();
      event.preventDefault();
    },
    true,
  );

  // --------------------------------------------------------------- sharing

  /** The dot: green once the last send landed, amber while one is on its way, none when off. */
  function renderShare({ status, link }) {
    nodes.shareBtn.dataset.share = status === "ok" ? "ok" : status === "off" ? "off" : "busy";
    nodes.shareLink.textContent = link ?? "";
  }

  // These open after a wait on the network, by which time the screen may have
  // been locked; a sheet over a locked screen could not be closed, as it
  // would cover the lock too.

  /** The sheet while sharing is on, with a note under the link if there is one. */
  function openShare(note = "") {
    if (touchLocked) return;
    nodes.shareSheet.removeAttribute("data-problem");
    nodes.shareProblem.textContent = note;
    nodes.shareProblem.hidden = !note;
    openSheet(nodes.shareSheet);
  }

  /** Why sharing could not start, and only Done. */
  function showShareProblem(text) {
    if (touchLocked) return;
    nodes.shareSheet.setAttribute("data-problem", "");
    nodes.shareProblem.textContent = text;
    nodes.shareProblem.hidden = false;
    openSheet(nodes.shareSheet);
  }

  // --------------------------------------------------------------- results

  let results = { entries: [], sharing: false };

  function renderResultsList(entries, { sharing }) {
    results = { entries, sharing };
    renderResults(nodes.resultsList, entries, handlers.onDeleteResult);
    nodes.resultsNote.hidden = sharing;
    nodes.resultsDeleteAll.hidden = entries.length === 0;
  }

  const resetDeleteAll = askFirst(nodes.resultsDeleteAll, () => handlers.onDeleteAllResults());

  /** Drawn afresh, so no delete is still asking from the last time it was open. */
  function openResults(from) {
    closeSheet(from);
    resetDeleteAll();
    renderResultsList(results.entries, { sharing: results.sharing });
    openSheet(nodes.resultsSheet);
  }

  // ------------------------------------------------------ voice diagnostics

  const MIC_NAMES = { earbuds: "Earbuds", phone: "Phone microphone", none: "No microphone" };

  /**
   * Which microphone is really in use, as the recorder reports it — not which
   * one was asked for. The phone's own mic courtside hears the whole court, so
   * a silent fallback to it would look like bad recognition, not bad routing.
   */
  function showVoiceStatus(status) {
    const mic = status.mic in MIC_NAMES ? status.mic : "none";
    nodes.voiceBtn.setAttribute("data-mic", status.state === "listening" ? mic : "none");

    const lines = [
      `${status.state}${status.message ? ` — ${status.message}` : ""}`,
      `${MIC_NAMES[mic]}${status.device ? `: ${status.device}` : ""}`,
    ];
    if (status.route) lines.push(`route: ${status.route}`);
    if (status.grammar) lines.push(`grammar: ${status.grammar}`);
    if (Number.isFinite(status.rtf)) lines.push(`decode load: ${Math.round(status.rtf * 100)}%`);
    if (Number.isFinite(status.level)) {
      // What the microphone delivers: a voice nearby reads around −20, an
      // empty room −60, a dead route −100 with a peak of 0.
      lines.push(`input: ${Math.round(status.level)} dB, peak ${status.peak}`);
      lines.push(`heard: ${status.chunks} chunks, ${status.partials} partials, ${status.finals} finals`);
    }
    if (Number.isFinite(status.battery)) lines.push(`battery: ${status.battery}%`);

    nodes.voiceStatus.textContent = lines.join("\n");
  }

  /**
   * A running list of what the recogniser heard and what was done about it.
   * Thresholds can only be tuned from what actually happened on court, and the
   * court is not where anyone reads a log — hence the copy button.
   */
  const heard = [];

  // A two-hour match near talkative people is a few thousand lines: about
  // half a megabyte, and the report has to cover the whole match to be worth
  // tuning from. Only the tail is ever drawn.
  const HEARD_LIMIT = 3000;

  function logVoice(line) {
    heard.push(line);
    if (heard.length > HEARD_LIMIT) heard.shift();

    nodes.voiceLog.classList.remove("empty");
    nodes.voiceLog.textContent = heard.slice(-12).join("\n");
  }

  function buildReport() {
    return [
      "CALLSCORE — DIAGNOSTICS",
      navigator.userAgent,
      "",
      "STATUS",
      nodes.voiceStatus.textContent,
      "",
      "HEARD",
      heard.join("\n") || "(nothing yet)",
    ].join("\n");
  }

  function copyReport() {
    const text = buildReport();

    // The wrapper hands this to Android's clipboard, which works where the
    // async clipboard API in a WebView often does not.
    if (window.PadelNative && typeof window.PadelNative.copy === "function") {
      window.PadelNative.copy(text);
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => window.prompt("Copy this:", text));
    } else {
      window.prompt("Copy this:", text);
    }

    nodes.voiceCopy.textContent = "Copied";
    setTimeout(() => (nodes.voiceCopy.textContent = "Copy report"), 1500);
  }

  // ----------------------------------------------------------------- wiring

  nodes.btnA.addEventListener("click", () => handlers.onPoint("A"));
  nodes.btnB.addEventListener("click", () => handlers.onPoint("B"));
  nodes.btnUndo.addEventListener("click", () => handlers.onUndo());

  // Ending is asked about, because it silently stops voice mid-match and sits
  // right beside the Voice button. Resume only puts things back, so it is not.
  nodes.endBtn.addEventListener("click", () => {
    if (nodes.endBtn.dataset.end === "end") openSheet(nodes.endSheet);
    else handlers.onEnd(false);
  });
  nodes.endCancel.addEventListener("click", () => closeSheet(nodes.endSheet));
  nodes.endConfirm.addEventListener("click", () => {
    closeSheet(nodes.endSheet);
    handlers.onEnd(true);
  });
  nodes.newBtn.addEventListener("click", confirmNewMatch);
  nodes.swapBtn.addEventListener("click", () => handlers.onSwap());
  nodes.autoEnds.addEventListener("change", () => handlers.onAutoEnds(nodes.autoEnds.checked));
  nodes.confirmCancel.addEventListener("click", () => closeSheet(nodes.confirmSheet));

  // Enter is "done": close the keyboard rather than leave it up over the sheet.
  for (const input of [nodes.nameA, nodes.nameB]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      }
    });
    // Lets the box be seen above the keyboard once the sheet has made room.
    input.addEventListener("focus", () => input.scrollIntoView({ block: "center" }));
  }

  for (const row of document.querySelectorAll(".format-row")) {
    // Pressing a row must not take focus from a box: the keyboard would close,
    // the sheet would move under the finger, and the tap would be lost.
    row.addEventListener("mousedown", (event) => event.preventDefault());
    row.addEventListener("click", () => {
      const names = { A: cleanName(nodes.nameA.value), B: cleanName(nodes.nameB.value) };
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      closeSheet(nodes.confirmSheet);
      handlers.onNewMatch(formatOf(row), chosenServer, names);
    });
  }

  for (const option of document.querySelectorAll(".serve-option")) {
    option.addEventListener("click", () => renderFirstServer(option.dataset.team));
  }

  nodes.lockBtn.addEventListener("pointerdown", beginHold);
  nodes.lockBtn.addEventListener("pointerup", endHold);
  nodes.lockBtn.addEventListener("pointercancel", endHold);
  nodes.lockBtn.addEventListener("click", tapLock);
  // A long press would otherwise open a menu, and that cancels the hold.
  nodes.lockBtn.addEventListener("contextmenu", (event) => event.preventDefault());

  nodes.voiceBtn.addEventListener("click", () => openSheet(nodes.voiceSheet));
  nodes.voiceDone.addEventListener("click", () => closeSheet(nodes.voiceSheet));
  nodes.voiceCopy.addEventListener("click", copyReport);

  nodes.fullscreenBtn.addEventListener("click", toggleFullscreen);

  nodes.shareBtn.addEventListener("click", () => handlers.onShare());
  nodes.shareSend.addEventListener("click", () => handlers.onShareSend());
  nodes.shareResults.addEventListener("click", () => openResults(nodes.shareSheet));
  nodes.shareStop.addEventListener("click", () => {
    closeSheet(nodes.shareSheet);
    handlers.onStopSharing();
  });
  nodes.shareDone.addEventListener("click", () => closeSheet(nodes.shareSheet));
  nodes.confirmResults.addEventListener("click", () => openResults(nodes.confirmSheet));
  nodes.resultsDone.addEventListener("click", () => closeSheet(nodes.resultsSheet));

  // The wrapper is already immersive, so the button would do nothing there.
  if (window.PadelNative) nodes.fullscreenBtn.hidden = true;

  return {
    render,
    flash: board.flash,
    renderFormats,
    renderNames,
    renderFirstServer,
    renderAutoEnds,
    renderTouchLock,
    showHeard: board.showHeard,
    clearHeard: board.clearHeard,
    showVoiceStatus,
    logVoice,
    renderShare,
    openShare,
    showShareProblem,
    renderResultsList,
  };
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    // Fullscreen is a nicety; a phone that refuses it still keeps score.
  }
}
