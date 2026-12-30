// The owner's list of scoreboards, and making a new one.
import { api, el, work } from "./ui.js?v=1";
import { COLORS, GAMES } from "./rules.js?v=1";
import { close, keep } from "./keeper.js?v=1";

const byId = id => document.getElementById(id);
const status = byId("status"), form = byId("new-board");

function standing(board) {
  const { teams, final, part, count } = board;
  const score = teams.length ? teams[0].name + " " + teams[0].score + " – " + teams[1].score + " " + teams[1].name : count + (count === 1 ? " player" : " players or teams");
  return [score, final ? "" : part, new Date(board.changed).toLocaleDateString(undefined, { dateStyle: "medium" })].filter(Boolean).join(" · ");
}
async function drawList() {
  status.textContent = "Loading your scoreboards…";
  const here = location.search;
  try {
    const { boards } = await api("list");
    if (location.search !== here) return;
    boards.sort((a, b) => b.changed - a.changed);
    byId("board-list").replaceChildren(...boards.map(board => el("li", {},
      el("div", { className: "scores-name" }, el("a", { href: "?open=" + board.id, textContent: board.name, onclick: click => {
        if (click.ctrlKey || click.metaKey || click.shiftKey) return;
        click.preventDefault();
        go(board.id);
      } }), el("span", { textContent: standing(board) })),
      board.final && el("span", { className: "scores-badge", textContent: "Final" }))),
      ...(boards.length ? [] : [el("li", { textContent: "You have no scoreboards yet. Create one above." })]));
    status.textContent = "";
  } catch (error) { if (location.search === here) status.textContent = error.message; }
}

const { game, first, second, list, name } = form.elements;
game.append(...Object.entries(GAMES).map(([id, { title }]) => new Option(title, id)));
function chooseGame() {
  const many = GAMES[game.value].list;
  byId("new-teams").hidden = many;
  byId("new-list").hidden = !many;
  list.required = many;
}
game.onchange = chooseGame;
form.onsubmit = event => {
  event.preventDefault();
  work(form.querySelector("[type=submit]"), status, async () => {
    const many = GAMES[game.value].list;
    const names = many ? list.value.split("\n").map(line => line.trim()).filter(Boolean) : [first.value.trim() || "Home", second.value.trim() || "Guest"];
    const { id } = await api("create", { id: crypto.randomUUID(), board: { game: game.value, name: name.value.trim() || (many ? "Game night" : names.join(" vs. ")),
      teams: names.map((text, index) => ({ name: text, color: COLORS[index % COLORS.length] })) } });
    for (const input of [first, second, list, name]) input.value = "";
    go(id);
  });
};

function go(id) {
  history.pushState(null, "", id ? "?open=" + id : location.pathname);
  route();
}
function route() {
  const id = new URLSearchParams(location.search).get("open");
  close();
  byId("home").hidden = Boolean(id);
  byId("board").hidden = !id;
  document.title = "Scoreboard | CM Apps";
  if (id) keep(id, { leave: () => go() });
  else drawList();
}

export async function start() {
  addEventListener("popstate", route);
  byId("home").hidden = false;
  byId("sign-in").onclick = event => {
    event.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async event => {
    event.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };
  status.textContent = "Opening Scoreboard…";
  let session;
  try { session = await cmSession.load(); }
  catch (error) {
    status.textContent = error.message;
    byId("sign-in").hidden = false;
    return;
  }
  status.textContent = "";
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Scoreboard is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  byId("sign-out").hidden = false;
  byId("library").hidden = false;
  cmLayout.follow("game", value => {
    game.value = value;
    chooseGame();
  }, { opening: true });
  route();
}
