// The page for a TV, and for people watching on a phone or computer. Also the page where a TV's code is typed.
import { button, el, follow, linkTo, paint, post, showDesign, stayAwake, work } from "./ui.js?v=1";
import { clockRuns, clockText, clockTime, leader, partText, places } from "./rules.js?v=1";

const host = document.getElementById("public");

export function enterCode() {
  host.hidden = false;
  showDesign();
  document.title = "TV code | Scoreboard";
  const code = el("input", { inputMode: "numeric", autocomplete: "off", required: true, maxLength: 7, placeholder: "000 000" }), feedback = el("p", { role: "status" });
  const go = el("button", { type: "submit", className: "primary", textContent: "Show the scoreboard" });
  const form = el("form", { className: "scores-form" }, el("label", {}, "Code", code), go, feedback);
  form.onsubmit = event => {
    event.preventDefault();
    work(go, feedback, async () => {
      const { id } = await post("find", { code: code.value });
      location.assign(linkTo("screen", id));
      return "Opening…";
    });
  };
  host.replaceChildren(el("div", { className: "code-entry" }, el("h1", { textContent: "Scoreboard" }),
    el("p", { textContent: "Type the 6-digit code from the scorekeeper’s phone. It’s under Show on a TV." }), form));
  code.focus();
}

// A gym buzzer. Browsers only allow sound after someone has clicked on the page.
let speaker;
const allowSound = () => {
  speaker ||= new AudioContext();
  speaker.resume().catch(() => {});
};
function buzz() {
  if (speaker?.state !== "running") return;
  const loud = speaker.createGain(), start = speaker.currentTime, end = start + 1.4;
  loud.gain.setValueAtTime(.25, start);
  loud.gain.setValueAtTime(.25, end - .08);
  loud.gain.linearRampToValueAtTime(0, end);
  loud.connect(speaker.destination);
  for (const pitch of [185, 233]) {
    const tone = speaker.createOscillator();
    tone.type = "sawtooth";
    tone.frequency.value = pitch;
    tone.connect(loud);
    tone.start(start);
    tone.stop(end);
  }
}

export function start(id) {
  host.hidden = false;
  stayAwake();
  let board, drift = 0, buzzed = true, time;
  const opening = el("p", { role: "status", textContent: "Opening the scoreboard…" }), stage = el("div", { className: "tv", hidden: true });
  const connection = el("p", { className: "tv-offline", role: "status", hidden: true, textContent: "Reconnecting…" });
  const full = button("Full screen and sound", () => {
    allowSound();
    if (!document.documentElement.requestFullscreen) full.hidden = true;
    else document.documentElement.requestFullscreen().catch(() => { full.hidden = true; });
  }, { className: "tv-full" });
  document.addEventListener("fullscreenchange", () => { full.hidden = Boolean(document.fullscreenElement); });
  document.addEventListener("click", allowSound);
  host.replaceChildren(opening, stage, connection, full);
  const now = () => Date.now() + drift;

  const dots = (on, all, label) => el("span", { className: "tv-dots", role: "img", ariaLabel: label + ": " + on }, ...Array.from({ length: all }, (_, index) => el("i", { className: index < on ? "on" : "" })));
  function draw() {
    const { rules, teams, count, done, final, turn } = board, first = final && leader(board);
    document.title = board.name + " | Scoreboard";
    time = rules.clock !== "off" && !final ? el("span", { className: "tv-time", role: "timer" }) : undefined;
    const part = partText(board);
    const middle = [time, part && el("span", { className: "tv-part", textContent: part }),
      rules.baseball && !final && el("span", { className: "tv-count" }, ...[["Balls", count.balls, 3], ["Strikes", count.strikes, 2], ["Outs", count.outs, 2]].map(([word, on, all]) => el("span", {}, word[0], dots(on, all, word))))].filter(Boolean);
    const top = el("header", { className: "tv-top" }, el("h1", { textContent: board.name }), ...middle);
    let main;
    if (rules.list) {
      const sorted = places(board), size = teams.length <= 10 ? 1 : teams.length <= 20 ? 2 : 4;
      main = el("ol", { className: "tv-list" }, ...sorted.map(({ team, place }) => {
        const row = el("li", { className: final && place === 1 ? "tv-first" : "" }, el("span", { className: "tv-place", textContent: place }), el("span", { className: "tv-name", textContent: team.name }),
          el("strong", { textContent: team.score.toLocaleString("en-US") }));
        paint(row, team.color);
        return row;
      }));
      main.style.setProperty("--columns", size);
      main.style.setProperty("--rows", Math.max(5, Math.ceil(teams.length / size)));
    } else {
      main = el("div", { className: "tv-teams" }, ...teams.map(team => {
        const card = el("section", { className: "tv-team" + (first === team ? " tv-winner" : "") },
          el("h2", {}, el("span", { textContent: team.name }), turn === team.id && !final && el("i", { className: "tv-turn", role: "img", ariaLabel: rules.turn })),
          el("strong", { className: "tv-score", textContent: final && rules.sets ? team.sets : team.score }),
          el("p", { className: "tv-extras" }, first === team && el("span", { className: "tv-won", textContent: "Winner" }), !final && rules.sets && rules.sets.best > 1 && el("span", {}, "Sets ", dots(team.sets, (rules.sets.best + 1) / 2, "Sets won")),
            rules.fouls && !final && el("span", { textContent: "Fouls " + team.fouls }),
            rules.timeouts > 0 && !final && el("span", {}, "Timeouts ", dots(rules.timeouts - team.used, rules.timeouts, "Timeouts left"))));
        card.querySelector(".tv-score").dataset.digits = card.querySelector(".tv-score").textContent.length;
        paint(card, team.color);
        return card;
      }));
    }
    stage.replaceChildren(top, main, ...(done.length ? [el("footer", { className: "tv-sets" }, ...done.map((set, index) =>
      el("span", {}, "Set " + (index + 1) + " ", el("strong", { textContent: teams.map(team => set[team.id] ?? 0).join("–") }))))] : []));
    tick();
  }
  function tick() {
    if (!time || !board) return;
    const text = clockText(board, now()), over = board.rules.clock === "down" && !clockTime(board, now());
    if (time.textContent !== text) time.textContent = text;
    time.classList.toggle("tv-over", over);
    if (clockRuns(board, now())) buzzed = false;
    else if (over && !buzzed) {
      buzzed = true;
      buzz();
    }
  }
  setInterval(tick, 100);

  follow(id, { hello: async () => ({ phone: cmLayout.phone.matches }),
    receive(update) {
      const ended = board && !board.final && update.board.final;
      drift = update.now - Date.now();
      board = update.board;
      opening.hidden = true;
      stage.hidden = false;
      draw();
      if (ended && leader(board)) cmConfetti.rain();
    },
    offline: down => { connection.hidden = !down; },
    ended(error) {
      board = undefined;
      stage.hidden = full.hidden = connection.hidden = true;
      opening.hidden = false;
      opening.textContent = error.message;
    } });
}
