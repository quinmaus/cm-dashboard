import { el, button, celebrate } from "./ui.js";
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
  draw: '<path d="M12 48c10-26 18 8 28-8s12-20 20-10" class="s b2"/><path d="M58 32l16-20 7 6-16 20-9 3z" class="a"/>',
  solitaire: '<rect x="14" y="14" width="28" height="38" rx="4" class="c"/><text x="28" y="39" font-size="18" font-weight="700" text-anchor="middle">♠&#xfe0e;</text><rect x="34" y="9" width="28" height="38" rx="4" class="c"/><text x="48" y="34" font-size="18" font-weight="700" text-anchor="middle" class="red">♥&#xfe0e;</text><rect x="54" y="16" width="28" height="38" rx="4" class="c"/><text x="68" y="41" font-size="18" font-weight="700" text-anchor="middle">♣&#xfe0e;</text>',
  blocks: '<rect x="24" y="46" width="13" height="13" rx="2" class="a"/><rect x="38" y="46" width="13" height="13" rx="2" class="a"/><rect x="52" y="46" width="13" height="13" rx="2" class="b"/><rect x="24" y="32" width="13" height="13" rx="2" class="a"/><rect x="24" y="18" width="13" height="13" rx="2" class="a"/><rect x="52" y="32" width="13" height="13" rx="2" class="b"/><rect x="66" y="46" width="13" height="13" rx="2" class="b"/><rect x="38" y="4" width="13" height="13" rx="2" class="c"/><rect x="52" y="4" width="13" height="13" rx="2" class="c"/><rect x="52" y="18" width="13" height="13" rx="2" class="c"/>',
  snake: '<path d="M16 46h22V22h22v18h10" class="s a2" style="stroke-width:9"/><circle cx="78" cy="20" r="5" class="b"/>',
  bricks: '<rect x="8" y="8" width="17" height="8" rx="2" class="a"/><rect x="27" y="8" width="17" height="8" rx="2" class="b"/><rect x="46" y="8" width="17" height="8" rx="2" class="a"/><rect x="65" y="8" width="17" height="8" rx="2" class="b"/><rect x="8" y="18" width="17" height="8" rx="2" class="b"/><rect x="27" y="18" width="17" height="8" rx="2" class="a"/><rect x="46" y="18" width="17" height="8" rx="2" class="b"/><rect x="65" y="18" width="17" height="8" rx="2" class="a"/><circle cx="50" cy="40" r="4" class="ink"/><rect x="32" y="52" width="28" height="6" rx="3" class="a"/>',
  echo: '<path d="M43 30V6a26 26 0 0 0-26 24z" class="a"/><path d="M47 30V6a26 26 0 0 1 26 24z" class="b"/><path d="M43 34v24a26 26 0 0 1-26-24z" class="c"/><path d="M47 34v24a26 26 0 0 0 26-24z" class="ink"/>',
  hangman: '<path d="M12 56h26M20 56V8h26v8" class="s a2"/><circle cx="46" cy="22" r="6" class="s b2" /><path d="M46 28v14" class="s b2"/><path d="M58 52h8M71 52h8" class="s a2"/><text x="62" y="48" font-size="13" font-weight="700" text-anchor="middle">A</text>',
  search: '<rect x="13" y="5" width="64" height="54" rx="5" class="c"/><rect x="17" y="24" width="56" height="16" rx="8" class="b"/><text x="26" y="19" font-size="13" font-weight="700" text-anchor="middle">K</text><text x="45" y="19" font-size="13" font-weight="700" text-anchor="middle">E</text><text x="64" y="19" font-size="13" font-weight="700" text-anchor="middle">O</text><text x="26" y="37" font-size="13" font-weight="700" text-anchor="middle" class="on">F</text><text x="45" y="37" font-size="13" font-weight="700" text-anchor="middle" class="on">U</text><text x="64" y="37" font-size="13" font-weight="700" text-anchor="middle" class="on">N</text><text x="26" y="55" font-size="13" font-weight="700" text-anchor="middle">R</text><text x="45" y="55" font-size="13" font-weight="700" text-anchor="middle">A</text><text x="64" y="55" font-size="13" font-weight="700" text-anchor="middle">S</text>',
  picture: '<rect x="20" y="7" width="50" height="50" rx="4" class="c"/><rect x="30" y="7" width="10" height="10" rx="0" class="a"/><rect x="50" y="7" width="10" height="10" rx="0" class="a"/><rect x="20" y="17" width="10" height="10" rx="0" class="a"/><rect x="30" y="17" width="10" height="10" rx="0" class="a"/><rect x="40" y="17" width="10" height="10" rx="0" class="a"/><rect x="50" y="17" width="10" height="10" rx="0" class="a"/><rect x="60" y="17" width="10" height="10" rx="0" class="a"/><rect x="20" y="27" width="10" height="10" rx="0" class="a"/><rect x="30" y="27" width="10" height="10" rx="0" class="a"/><rect x="40" y="27" width="10" height="10" rx="0" class="a"/><rect x="50" y="27" width="10" height="10" rx="0" class="a"/><rect x="60" y="27" width="10" height="10" rx="0" class="a"/><rect x="30" y="37" width="10" height="10" rx="0" class="a"/><rect x="40" y="37" width="10" height="10" rx="0" class="a"/><rect x="50" y="37" width="10" height="10" rx="0" class="a"/><rect x="40" y="47" width="10" height="10" rx="0" class="a"/>',
  fifteen: '<rect x="18" y="4" width="17" height="17" rx="3" class="a"/><text x="26.5" y="17" font-size="11" font-weight="700" text-anchor="middle" class="on">1</text><rect x="37" y="4" width="17" height="17" rx="3" class="b"/><text x="45.5" y="17" font-size="11" font-weight="700" text-anchor="middle" class="on">2</text><rect x="56" y="4" width="17" height="17" rx="3" class="a"/><text x="64.5" y="17" font-size="11" font-weight="700" text-anchor="middle" class="on">3</text><rect x="18" y="23" width="17" height="17" rx="3" class="b"/><text x="26.5" y="36" font-size="11" font-weight="700" text-anchor="middle" class="on">4</text><rect x="37" y="23" width="17" height="17" rx="3" class="a"/><text x="45.5" y="36" font-size="11" font-weight="700" text-anchor="middle" class="on">5</text><rect x="56" y="23" width="17" height="17" rx="3" class="b"/><text x="64.5" y="36" font-size="11" font-weight="700" text-anchor="middle" class="on">6</text><rect x="18" y="42" width="17" height="17" rx="3" class="a"/><text x="26.5" y="55" font-size="11" font-weight="700" text-anchor="middle" class="on">7</text><rect x="37" y="42" width="17" height="17" rx="3" class="b"/><text x="45.5" y="55" font-size="11" font-weight="700" text-anchor="middle" class="on">8</text>',
  lights: '<rect x="18" y="4" width="17" height="17" rx="3" class="ink"/><rect x="37" y="4" width="17" height="17" rx="3" class="b"/><rect x="56" y="4" width="17" height="17" rx="3" class="ink"/><rect x="18" y="23" width="17" height="17" rx="3" class="b"/><rect x="37" y="23" width="17" height="17" rx="3" class="b"/><rect x="56" y="23" width="17" height="17" rx="3" class="b"/><rect x="18" y="42" width="17" height="17" rx="3" class="ink"/><rect x="37" y="42" width="17" height="17" rx="3" class="b"/><rect x="56" y="42" width="17" height="17" rx="3" class="ink"/>',
  chess: '<rect x="17" y="4" width="56" height="56" rx="4" class="c"/><path d="M17 18h14v14h-14zM17 46h14v14h-14zM31 4h14v14h-14zM31 32h14v14h-14zM45 18h14v14h-14zM45 46h14v14h-14zM59 4h14v14h-14zM59 32h14v14h-14z" class="dim"/><text x="38" y="43" font-size="36" font-weight="700" text-anchor="middle" class="t">♞&#xfe0e;</text><text x="62" y="32" font-size="22" font-weight="700" text-anchor="middle" class="org">♟&#xfe0e;</text>',
  checkers: '<rect x="17" y="4" width="56" height="56" rx="4" class="c"/><path d="M17 18h14v14h-14zM17 46h14v14h-14zM31 4h14v14h-14zM31 32h14v14h-14zM45 18h14v14h-14zM45 46h14v14h-14zM59 4h14v14h-14zM59 32h14v14h-14z" class="dim"/><circle cx="38" cy="39" r="6" class="a"/><circle cx="52" cy="25" r="6" class="b"/><circle cx="24" cy="25" r="6" class="b"/>',
  reversi: '<rect x="17" y="4" width="56" height="56" rx="4" class="a"/><circle cx="38" cy="25" r="7" class="c"/><circle cx="52" cy="39" r="7" class="c"/><circle cx="52" cy="25" r="7" class="b"/><circle cx="38" cy="39" r="7" class="b"/>',
  tictactoe: '<path d="M36 6v52M54 6v52M19 23h52M19 41h52" class="s" style="stroke-width:3"/><path d="M22 9l10 10M32 9L22 19M40 27l10 10M50 27L40 37" class="s a2"/><circle cx="63" cy="50" r="5" class="s b2"/><circle cx="63" cy="14" r="5" class="s b2"/>',
  five: '<path d="M13 12h64M13 22h64M13 32h64M13 42h64M13 52h64M25 4v56M35 4v56M45 4v56M55 4v56M65 4v56" class="s"/><circle cx="25" cy="52" r="4.5" class="a"/><circle cx="35" cy="42" r="4.5" class="a"/><circle cx="45" cy="32" r="4.5" class="a"/><circle cx="55" cy="22" r="4.5" class="a"/><circle cx="65" cy="12" r="4.5" class="a"/><circle cx="35" cy="32" r="4.5" class="b"/><circle cx="55" cy="32" r="4.5" class="b"/><circle cx="45" cy="22" r="4.5" class="b"/>',
  sea: '<path d="M12 40h66l-9 14H22z" class="a"/><rect x="34" y="26" width="24" height="14" rx="2" class="b"/><path d="M46 26V10M46 12l12 5-12 5" class="s a2"/>',
  mancala: '<rect x="6" y="14" width="78" height="36" rx="16" class="a"/><circle cx="27" cy="25" r="5.5" class="hole"/><circle cx="27" cy="39" r="5.5" class="hole"/><circle cx="39" cy="25" r="5.5" class="hole"/><circle cx="39" cy="39" r="5.5" class="hole"/><circle cx="51" cy="25" r="5.5" class="hole"/><circle cx="51" cy="39" r="5.5" class="hole"/><circle cx="63" cy="25" r="5.5" class="hole"/><circle cx="63" cy="39" r="5.5" class="hole"/><rect x="11" y="22" width="9" height="20" rx="4.500" class="hole"/><rect x="70" y="22" width="9" height="20" rx="4.500" class="hole"/><circle cx="26" cy="24" r="1.8" class="b"/><circle cx="29" cy="27" r="1.8" class="b"/><circle cx="39" cy="38" r="1.8" class="b"/><circle cx="50" cy="24" r="1.8" class="b"/><circle cx="53" cy="27" r="1.8" class="b"/><circle cx="63" cy="40" r="1.8" class="b"/><circle cx="15" cy="30" r="1.8" class="b"/><circle cx="15" cy="35" r="1.8" class="b"/><circle cx="74" cy="28" r="1.8" class="b"/>',
  dice: '<g transform="rotate(-10 30 34)"><rect x="14" y="18" width="32" height="32" rx="6" class="c"/><circle cx="22" cy="26" r="3" class="ink"/><circle cx="38" cy="26" r="3" class="ink"/><circle cx="30" cy="34" r="3" class="ink"/><circle cx="22" cy="42" r="3" class="ink"/><circle cx="38" cy="42" r="3" class="ink"/></g><g transform="rotate(12 62 28)"><rect x="48" y="13" width="30" height="30" rx="6" class="b"/><circle cx="56" cy="21" r="3" class="c"/><circle cx="70" cy="35" r="3" class="c"/></g>',
  eights: '<g transform="rotate(-12 34 34)"><rect x="18" y="12" width="30" height="41" rx="4" class="c"/><text x="33" y="39" font-size="22" font-weight="700" text-anchor="middle" class="red">8</text></g><g transform="rotate(10 58 34)"><rect x="44" y="12" width="30" height="41" rx="4" class="c"/><text x="59" y="39" font-size="22" font-weight="700" text-anchor="middle">8</text></g>',
  pairs: '<rect x="8" y="10" width="22" height="30" rx="4" class="a"/><rect x="34" y="10" width="22" height="30" rx="4" class="c"/><rect x="60" y="10" width="22" height="30" rx="4" class="c"/><circle cx="45" cy="25" r="6" class="b"/><circle cx="71" cy="25" r="6" class="b"/><circle cx="30" cy="54" r="5" class="a"/><circle cx="60" cy="54" r="5" class="b"/>',
  truths: '<rect x="12" y="6" width="66" height="15" rx="4" class="c"/><path d="M20 13.5h34" class="s" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round"/><path d="M64 13l3 4 6-7" class="s" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round;stroke-linejoin:round"/><rect x="12" y="25" width="66" height="15" rx="4" class="b"/><path d="M20 32.5h28" class="s" style="stroke:#fff;stroke-width:3;stroke-linecap:round"/><path d="M65 29l7 7M72 29l-7 7" class="s" style="stroke:#fff;stroke-width:3;stroke-linecap:round;stroke-linejoin:round"/><rect x="12" y="44" width="66" height="15" rx="4" class="c"/><path d="M20 51.5h38" class="s" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round"/><path d="M64 51l3 4 6-7" class="s" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round;stroke-linejoin:round"/>'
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
  // A busy server says nothing about what was sent, so scores wait and are sent again.
  if (result.error) throw Object.assign(new Error(result.error), { refused: !result.busy });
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

const TYPES = { "": "All", boards: "Board games", cards: "Cards and dice", words: "Words", puzzles: "Puzzles", arcade: "Arcade" };
let type = "";
const wanted = game => !type || game.type === type;
function drawFilter() {
  byId("filter").replaceChildren(...Object.entries(TYPES).map(([id, title]) => button(title, () => {
    type = id;
    drawHub();
    byId("filter").querySelector("[aria-pressed=true]").focus();
  }, { "aria-pressed": String(id === type) })));
  byId("solo-games").hidden = !Object.values(SOLO).some(wanted);
  byId("group-games").hidden = !Object.values(GROUP).some(wanted);
}

function drawHub() {
  const best = player.best;
  drawFilter();
  byId("solo-games").querySelector(".game-cards").replaceChildren(...SOLO_ORDER.filter(id => wanted(SOLO[id])).map(id =>
    card(id, SOLO[id], SOLO[id].best(best, player.word), () => go({ play: id }), "Play")));
  byId("group-games").querySelector(".game-cards").replaceChildren(...Object.entries(GROUP).filter(([, game]) => wanted(game)).map(([id, game]) => {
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
    const showBest = () => { if (id !== "word" && !SOLO[id].score) best.textContent = game.best(player.best) ? "Your best: " + game.best(player.best) : ""; };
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
        const better = score && (!old || (SOLO[id].score ? score > old : score < old));
        if (!better) return;
        player.best[name] = score;
        if (old && SOLO[id].score) celebrate();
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

let again;
async function refresh(tries = 0) {
  clearTimeout(again);
  try {
    await flush();
    player = await server("get");
    write("player", player);
    status.textContent = "";
  } catch (error) {
    // Solo games work without it. The reason helps to tell a network problem from anything else.
    const reason = error instanceof TypeError ? navigator.onLine ? "This network may be blocking play.charlesmaus.com." : "This device is offline." : error.message;
    status.replaceChildren("Couldn’t load your scores and group games. " + reason + " Solo games still work. ", button("Try again", () => refresh()));
    if (tries < 5) again = setTimeout(() => { if (!hub.hidden && !document.hidden) refresh(tries + 1); }, 4000 * 2 ** tries);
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

// A game's link lets someone play that game without an account. The browser remembers them, so
// reloading brings back their place.
function joinAsGuest(live, viaLogin) {
  let guest = { id: crypto.randomUUID(), name: "" };
  try { guest = JSON.parse(localStorage.getItem("cm-games:guest")) || guest; } catch { /* They get a new place. */ }
  const joined = "cm-games:joined:" + live;
  play.hidden = false;
  document.querySelector("main").classList.add("playing");
  const enter = () => {
    const area = el("div", { className: "room" });
    play.replaceChildren(area);
    stop = openRoom(area, { id: live, guest, leave: () => {
      sessionStorage.removeItem(joined);
      stop();
      play.replaceChildren(el("div", { className: "guest" }, el("h2", { textContent: "Thanks for playing" }),
        el("p", { textContent: "Open the link again to come back to this game." }),
        button("Join again", enter, { className: "primary" }), button("Sign in with Google", () => location.assign(viaLogin))));
    } });
    sessionStorage.setItem(joined, "1");
  };
  if (sessionStorage.getItem(joined) && guest.name) return enter();
  const name = el("input", { name: "name", maxLength: 24, required: true, value: guest.name, autocomplete: "nickname", "aria-label": "Your name" });
  const form = el("form", { className: "guest card" }, el("h2", { textContent: "You’re invited to a game" }),
    el("p", { textContent: "Choose a name for the others to see. You don’t need an account." }), name,
    el("button", { type: "submit", className: "primary", textContent: "Join game" }),
    button("Sign in with Google instead", () => location.assign(viaLogin)));
  form.onsubmit = event => {
    event.preventDefault();
    guest.name = name.value.trim();
    if (!guest.name) return;
    try { localStorage.setItem("cm-games:guest", JSON.stringify(guest)); } catch { /* Only lasts until the page closes. */ }
    enter();
  };
  play.replaceChildren(form);
  name.focus();
}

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
    if (live) return joinAsGuest(live, viaLogin);
    byId("sign-in").hidden = Boolean(access);
    byId("sign-in").onclick = () => session.start().catch(error => { status.textContent = error.message; });
    status.textContent = !access ? "Sign in to play. If someone sent you a link to a game, open that to play without an account." : access.appVisibility?.games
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
