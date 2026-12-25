import { el, button } from "./ui.js";
import { SOLO, SOLO_ORDER } from "./solo.js";
import { GROUP, openRoom } from "./group.js";

const byId = id => document.getElementById(id);
const status = byId("status"), hub = byId("hub"), play = byId("play");
const session = window.cmSession;
const params = () => new URLSearchParams(location.search);
const roomOf = value => /^[a-f0-9-]{36}$/.test(value || "") ? value : null;
let email = "", stop, player = { name: "", best: {}, word: { played: 0, won: 0, streak: 0, longest: 0 }, daily: null, group: {}, rooms: {} };

// Small pictures for the cards. They use the page's colors.
const art = {
  word: '<g font-size="15" font-weight="700" text-anchor="middle"><rect x="6" y="20" width="24" height="24" rx="4" class="a"/><rect x="33" y="20" width="24" height="24" rx="4" class="b"/><rect x="60" y="20" width="24" height="24" rx="4" class="c"/><text x="18" y="37" class="on">P</text><text x="45" y="37" class="on">L</text><text x="72" y="37">A</text></g>',
  sudoku: '<g font-size="13" font-weight="700" text-anchor="middle"><rect x="18" y="5" width="54" height="54" rx="5" class="c"/><path d="M36 5v54M54 5v54M18 23h54M18 41h54" class="s"/><text x="27" y="19">5</text><text x="63" y="37">8</text><text x="45" y="55" class="t">3</text></g>',
  mines: '<g><rect x="18" y="5" width="54" height="54" rx="5" class="c"/><path d="M36 5v54M54 5v54M18 23h54M18 41h54" class="s"/><circle cx="45" cy="32" r="6" class="a"/><path d="M45 23v18M36 32h18" class="s a2"/><path d="M60 9v10M60 9l7 3-7 3" class="s b2"/><text x="27" y="55" font-size="13" font-weight="700" text-anchor="middle">1</text></g>',
  2048: '<g font-size="13" font-weight="700" text-anchor="middle"><rect x="17" y="4" width="27" height="27" rx="5" class="c"/><rect x="47" y="4" width="27" height="27" rx="5" class="b"/><rect x="17" y="34" width="27" height="27" rx="5" class="c"/><rect x="47" y="34" width="27" height="27" rx="5" class="a"/><text x="30" y="22">2</text><text x="60" y="22" class="on">8</text><text x="30" y="52">4</text><text x="60" y="52" class="on">16</text></g>',
  memory: '<rect x="10" y="12" width="30" height="40" rx="5" class="a"/><rect x="50" y="12" width="30" height="40" rx="5" class="c"/><path d="M65 24l3 6 6 1-4.500 4.500 1 6.500-5.500-3-5.500 3 1-6.500-4.500-4.500 6-1z" class="b"/>',
  four: '<rect x="10" y="5" width="70" height="54" rx="7" class="a"/><g class="hole"><circle cx="23" cy="18" r="6"/><circle cx="38" cy="18" r="6"/><circle cx="53" cy="18" r="6"/><circle cx="68" cy="18" r="6"/></g><g class="b"><circle cx="23" cy="32" r="6"/><circle cx="38" cy="46" r="6"/></g><g class="hole"><circle cx="38" cy="32" r="6"/><circle cx="53" cy="32" r="6"/><circle cx="68" cy="32" r="6"/><circle cx="23" cy="46" r="6"/><circle cx="68" cy="46" r="6"/><circle cx="53" cy="46" r="6"/></g>',
  dots: '<rect x="27" y="14" width="18" height="18" class="b"/><path d="M27 14h36M27 32h18M27 14v18M45 14v36M27 50h18" class="s a2"/><g class="ink"><circle cx="27" cy="14" r="3"/><circle cx="45" cy="14" r="3"/><circle cx="63" cy="14" r="3"/><circle cx="27" cy="32" r="3"/><circle cx="45" cy="32" r="3"/><circle cx="63" cy="32" r="3"/><circle cx="27" cy="50" r="3"/><circle cx="45" cy="50" r="3"/><circle cx="63" cy="50" r="3"/></g>',
  race: '<g><rect x="8" y="12" width="12" height="12" rx="2" class="a"/><rect x="22" y="12" width="12" height="12" rx="2" class="b"/><rect x="36" y="12" width="12" height="12" rx="2" class="a"/><rect x="8" y="40" width="12" height="12" rx="2" class="b"/><rect x="22" y="40" width="12" height="12" rx="2" class="c"/><path d="M56 18h22M72 12l6 6-6 6M42 46h26M62 40l6 6-6 6" class="s a2"/></g>',
  draw: '<path d="M12 48c10-26 18 8 28-8s12-20 20-10" class="s b2"/><path d="M58 32l16-20 7 6-16 20-9 3z" class="a"/>'
};
function picture(id) {
  const node = el("span", { className: "art", "aria-hidden": "true" });
  node.innerHTML = '<svg viewBox="0 0 90 64">' + art[id] + "</svg>";
  return node;
}

const read = key => { try { return JSON.parse(localStorage.getItem("cm-games:" + email + ":" + key)); } catch { return null; } };
function write(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem("cm-games:" + email + ":" + key);
    else localStorage.setItem("cm-games:" + email + ":" + key, JSON.stringify(value));
  } catch { /* The game still works, but won't be kept. */ }
}

async function server(action, value, renewed) {
  const response = await fetch("https://play.charlesmaus.com/player", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ token: sessionStorage.getItem("cm-apps.session"), action, value }) });
  if (!response.ok) throw new Error("Could not reach Games. Try again.");
  const result = await response.json();
  if (result.error === "Sign in again." && !renewed) {
    // Asking for the account also renews a session that has run out.
    await session.request("account");
    return server(action, value, true);
  }
  if (result.error) throw Object.assign(new Error(result.error), { refused: true });
  return result;
}

// Scores wait on this device until the server has them, so playing without a connection still counts.
let sending;
async function sendWaiting() {
  for (let waiting = read("waiting") || []; waiting.length; waiting = read("waiting") || []) {
    const [first] = waiting;
    try { player = await server(first.action, first.value); }
    catch (error) { if (!error.refused || error.message === "Sign in again.") return; }
    write("waiting", (read("waiting") || []).slice(1));
  }
}
function flush() {
  return sending ||= sendWaiting().finally(() => { sending = null; });
}
function record(action, value) {
  write("waiting", [...read("waiting") || [], { action, value }].slice(-50));
  return flush();
}

function card(id, game, detail, act, label) {
  return el("article", { className: "card game-card" }, picture(id), el("h3", { textContent: game.title }), el("p", { textContent: game.about }),
    el("small", { textContent: detail || "\u00a0" }), button(label, act, { className: "primary", "aria-label": label + " " + game.title }));
}

function drawHub() {
  const best = player.best;
  byId("solo-games").querySelector(".game-cards").replaceChildren(...SOLO_ORDER.map(id =>
    card(id, SOLO[id], SOLO[id].best(best, player.word), () => go({ play: id }), "Play")));
  byId("group-games").querySelector(".game-cards").replaceChildren(...Object.entries(GROUP).map(([id, game]) => {
    const { played = 0, won = 0 } = player.group[id] || {};
    return card(id, game, game.people + (played ? " · Won " + won + " of " + played : ""), () => {
      const room = crypto.randomUUID();
      go({ live: room }, id);
    }, "Start");
  }));
  const rooms = Object.entries(player.rooms).filter(([, room]) => GROUP[room.kind]).sort(([, a], [, b]) => b.turn - a.turn || b.at - a.at);
  byId("open-games").hidden = !rooms.length;
  byId("open-games").querySelector("ul").replaceChildren(...rooms.map(([id, room]) => el("li", {},
    el("span", {}, el("strong", { textContent: GROUP[room.kind].title }), " ", el("small", { textContent: room.names.length ? "with " + room.names.join(", ") : "Nobody else yet" })),
    ...(room.turn ? [el("em", { textContent: "Your turn" })] : room.phase === "done" ? [el("small", { textContent: "Finished" })] : []),
    button("Open", () => go({ live: id }), { "aria-label": "Open " + GROUP[room.kind].title }))));
  if (document.activeElement !== byId("name-form").elements.name) byId("name-form").elements.name.value = player.name;
}

function openSolo(id) {
  const game = SOLO[id];
  let level = game.levels ? read(id + ":level") || cmLayout.setting("level") : "";
  const body = el("div", { className: "solo solo-" + id });
  const title = el("h2", { textContent: game.title });
  const best = el("p", { className: "stats" });
  let end;
  const start = () => {
    end?.();
    body.replaceChildren();
    const name = level ? id + "-" + level : id;
    const showBest = () => { if (id !== "word" && id !== "2048") best.textContent = game.best(player.best) ? "Your best: " + game.best(player.best) : ""; };
    showBest();
    end = game.mount(body, {
      level,
      get best() { return player.best[name]; },
      get player() { return player; },
      load: () => read(name),
      store: state => write(name, state),
      record,
      report(score) {
        const old = player.best[name];
        const better = score && (!old || (id === "2048" ? score > old : score < old));
        if (!better) return;
        player.best[name] = score;
        showBest();
        record("best", { game: name, score });
      }
    });
  };
  play.append(title);
  if (game.levels) {
    const choices = el("div", { className: "choices", role: "group", "aria-label": "Level" });
    const mark = () => choices.replaceChildren(...Object.entries(game.levels).map(([value, name]) => button(name, () => {
      level = value;
      write(id + ":level", value);
      mark();
      start();
    }, { "aria-pressed": String(value === level) })));
    mark();
    play.append(choices);
  }
  play.append(best, body);
  start();
  return () => end?.();
}

let creating;
function go(values, create) {
  creating = create;
  history.pushState(null, "", Object.keys(values).length ? "/?" + new URLSearchParams(values) : "/");
  show();
  window.scrollTo(0, 0);
}

function show() {
  stop?.();
  stop = null;
  play.replaceChildren();
  status.textContent = "";
  document.title = "Games | CM Apps";
  const live = roomOf(params().get("live")), solo = params().get("play");
  const open = live || Object.hasOwn(SOLO, solo || "");
  hub.hidden = Boolean(open);
  play.hidden = !open;
  document.querySelector("main").classList.toggle("playing", Boolean(open));
  if (!open) {
    drawHub();
    refresh();
    return;
  }
  play.append(el("button", { type: "button", className: "back", onclick: () => go({}), "aria-label": "All games" }, "←", el("span", { textContent: " All games" })));
  if (live) {
    const area = el("div", { className: "room" });
    play.append(area);
    stop = openRoom(area, { id: live, create: creating, leave: () => go({}) });
  } else {
    document.title = SOLO[solo].title + " | CM Apps";
    stop = openSolo(solo);
  }
  creating = undefined;
}

async function refresh() {
  try {
    await flush();
    player = await server("get");
    write("player", player);
    status.textContent = "";
  } catch {
    // Solo games work without it.
    status.textContent = "Couldn’t load your scores and group games. Solo games still work.";
  }
  if (!hub.hidden) drawHub();
}

byId("name-form").onsubmit = async event => {
  event.preventDefault();
  const feedback = byId("name-status");
  feedback.textContent = "Saving…";
  try {
    player = await server("name", { name: event.target.elements.name.value });
    feedback.textContent = "Saved. New games will show " + player.name + ".";
  } catch (error) { feedback.textContent = error.message; }
};
byId("clear-scores").onclick = async () => {
  if (!confirm("Clear all your best scores, streaks and wins? This can’t be undone.")) return;
  const feedback = byId("name-status");
  try {
    await flush();
    player = await server("clear");
    feedback.textContent = "Your scores are cleared.";
    drawHub();
  } catch (error) { feedback.textContent = error.message; }
};

async function begin() {
  const account = await session.load();
  if (!account) {
    const access = await session.navigationAccess();
    const live = roomOf(params().get("live"));
    // A link to a game grants Games, so let the sign-in page do that and come back.
    const viaLogin = "https://login.charlesmaus.com/?open=games&live=" + live;
    if (live && access && !access.appVisibility?.games) {
      status.textContent = "Opening the game…";
      location.replace(viaLogin);
      return;
    }
    byId("sign-in").hidden = Boolean(access);
    byId("sign-in").onclick = () => live ? location.assign(viaLogin) : session.start().catch(error => { status.textContent = error.message; });
    status.textContent = !access ? live ? "Sign in to join this game." : "Sign in to play." : access.appVisibility?.games
      ? "Games is temporarily restricted or unavailable." : "Games is invite-only.";
    return;
  }
  email = account.email.toLowerCase();
  player = { ...player, ...read("player") };
  window.addEventListener("popstate", show);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !hub.hidden) refresh(); });
  // Today's word may have been started on another device.
  if (params().get("play") === "word") await refresh();
  show();
  if (hub.hidden) refresh();
}
begin().catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
