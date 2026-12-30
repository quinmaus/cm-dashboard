// Keeping score, on a phone or a computer. The owner and helpers use the same page, and the owner also gets sharing,
// settings and deleting.
import { api, ask, button, closeButton, codePicture, copyButton, dialog, el, follow, linkTo, openDialog, paint, showDesign, stayAwake, work } from "./ui.js?v=1";
import { TEAM_LIMIT, clockRuns, clockText, clockTime, partText, places, play, setWinner, setsToWin } from "./rules.js?v=1";

const host = document.getElementById("board");
let open;

export function close() {
  if (dialog.open) dialog.close();
  open?.stop();
  open = undefined;
  host.replaceChildren();
}

export function keep(id, { leave, helper } = {}) {
  // What the service last said, taps it hasn't answered yet, and how far this device's clock is from the service's.
  let saved, waiting = [], drift = 0, down = false, here = 0;
  // The pieces of the page that change. The page itself is only built again when the teams or rules change,
  // because replacing a button while someone presses it would lose the tap.
  let updates = [], ticks = [], built = "";

  const title = el("h2", { id: "board-title", tabIndex: -1 }), badge = el("span", { className: "scores-badge", hidden: true });
  const watching = el("span", { className: "scores-here" }), note = el("p", { role: "status", textContent: "Opening…" });
  const body = el("div", { className: "keeper", hidden: true });
  const undoButton = button("Undo", () => tap({ undo: saved.undo.id }));
  const bar = el("div", { className: "keeper-bar", hidden: true }, undoButton);
  host.replaceChildren(...[leave && el("p", {}, el("a", { href: "./", textContent: "← All scoreboards", onclick: event => { event.preventDefault(); leave(); } })),
    el("header", { className: "scores-heading" }, title, badge, watching), note, body, bar].filter(Boolean));
  const now = () => Date.now() + drift;

  // The score with every tap in it, also the ones still on their way.
  function current() {
    let { board } = saved;
    for (const { move, at } of waiting) {
      if (!move) continue;
      try { board = play(board, move, at).board; } catch { /* The service says why. */ }
    }
    return board;
  }
  function tap(what) {
    if (what.move) {
      try {
        if (play(current(), what.move, now()).label === undefined) return;
      } catch (error) { note.textContent = error.message; return; }
    }
    if (!down) note.textContent = "";
    const message = { tap: crypto.randomUUID(), ...what };
    waiting.push({ ...message, at: now() });
    feed.send(message);
    draw();
  }
  const move = (type, more) => tap({ move: { type, ...more } });

  function receive(update, back) {
    if (update.here !== undefined) here = update.here;
    if (update.tap) waiting = waiting.filter(({ tap }) => tap !== update.tap);
    if (update.board) {
      saved = { ...saved, ...update };
      drift = update.now - Date.now();
    }
    if (update.refused) note.textContent = update.refused;
    // Taps made while the connection was down, in the order they were made. The service skips any it already has.
    if (back) for (const { at, ...message } of waiting) feed.send(message);
    if (note.textContent === "Opening…") note.textContent = "";
    if (saved) draw();
  }

  // ---- Building the page ----

  const live = (node, update) => { updates.push(board => update(node, board)); return node; };
  const teamOf = (board, id) => board.teams.find(team => team.id === id);

  function draw() {
    const board = current();
    const shape = JSON.stringify([board.rules, board.teams.map(({ id }) => id), board.final]);
    if (shape !== built) {
      const focused = body.contains(document.activeElement) && document.activeElement.ariaLabel;
      built = shape;
      updates = [];
      ticks = [];
      body.replaceChildren(...build(board));
      if (focused) [...body.querySelectorAll("button")].find(node => node.ariaLabel === focused)?.focus({ preventScroll: true });
    }
    body.hidden = bar.hidden = badge.hidden = false;
    title.textContent = board.name;
    document.title = board.name + " | Scoreboard";
    badge.textContent = board.final ? "Final" : "Live";
    badge.classList.toggle("on", !board.final);
    watching.textContent = here + " watching";
    for (const update of updates) update(board);
    for (const tick of ticks) tick(board);
    // Undo names the tap it takes back, so it waits until the service has every tap.
    const last = !waiting.length && saved.undo;
    undoButton.disabled = !last;
    undoButton.textContent = saved.undo ? "Undo: " + saved.undo.label : "Undo";
  }

  function build(board) {
    const { rules, final } = board;
    const parts = [];
    if (rules.clock !== "off" || rules.parts) parts.push(clockCard(board));
    if (rules.sets && !final) parts.push(setCard());
    parts.push(rules.list ? listCard(board) : el("div", { className: "keeper-teams" }, ...board.teams.map(team => teamCard(board, team.id))));
    if (rules.baseball && !final) parts.push(countCard());
    parts.push(el("div", { className: "scores-actions" },
      final ? button("Open the game again", () => move("final", { on: false }))
        : button("End game", () => ask("End this game?", "The big screen shows the final score. You can open the game again.", "End game", () => move("final", { on: true }))),
      button("New game", () => ask("Start a new game?", "Every score goes back to 0. The teams and settings stay. You can undo this.", "Start a new game", () => move("fresh")), { className: final ? "primary" : "" }),
      !rules.list && button("Swap sides", () => move("swap")),
      ...(helper ? [] : [button("Show on a TV", showScreen), button("Helpers", showHelper), button("Settings", editSettings)])));
    return parts;
  }

  function clockCard(board) {
    const { rules, final } = board, nodes = [];
    if (rules.clock !== "off") {
      const time = el("span", { className: "keeper-time", role: "timer" });
      const toggle = button("Start", () => move("clock", { do: clockRuns(current(), now()) ? "stop" : "start" }), { className: "primary keeper-toggle" });
      ticks.push(latest => {
        const text = clockText(latest, now()), runs = clockRuns(latest, now());
        if (time.textContent !== text) time.textContent = text;
        const word = runs ? "Stop" : "Start";
        if (toggle.textContent !== word) toggle.textContent = word;
      });
      nodes.push(el("div", { className: "keeper-clock" }, time, !final && toggle, !final && button("Set clock", setClock)));
    }
    if (rules.parts) {
      const word = rules.baseball ? "half inning" : rules.part.toLowerCase();
      const next = by => move("part", { from: partText(current()), by });
      nodes.push(el("div", { className: "keeper-part" }, live(el("strong"), (node, latest) => { node.textContent = partText(latest); }),
        !final && button("Back", () => next(-1), { ariaLabel: "Back one " + word }),
        !final && button("Next " + word, () => {
          // Leaving a period early is easy to do by mistake while the clock still has time on it.
          const latest = current(), left = latest.rules.clock === "down" && clockTime(latest, now());
          if (left && left < latest.rules.minutes * 60000) ask("Go to the next " + word + "?", "The clock still has " + clockText(latest, now()) + " on it.", "Next " + word, () => next(1));
          else next(1);
        })));
    }
    return el("section", { className: "card keeper-top", ariaLabel: "Clock and " + (rules.part.toLowerCase() || "game") }, ...nodes);
  }
  function setClock() {
    const latest = current(), time = Math.ceil(clockTime(latest, now()) / 1000);
    const number = (value, max) => el("input", { type: "number", inputMode: "numeric", min: 0, max, value, required: true });
    const minutes = number(Math.floor(time / 60), 180), seconds = number(time % 60, 59);
    const form = el("form", { className: "scores-form" }, el("div", { className: "scores-pair" }, el("label", {}, "Minutes", minutes), el("label", {}, "Seconds", seconds)),
      el("div", { className: "scores-actions" }, el("button", { type: "submit", className: "primary", textContent: "Set clock" }), closeButton("Cancel")));
    form.onsubmit = event => {
      event.preventDefault();
      dialog.close();
      move("clock", { do: "set", left: Math.min(180 * 60, minutes.valueAsNumber * 60 + seconds.valueAsNumber) * 1000 });
    };
    openDialog("Set the clock", el("p", { textContent: "The clock stops, so you can start it when play does." }), form);
  }

  const setCard = () => {
    const text = el("p"), finish = button("", () => move("set", { from: current().done.length }), { className: "primary" });
    return live(el("section", { className: "card keeper-set", ariaLabel: "Set", hidden: true }, text, finish), (node, latest) => {
      const winner = setWinner(latest);
      node.hidden = !winner;
      if (!winner) return;
      const wins = winner.sets + 1 >= setsToWin(latest.rules), other = latest.teams.find(team => team !== winner);
      text.textContent = winner.name + " wins " + (wins ? "the match" : "this set") + ", " + winner.score + "–" + other.score + ".";
      finish.textContent = wins ? "Finish the match" : "Start the next set";
    });
  };

  // One team's color, name, score and buttons.
  function teamCard({ rules, final }, id) {
    const name = () => teamOf(current(), id)?.name;
    const named = (node, text) => live(node, (target, latest) => { target.ariaLabel = text(teamOf(latest, id)); });
    const score = live(button("", () => typeScore(id), { className: "keeper-score", disabled: final }), (node, latest) => {
      const team = teamOf(latest, id);
      node.textContent = team.score;
      node.dataset.digits = String(team.score).length;
      node.ariaLabel = team.name + ": " + team.score + (final ? "" : ". Type a score");
    });
    const add = by => named(button((by > 0 ? "+" : "−") + Math.abs(by), () => move("add", { team: id, by }), { className: by > 0 ? "keeper-add" : "keeper-less" }),
      team => (by > 0 ? "Add " + by + " to " : "Take " + -by + " from ") + team.name);
    const stepper = (label, value, less, more) => el("div", { className: "keeper-stepper" }, named(button("−", less), team => "Lower " + label.toLowerCase() + ": " + team.name),
      live(el("span"), (node, latest) => { node.textContent = label + " " + value(teamOf(latest, id)); }), named(button("+", more), team => "Raise " + label.toLowerCase() + ": " + team.name));
    const turn = rules.turn && !final && live(button(rules.turn, () => move("turn", { team: id }), { className: "keeper-turn" }), (node, latest) => {
      node.ariaPressed = String(latest.turn === id);
      node.ariaLabel = rules.turn + ": " + teamOf(latest, id).name;
    });
    const card = el("section", { className: "keeper-team" },
      el("header", {}, live(el("h3"), (node, latest) => { node.textContent = teamOf(latest, id).name; }),
        rules.sets && live(el("p"), (node, latest) => { node.textContent = "Sets won: " + teamOf(latest, id).sets; })), score,
      !final && el("div", { className: "keeper-buttons" }, ...rules.steps.map(add), add(-1)),
      !final && el("div", { className: "keeper-extras" }, turn,
        rules.fouls && stepper("Fouls", team => team.fouls, () => move("foul", { team: id, by: -1 }), () => move("foul", { team: id, by: 1 })),
        rules.timeouts > 0 && stepper("Timeouts left", team => rules.timeouts - team.used, () => move("timeout", { team: id, by: 1 }), () => move("timeout", { team: id, by: -1 }))));
    return live(card, (node, latest) => { paint(node, teamOf(latest, id).color); node.ariaLabel = name() || ""; });
  }
  function typeScore(id) {
    const team = teamOf(current(), id), list = current().rules.list;
    const amount = el("input", { type: "number", inputMode: list ? undefined : "numeric", step: 1, min: list ? -99999 : 0, max: 99999, required: true, value: team.score, onfocus: event => event.target.select() });
    const save = el("button", { type: "submit", className: "primary", textContent: "Set score" });
    const form = el("form", { className: "scores-form" }, el("label", {}, "Score", amount), el("div", { className: "scores-actions" }, save,
      list && button("Add this many", () => {
        if (!form.reportValidity()) return;
        dialog.close();
        move("add", { team: id, by: amount.valueAsNumber });
      }), closeButton("Cancel")));
    form.onsubmit = event => {
      event.preventDefault();
      dialog.close();
      move("score", { team: id, to: amount.valueAsNumber });
    };
    openDialog(team.name, form);
    amount.focus();
  }

  const countCard = () => {
    const part = (word, key) => el("div", {}, el("span", { textContent: word }), live(el("strong"), (node, latest) => { node.textContent = latest.count[key]; }));
    const add = (word, what) => button(word, () => move("count", { what }));
    return el("section", { className: "card keeper-count", ariaLabel: "Balls, strikes and outs" }, el("div", { className: "keeper-counts" }, part("Balls", "balls"), part("Strikes", "strikes"), part("Outs", "outs")),
      el("div", { className: "scores-actions" }, add("Ball", "ball"), add("Strike", "strike"), add("Out", "out"), add("New batter", "batter")),
      el("p", { textContent: "Strike three counts as an out. Three outs start the next half inning." }));
  };

  // Players keep their order here, so nobody moves away under a thumb. The big screen sorts them.
  function listCard({ teams, rules, final }) {
    return el("ul", { className: "keeper-list card" }, ...teams.map(({ id }) => {
      const label = (node, text) => live(node, (target, latest) => { target.ariaLabel = text(teamOf(latest, id)); });
      const add = by => label(button((by > 0 ? "+" : "−") + Math.abs(by), () => move("add", { team: id, by })), team => (by > 0 ? "Add " + by + " to " : "Take " + -by + " from ") + team.name);
      return live(el("li", {}, live(el("span", { className: "keeper-place" }), (node, latest) => {
          const { place } = places(latest).find(item => item.team.id === id);
          node.textContent = place;
          node.ariaLabel = "Place " + place;
        }), live(el("strong", { className: "keeper-name" }), (node, latest) => { node.textContent = teamOf(latest, id).name; }),
        live(button("", () => typeScore(id), { className: "keeper-points", disabled: final }), (node, latest) => {
          const team = teamOf(latest, id);
          node.textContent = team.score.toLocaleString("en-US");
          node.ariaLabel = team.name + ": " + team.score + (final ? "" : ". Type a score");
        }),
        !final && el("div", { className: "keeper-steps" }, add(-rules.steps[0]), ...rules.steps.map(add))), (node, latest) => paint(node, teamOf(latest, id).color));
    }));
  }

  // ---- The owner's sharing and settings ----

  function showScreen() {
    const { code } = saved.share, link = linkTo("screen", id), feedback = el("p", { role: "status" });
    openDialog("Show on a TV", el("ol", { className: "scores-steps" }, el("li", {}, "Open the web browser on the TV, or on a computer plugged into it."),
        el("li", {}, "Go to ", el("strong", { textContent: location.host + "/tv" })),
        el("li", {}, "Type this code:", el("strong", { className: "scores-tv-code", textContent: code.slice(0, 3) + " " + code.slice(3) }))),
      el("p", {}, "If this device is the one on the TV, ", el("a", { href: link, target: "_blank", rel: "noopener", textContent: "open the big screen here" }), "."),
      el("h3", { textContent: "Let people watch on their phones" }), codePicture(link, "QR code for watching this game"),
      el("p", { textContent: "Anyone with this link or code can see the score. They can’t change it." }), feedback,
      el("div", { className: "scores-actions" }, copyButton(link, feedback), closeButton("Done")));
  }
  function showHelper() {
    const link = linkTo("help", id) + "#" + saved.share.helper, feedback = el("p", { role: "status" });
    openDialog("Helpers", el("p", { textContent: "Anyone who scans this, or has the link, can keep score with you. They don’t need an account. They can’t change your settings or delete the scoreboard." }),
      codePicture(link, "QR code for helping to keep score"), feedback,
      el("div", { className: "scores-actions" }, copyButton(link, feedback),
        button("Turn off this link", () => ask("Turn off this link?", "Helpers who use it now stop being able to keep score. You get a new link to share.", "Turn off", () => api("helper", { id }))), closeButton("Done")));
  }

  function editSettings() {
    const board = current(), { rules } = board;
    const number = (value, min, max) => el("input", { type: "number", inputMode: "numeric", min, max, step: 1, required: true, value });
    const pick = (value, choices) => {
      const node = el("select", {}, ...choices.map(([key, text]) => new Option(text, key)));
      node.value = String(value);
      return node;
    };
    const name = el("input", { value: board.name, maxLength: 80, required: true, autocomplete: "off" });
    const rows = el("ul", { className: "scores-teams" });
    const addRow = team => {
      const input = el("input", { value: team.name, maxLength: 40, required: true, autocomplete: "off", ariaLabel: "Name" }), color = el("input", { type: "color", value: team.color, ariaLabel: "Color" });
      const row = el("li", {}, color, input, rules.list && button("Remove", () => row.remove(), { ariaLabel: "Remove " + (team.name || "this one") }));
      row.read = () => ({ id: team.id, name: input.value, color: color.value });
      rows.append(row);
      return input;
    };
    board.teams.forEach(addRow);
    const palette = ["#1d4ed8", "#c81e1e", "#15803d", "#7e22ce", "#c2410c", "#0f766e", "#be185d", "#a16207"];
    const more = rules.list && button("Add another", () => {
      if (rows.children.length < TEAM_LIMIT) addRow({ name: "", color: palette[rows.children.length % palette.length] }).focus();
      else feedback.textContent = "A scoreboard can have up to " + TEAM_LIMIT + " players or teams.";
    });
    const steps = el("input", { value: rules.steps.join(", "), required: true, autocomplete: "off", pattern: "\\s*\\d+(\\s*,\\s*\\d+){0,4}\\s*", title: "Up to 5 whole numbers, with commas between them" });
    const fields = [el("label", {}, "Score buttons, such as 1, 2, 3", steps)], read = [];
    if (rules.parts) {
      const parts = number(rules.parts, 1, 20);
      fields.push(el("label", {}, rules.part === "Half" ? "Halves" : rules.part + "s", parts));
      read.push(() => ({ parts: parts.valueAsNumber }));
    }
    if (rules.minutes) {
      const clock = pick(rules.clock, [["down", "Counts down"], ["up", "Counts up"], ["off", "No clock"]]), minutes = number(rules.minutes, 1, 180);
      fields.push(el("label", {}, "Clock", clock), el("label", {}, "Minutes in each " + rules.part.toLowerCase(), minutes));
      read.push(() => ({ clock: clock.value, minutes: minutes.valueAsNumber }));
    }
    if (rules.sets) {
      const best = pick(rules.sets.best, [[1, "1 set"], [3, "Best of 3"], [5, "Best of 5"], [7, "Best of 7"]]), to = number(rules.sets.to, 1, 100), last = number(rules.sets.last, 1, 100), by = number(rules.sets.by, 1, 10);
      fields.push(el("label", {}, "Match", best), el("label", {}, "Points to win a set", to), el("label", {}, "Points in the deciding set", last), el("label", {}, "Win by", by));
      read.push(() => ({ sets: { best: Number(best.value), to: to.valueAsNumber, last: last.valueAsNumber, by: by.valueAsNumber } }));
    }
    if (rules.timeouts || ["basketball", "football", "hockey", "volleyball"].includes(board.game)) {
      const timeouts = number(rules.timeouts, 0, 9);
      fields.push(el("label", {}, "Timeouts for each team", timeouts));
      read.push(() => ({ timeouts: timeouts.valueAsNumber }));
    }
    if (rules.list) {
      const low = pick(rules.low, [["false", "Highest score"], ["true", "Lowest score"]]);
      fields.push(el("label", {}, "First place goes to", low));
      read.push(() => ({ low: low.value === "true" }));
    }
    const feedback = el("p", { role: "status" }), save = el("button", { type: "submit", className: "primary", textContent: "Save" });
    const form = el("form", { className: "scores-form" }, el("label", {}, "Name", name), el("h3", { textContent: rules.list ? "Players or teams" : "Teams" }), rows, more,
      el("h3", { textContent: "Rules" }), el("div", { className: "scores-pair" }, ...fields), feedback,
      el("div", { className: "scores-actions" }, save, closeButton("Cancel"), button("Delete scoreboard", () => ask("Delete this scoreboard?", "The TV code and links stop working. You can’t undo this.", "Delete scoreboard", async () => {
        await api("delete", { id });
        leave();
      }), { className: "scores-delete" })));
    form.onsubmit = event => {
      event.preventDefault();
      work(save, feedback, async () => {
        const chosen = Object.assign({ steps: steps.value.split(",").map(Number) }, ...read.map(get => get()));
        await api("settings", { id, board: { name: name.value, teams: [...rows.children].map(row => row.read()), rules: chosen } });
        dialog.close();
        note.textContent = "Settings saved.";
      });
    };
    openDialog("Settings", form);
  }

  // ---- Staying connected ----

  const timer = setInterval(() => {
    if (!saved || !ticks.length) return;
    const board = current();
    for (const tick of ticks) tick(board);
  }, 100);
  const feed = follow(id, {
    async hello() {
      if (helper) return { helper, phone: cmLayout.phone.matches };
      // Asking for the account first renews a session that is about to run out.
      await cmSession.request("account");
      return { token: sessionStorage.getItem("cm-apps.session"), phone: cmLayout.phone.matches };
    },
    receive,
    offline(value) {
      if (value === down) return;
      down = value;
      note.textContent = down ? "Reconnecting… Keep tapping. Your taps are sent when you’re back online." : "";
    },
    ended(error) {
      note.textContent = error.message;
      body.hidden = bar.hidden = true;
      if (dialog.open) dialog.close();
    }
  });
  // Taps that haven't been sent yet are only on this page.
  const guard = event => { if (waiting.length) event.preventDefault(); };
  addEventListener("beforeunload", guard);
  open = { stop() {
    clearInterval(timer);
    removeEventListener("beforeunload", guard);
    feed.stop();
  } };
}

// Someone with the helper link. Their secret is after the #, so it's never sent to the website itself.
export function help(id, helper) {
  host.hidden = false;
  showDesign();
  stayAwake();
  keep(id, { helper: helper || "none" });
}
