// Group games. The server in play/ keeps the game; this shows it and sends moves.
import { el, button, celebrate, plural, drawWords, wordKeyboard, gridKeys, colors } from "./ui.js";
import { boards, boardNote } from "./boards.js";

const server = "wss://play.charlesmaus.com/room/";
// Games with turns show whose turn it is, and points show beside people's names.
export const GROUP = {
  chess: { title: "Chess", people: "2 players", about: "Trap the king. Your moves light up as you go.", type: "boards", turns: true },
  checkers: { title: "Checkers", people: "2 players", about: "Jump pieces, reach the far side and make kings.", type: "boards", turns: true },
  four: { title: "Four in a Row", people: "2 players", about: "Drop discs and line up four before they do.", type: "boards", turns: true },
  reversi: { title: "Reversi", people: "2 players", about: "Trap discs between yours to change their color.", type: "boards", turns: true, points: true },
  sea: { title: "Sea Battle", people: "2 players", about: "Find and sink five hidden ships.", type: "boards", turns: true, points: true },
  five: { title: "Five in a Row", people: "2 players", about: "Take turns on a big board until someone lines up five.", type: "boards", turns: true },
  mancala: { title: "Mancala", people: "2 players", about: "Move stones around the board and collect the most.", type: "boards", turns: true, points: true },
  tictactoe: { title: "Tic-Tac-Toe", people: "2 players", about: "Three in a line wins. Good for a quick game.", type: "boards", turns: true },
  dots: { title: "Dots and Boxes", people: "2 to 4 players", about: "Draw lines, close boxes and take another turn.", type: "boards", turns: true, points: true },
  eights: { title: "Crazy Eights", people: "2 to 6 players", about: "Match the suit or number and empty your hand first.", type: "cards", turns: true },
  dice: { title: "Five Dice", people: "2 to 6 players", about: "Roll three times, then choose what to score.", type: "cards", turns: true, points: true },
  pairs: { title: "Memory Race", people: "2 to 4 players", about: "Take turns finding pairs. A pair gives another turn.", type: "cards", turns: true, points: true },
  race: { title: "Word Race", people: "2 to 8 players", about: "Everyone hunts for the same word at once.", type: "words", points: true },
  draw: { title: "Draw and Guess", people: "2 to 8 players", about: "One person draws while the rest guess.", type: "words", points: true },
  truths: { title: "Two Truths and a Lie", people: "3 to 12 players", about: "Write two truths and a lie, then spot everyone else’s lie.", type: "words", points: true, min: 3 }
};
const listNames = names => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);

// Each view returns { update(room), stop() }.
function four(root, send) {
  const grid = el("div", { className: "four", role: "group", "aria-label": "Board, 7 columns by 6 rows" });
  const cells = Array.from({ length: 42 }, (item, cell) => button("", () => send({ type: "move", column: cell % 7 })));
  grid.append(...cells);
  gridKeys(grid, 7);
  // Shows where the disc will land.
  const point = event => {
    const cell = cells.indexOf(event.target.closest("button"));
    cells.forEach((node, index) => node.classList.toggle("aim", cell >= 0 && index % 7 === cell % 7));
  };
  for (const type of ["pointerover", "pointerleave", "focusin"]) grid.addEventListener(type, point);
  root.append(grid);
  return { update({ game, you, phase, players }) {
    grid.classList.toggle("can-move", phase === "play" && game.turn === you);
    grid.style.setProperty("--mine", colors[you] || "transparent");
    game.board.forEach((player, cell) => {
      const node = cells[cell];
      node.classList.toggle("disc", player >= 0);
      node.classList.toggle("last", cell === game.last);
      node.classList.toggle("winning", game.line.includes(cell));
      node.classList.toggle("landing", player < 0 && (cell > 34 || game.board[cell + 7] >= 0));
      node.style.setProperty("--disc", colors[player] || "transparent");
      node.style.setProperty("--fall", Math.floor(cell / 7) + 1);
      node.setAttribute("aria-label", "Column " + (cell % 7 + 1) + ", row " + (Math.floor(cell / 7) + 1) + ", " + (player < 0 ? "empty" : players[player].name));
    });
  } };
}

function dots(root, send) {
  // Lines sit in an 11 by 11 grid, between the dots and the boxes.
  const grid = el("div", { className: "dots", role: "group", "aria-label": "Board, 5 by 5 boxes" });
  const lines = [], boxes = [];
  for (let row = 0; row < 11; row++) for (let column = 0; column < 11; column++) {
    if (row % 2 && column % 2) grid.append(boxes[(row - 1) / 2 * 5 + (column - 1) / 2] = el("span", { className: "box" }));
    else if (!(row % 2) && !(column % 2)) grid.append(el("span", { className: "dot" }));
    else {
      const across = !(row % 2);
      const line = across ? row / 2 * 5 + (column - 1) / 2 : 30 + (row - 1) / 2 * 6 + column / 2;
      grid.append(lines[line] = button("", () => send({ type: "move", line }), { className: across ? "across" : "down" }));
    }
  }
  root.append(grid);
  return { update({ game, you, phase, players }) {
    grid.classList.toggle("can-move", phase === "play" && game.turn === you);
    grid.style.setProperty("--mine", colors[you] || "transparent");
    game.lines.forEach((player, line) => {
      const node = lines[line];
      node.classList.toggle("drawn", player >= 0);
      node.classList.toggle("last", line === game.last);
      node.disabled = player >= 0;
      node.style.setProperty("--line-color", colors[player] || "transparent");
      node.setAttribute("aria-label", (line < 30 ? "Across, row " + (Math.floor(line / 5) + 1) + ", column " + (line % 5 + 1)
        : "Down, row " + (Math.floor((line - 30) / 6) + 1) + ", column " + ((line - 30) % 6 + 1)) + (player < 0 ? ", open" : ", " + players[player].name));
    });
    game.boxes.forEach((player, box) => {
      boxes[box].style.setProperty("--box", colors[player] || "transparent");
      boxes[box].textContent = player < 0 ? "" : [...players[player].name][0].toUpperCase();
    });
  } };
}

function race(root, send, say) {
  let typing = "", round = 0, sent = 0, latest;
  const title = el("h3");
  const mine = el("div");
  const others = el("div", { className: "rivals" });
  const keyboard = wordKeyboard(key => {
    const board = latest?.game.boards[latest.you];
    if (!board || board.done || latest.game.show || latest.phase !== "play") return;
    if (key === "<") typing = typing.slice(0, -1);
    else if (key !== ">") typing = (typing + key).slice(0, 5);
    else if (typing.length < 5) return say("That needs five letters.");
    // The word stays on the board until the server accepts it.
    else return send({ type: "move", word: typing });
    drawWords(mine, board.guesses, typing);
  });
  root.append(title, el("div", { className: "race" }, el("div", {}, mine, keyboard.keys), others));
  return {
    update(room) {
      latest = room;
      const { game, you, players, phase } = room;
      const board = game.boards[you];
      if (game.round !== round || (board && board.guesses.length !== sent)) typing = "";
      round = game.round;
      sent = board?.guesses.length || 0;
      title.textContent = "Word " + round + " of " + game.rounds + (game.word ? " · It was " + game.word.toUpperCase() : "");
      mine.hidden = keyboard.keys.hidden = !board;
      if (board) {
        drawWords(mine, board.guesses, typing);
        keyboard.show(board.guesses, board.done || game.show || phase !== "play");
      }
      const rows = game.boards.map((item, index) => index).filter(index => index !== you && players[index]);
      while (others.children.length > rows.length) others.lastChild.remove();
      while (others.children.length < rows.length) others.append(el("div", {}, el("p"), el("div")));
      rows.forEach((index, at) => {
        const [name, grid] = others.children[at].children;
        name.textContent = players[index].name + (game.boards[index].points ? " +" + game.boards[index].points : "");
        drawWords(grid, game.boards[index].guesses, "", true);
      });
    },
    stop: keyboard.stop
  };
}

const PENS = { Black: "#1d1d1d", Red: "#d23b32", Orange: "#ee8a1d", Yellow: "#f4cf2b", Green: "#3f9a4b", Blue: "#2c72c7", Purple: "#8447ad", Pink: "#ef8fb6", Brown: "#7f5233", Eraser: "#ffffff" };
const WIDTH = 1000, HEIGHT = 750;
function draw(root, send) {
  const banner = el("h3");
  const choices = el("div", { className: "choices" });
  const canvas = el("canvas", { width: WIDTH, height: HEIGHT, role: "img", "aria-label": "The drawing" });
  const log = el("ul", { className: "guesses", "aria-live": "polite", "aria-label": "Guesses" });
  const input = el("input", { maxLength: 60, placeholder: "Type your guess", autocomplete: "off", "aria-label": "Your guess", enterKeyHint: "send" });
  const form = el("form", { className: "guess-form" }, input, el("button", { type: "submit", textContent: "Guess" }));
  let color = PENS.Black, size = 8, drawing = false, stroke, fresh, pointer, timer;
  const pens = el("div", { className: "pens", role: "group", "aria-label": "Pen" });
  for (const [name, value] of Object.entries(PENS)) {
    pens.append(button(name === "Eraser" ? "Eraser" : "", event => {
      color = value;
      for (const pen of pens.querySelectorAll("[data-pen]")) pen.setAttribute("aria-pressed", String(pen === event.currentTarget));
    }, { "aria-label": name, "aria-pressed": String(name === "Black"), data: { pen: name }, style: "--pen:" + value }));
  }
  const sizes = el("select", { "aria-label": "Pen size", onchange: () => { size = Number(sizes.value); } },
    new Option("Thin", "4"), new Option("Medium", "8", true, true), new Option("Thick", "20"), new Option("Very thick", "44"));
  pens.append(sizes, button("Clear", () => { wipe(); send({ stroke: { clear: true } }); }));
  root.append(banner, choices, el("div", { className: "draw" }, el("div", {}, canvas, pens), el("div", { className: "guess-pane" }, log, form)));
  const paper = canvas.getContext("2d");
  function wipe() {
    paper.fillStyle = "#ffffff";
    paper.fillRect(0, 0, WIDTH, HEIGHT);
  }
  function ink({ points, color, size }) {
    paper.strokeStyle = color;
    paper.lineWidth = size;
    paper.lineCap = paper.lineJoin = "round";
    paper.beginPath();
    paper.moveTo(points[0], points[1]);
    if (points.length === 2) paper.lineTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) paper.lineTo(points[i], points[i + 1]);
    paper.stroke();
  }
  wipe();
  const at = event => {
    const box = canvas.getBoundingClientRect();
    const place = (value, start, length, full) => Math.max(-100, Math.min(1100, Math.round((value - start) / length * full)));
    return [place(event.clientX, box.left, box.width, WIDTH), place(event.clientY, box.top, box.height, HEIGHT)];
  };
  const pen = () => ({ color, size });
  function pass() {
    if (fresh.length < 2) return;
    send({ stroke: { ...pen(), points: fresh } });
    // The next piece starts where this one ended.
    fresh = [];
  }
  function finish() {
    if (!stroke) return;
    clearInterval(timer);
    pass();
    send({ stroke: { ...pen(), points: stroke, whole: true } });
    stroke = null;
  }
  canvas.addEventListener("pointerdown", event => {
    if (!drawing || event.button || stroke) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    stroke = at(event);
    fresh = [...stroke];
    ink({ ...pen(), points: stroke });
    timer = setInterval(pass, 100);
  });
  canvas.addEventListener("pointermove", event => {
    if (!stroke || event.pointerId !== pointer) return;
    for (const part of event.getCoalescedEvents?.() || [event]) {
      const point = at(part), last = stroke.slice(-2);
      if (Math.hypot(point[0] - last[0], point[1] - last[1]) < 3) continue;
      if (!fresh.length) fresh.push(...last);
      fresh.push(...point);
      stroke.push(...point);
      ink({ ...pen(), points: [...last, ...point] });
      // Long strokes are saved in parts.
      if (stroke.length > 1600) {
        send({ stroke: { ...pen(), points: stroke, whole: true } });
        stroke = [...point];
      }
    }
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, event => { if (event.pointerId === pointer) finish(); });
  form.onsubmit = event => {
    event.preventDefault();
    if (input.value.trim()) send({ type: "move", text: input.value });
    input.value = "";
  };
  return {
    update({ game, you, players, phase }) {
      const { drawer, step, word, solved } = game;
      const running = phase === "play", mine = you === drawer;
      drawing = running && mine && step === "draw";
      if (!drawing && stroke) finish();
      canvas.classList.toggle("drawing", drawing);
      pens.hidden = !drawing;
      form.hidden = !running || mine || you < 0 || solved.includes(you) || Boolean(players[you].out);
      input.disabled = step !== "draw";
      const name = players[drawer]?.name;
      banner.textContent = step === "pick" ? mine ? "Your turn to draw. Choose a word:" : name + " is choosing a word…"
        : step === "show" || !running ? "It was “" + word + "”"
          : word ? (mine ? "Draw “" : "You got it: “") + word + "”" : game.hint.replace(/ /g, "\u2003").replace(/_/g, "_ ").trim();
      banner.classList.toggle("hint", step === "draw" && !word);
      if (step === "draw" && !word) banner.setAttribute("aria-label", "The word has " + game.hint.split(" ").map(part => part.replace("-", "").length).join(" and ") + " letters");
      else banner.removeAttribute("aria-label");
      choices.replaceChildren(...(running ? game.choices : []).map(choice => button(choice, () => send({ type: "move", choice }), { className: "primary" })));
      log.replaceChildren(...game.log.map(({ player, text, solved }) => el("li", { className: solved ? "solved" : "" },
        el("strong", { textContent: players[player]?.name || "" }), solved ? " got it! +" + solved : " " + text)));
      log.scrollTop = log.scrollHeight;
    },
    stroke: ink,
    clear: wipe,
    stop: () => clearInterval(timer)
  };
}

function truths(root, send) {
  const title = el("h3");
  const note = el("p", { className: "muted", role: "status" });
  const fields = [["First truth", "I’ve been on a hot-air balloon"], ["Second truth", "I have two middle names"], ["The lie", "I’ve never eaten a taco"]].map(([label, example]) =>
    el("label", { className: label === "The lie" ? "lie" : "" }, label, el("textarea", { rows: 2, maxLength: 140, required: true, placeholder: "Such as: " + example })));
  const form = el("form", { className: "truth-form card" }, ...fields, el("button", { type: "submit", className: "primary", textContent: "I’m ready" }));
  const change = button("Change mine", () => { editing = true; draw(); form.querySelector("textarea").focus(); });
  const list = el("div", { className: "statements", role: "group", "aria-label": "Which one is the lie?" });
  const all = el("div", { className: "all-lies" });
  root.append(title, note, form, change, list, all);
  let latest, editing = false;
  form.onsubmit = event => {
    event.preventDefault();
    const [one, two, lie] = fields.map(field => field.querySelector("textarea").value);
    editing = false;
    send({ type: "move", truths: [one, two], lie });
  };
  function draw() {
    const { game, you, players, phase } = latest;
    const { step, author, items, lie, votes, voted, ready, mine } = game;
    const running = phase === "play", writing = running && step === "write";
    const playing = you >= 0 && !players[you].out;
    const name = author === you ? "You" : players[author]?.name;
    form.hidden = !writing || !playing || Boolean(mine && !editing);
    change.hidden = !writing || !mine || editing || !playing;
    const left = players.filter((player, index) => !player.out && !(writing ? ready[index] : index === author || voted.includes(index)));
    const waiting = left.length ? "Waiting for " + listNames(left.map(player => player.name)) + "." : "";
    title.textContent = writing ? form.hidden ? mine ? "You’re ready" : "Two truths and a lie" : "Write two truths and a lie about yourself"
      : !running ? all.childElementCount || game.all.length ? "Everyone’s lies" : "Nobody wrote anything" : author === you ? "Can they spot your lie?" : "Which one is " + name + "’s lie?";
    const chosen = votes[you];
    const right = Object.values(votes).filter(vote => vote === lie).length;
    note.textContent = writing ? form.hidden ? waiting : "The others see all three in a mixed order."
      : !running ? "" : step === "show" ? (author === you || chosen === undefined ? "" : chosen === lie ? "You found it! " : "You were fooled. ")
        + right + " of " + plural(voted.length, "person").replace("persons", "people") + " found the lie."
        : author === you || chosen !== undefined || !playing ? waiting : "Choose one. You can’t change it afterwards.";
    list.hidden = !running || writing;
    const open = running && step === "guess" && playing && author !== you && chosen === undefined;
    const had = [...list.children].indexOf(document.activeElement);
    list.replaceChildren(...items.map((text, index) => {
      const shown = step === "show";
      const node = el("button", { type: "button", disabled: !open, onclick: () => send({ type: "move", vote: index }),
        className: [index === chosen ? "chosen" : "", lie === index ? "lie" : shown ? "true" : ""].join(" ").trim() }, el("span", { textContent: text }));
      if (lie === index) node.append(el("em", { textContent: shown ? "The lie" : "Your lie" }));
      else if (shown) node.append(el("em", { textContent: "True" }));
      const who = shown ? Object.keys(votes).filter(player => votes[player] === index).map(player => Number(player) === you ? "You" : players[player].name) : [];
      if (who.length) node.append(el("small", { textContent: listNames(who) + " chose this" }));
      else if (index === chosen && !shown) node.append(el("small", { textContent: "Your choice" }));
      return node;
    }));
    if (had >= 0) list.children[had]?.focus();
    all.hidden = running;
    all.replaceChildren(...game.all.map(({ player, items, lie }) => el("p", {}, el("strong", { textContent: player === you ? "You" : players[player].name }), ": " + items[lie])));
  }
  return { update(room) {
    latest = room;
    // The next game starts with empty boxes.
    if (room.phase === "done") { editing = false; form.reset(); }
    draw();
  } };
}
const views = { four, dots, race, draw, truths, ...boards };

// Opens a room. create is the kind of game when this person is starting it. guest is { id, name } for
// someone who is playing without an account.
export function openRoom(root, { id, create, guest, leave }) {
  const session = window.cmSession;
  const heading = el("h2");
  const turn = el("p", { className: "turn", role: "status" });
  const time = el("strong", { className: "time", role: "timer" });
  const message = el("p", { className: "message", role: "status" });
  const people = el("ul", { className: "players", "aria-label": "Players" });
  const actions = el("div", { className: "game-actions" });
  const board = el("div", { className: "board-area" });
  const invite = invitePanel(id, () => GROUP[room?.kind]?.title || "a game", guest, allow => send({ type: "guests", allow }));
  root.append(el("div", { className: "room-head" }, heading, time), turn, people, actions, message, board, invite);
  turn.textContent = "Connecting…";
  let room, view, viewKind, lastPhase, socket, checkIn, retry, stopped = false, renewed = false, until = 0, messageTimer, started = false, strokes = [], misses = 0;

  function say(text) {
    clearTimeout(messageTimer);
    message.textContent = text;
    messageTimer = setTimeout(() => { message.textContent = ""; }, 4000);
  }
  function send(data) {
    if (socket?.readyState === 1 && room) socket.send(JSON.stringify(data));
    else say("Reconnecting. Try again in a moment.");
  }

  function show() {
    const { kind, phase, players, you, host, winners, game } = room;
    const { title, turns, points } = GROUP[kind];
    // Only as the game ends, not when someone comes back to a finished one.
    if (lastPhase === "play" && phase === "done" && winners.includes(you)) celebrate();
    lastPhase = phase;
    const me = players[you];
    const playing = me && !me.out;
    heading.textContent = title;
    document.title = title + " | CM Apps";
    const here = players.filter(player => !player.out);
    root.classList.toggle("running", phase === "play");
    people.replaceChildren(...players.map((player, index) => {
      const row = el("li", { className: [player.out ? "out" : player.online ? "online" : "", phase === "play" && (turns ? game.turn === index : [game.drawer, game.author].includes(index)) ? "now" : ""].join(" ") },
        el("span", { className: "seat", style: "--seat:" + (turns ? colors[index] || "var(--line)" : "var(--accent)") }),
        el("span", { className: "name", textContent: player.name + (index === you ? " (you)" : "") }));
      if (points && phase !== "lobby") row.append(el("strong", { textContent: player.score, "aria-label": plural(player.score, "point") }));
      const note = player.out ? "left" : !player.online ? "away" : player.host && phase === "lobby" ? "host" : player.guest ? "guest" : "";
      if (note) row.append(el("small", { textContent: note }));
      if (host && index !== you && !player.out) row.append(button("Remove", () => {
        if (confirm("Remove " + player.name + " from this game?")) send({ type: "remove", player: index });
      }, { className: "remove", "aria-label": "Remove " + player.name }));
      return row;
    }));

    const least = GROUP[kind].min || 2, minimum = here.length < least;
    actions.replaceChildren();
    if (phase !== "play" && playing && host) {
      actions.append(button(phase === "lobby" ? "Start game" : "Play again", () => send({ type: "start" }), { className: "primary", disabled: minimum }));
    }
    if (phase !== "play" && !playing) actions.append(button("Join game", () => send({ type: "join" }), { className: "primary" }));
    if (playing) {
      actions.append(button("Leave game", () => {
        if (phase === "play" && !confirm("Leave this game? You can’t come back until it ends.")) return;
        send({ type: "leave" });
        if (phase !== "done") leave();
      }));
    }

    if (phase === "lobby") {
      turn.textContent = minimum ? here.length < 2 ? "Waiting for someone to join. Send them the link below." : "You need at least " + least + " players. " + here.length + " here so far."
        : host ? "Ready when you are. " + plural(here.length, "player") + " here." : "Waiting for the host to start.";
    } else if (phase === "done") {
      const names = winners.map(index => index === you ? "You" : players[index].name);
      turn.textContent = !names.length ? "It’s a draw." : names.length > 1 ? listNames(names) + " tied!" : names[0] === "You" ? "You won!" : names[0] + " won!";
      turn.textContent = boardNote(room) + turn.textContent;
      if (!host && playing) turn.textContent += here.some(player => player.host) ? " Waiting for the host to play again." : " The host left, so this game is over.";
    } else if (!me) turn.textContent = (turns ? boardNote(room) + " · " : "") + "You’re watching. You can join the next game.";
    else if (me.out) turn.textContent = "You left this game. You can join the next one.";
    else if (turns) turn.textContent = boardNote(room);
    else if (kind === "truths") turn.textContent = game.step === "write" ? "Everyone is writing" : "Person " + game.turn + " of " + game.turns;
    else if (kind === "draw") turn.textContent = "Drawing " + game.turn + " of " + game.turns;
    else turn.textContent = game.show ? "Next word soon…" : game.boards[you]?.done ? "Waiting for the others…" : "Find the word";
    turn.classList.toggle("yours", Boolean(turns) && phase === "play" && game.turn === you);

    if (!game) {
      view?.stop?.();
      view = null;
      board.replaceChildren();
    } else {
      if (!view || viewKind !== kind) {
        board.replaceChildren();
        view = views[kind](board, send, say);
        viewKind = kind;
        for (const stroke of strokes) view.stroke?.(stroke);
        strokes = [];
      }
      view.update(room);
    }
    // The link is what a waiting room is for. Later it folds away.
    if (phase === "lobby") invite.open = true;
    else if (!started) invite.open = false;
    invite.allow(host, room.guests);
    started = phase !== "lobby";
  }

  function tick() {
    const left = until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0;
    time.hidden = !until;
    const text = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    if (time.textContent !== text) time.textContent = text;
    time.classList.toggle("soon", left <= 10);
  }
  const ticker = setInterval(tick, 250);

  function connect() {
    socket = new WebSocket(server + id);
    const current = socket;
    const checkin = () => current.send(JSON.stringify(guest ? { guest: guest.id, name: guest.name } : { token: sessionStorage.getItem("cm-apps.session"), create }));
    socket.onopen = () => {
      checkin();
      checkIn = setInterval(() => { if (current.readyState === 1) checkin(); }, 240000);
    };
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.room) {
        room = data.room;
        renewed = false;
        misses = 0;
        until = room.left ? Date.now() + room.left : 0;
        create = undefined;
        show();
        tick();
      }
      if (data.clear) { strokes = []; view?.clear?.(); }
      if (data.stroke) view?.stroke ? view.stroke(data.stroke) : strokes.push(data.stroke);
      if (data.error) say(data.error);
    };
    socket.onclose = async event => {
      clearInterval(checkIn);
      if (stopped) return;
      if (event.code === 4003 && event.reason === "Sign in again." && !renewed) {
        // Asking for the account also renews a session that has run out.
        renewed = true;
        if (await session.request("account").catch(() => null)) return stopped || connect();
      }
      if ([4003, 4004, 4005].includes(event.code)) {
        until = 0;
        view?.stop?.();
        view = null;
        root.replaceChildren(el("h2", { textContent: "Game closed" }), el("p", { textContent: event.reason, role: "status" }),
          button(guest ? "Done" : "Back to all games", leave, { className: "primary" }));
        return;
      }
      misses++;
      turn.textContent = misses > 2 ? "Still trying to reach the game server. " + (navigator.onLine === false ? "This device is offline."
        : event.code === 1006 ? "Something on this network may be blocking play.charlesmaus.com." : event.reason || "Error " + event.code + ".")
        : room ? "Reconnecting…" : "Connecting…";
      // A saved drawing is sent again in full.
      view?.clear?.();
      retry = setTimeout(connect, Math.min(2500 * misses, 15000));
    };
  }
  connect();
  return () => {
    stopped = true;
    clearInterval(ticker);
    clearInterval(checkIn);
    clearTimeout(retry);
    clearTimeout(messageTimer);
    view?.stop?.();
    socket.close();
  };
}

function invitePanel(id, title, guest, allowGuests) {
  const link = el("input", { readOnly: true, value: location.origin + "/?live=" + id, "aria-label": "Link to this game", onfocus: () => link.select() });
  const copy = button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy link"; }, 2000);
    } catch { link.select(); }
  }, { className: "primary" });
  const about = el("p");
  const panel = el("details", { className: "invite card" }, el("summary", { textContent: "Invite people" }),
    about,
    el("div", { className: "invite-row" }, link, copy));
  if (navigator.share) panel.lastChild.append(button("Share…", () => navigator.share({ title: "Play " + title(), url: link.value }).catch(() => {})));
  const guests = el("input", { type: "checkbox", onchange: () => allowGuests(guests.checked) });
  const choice = el("label", { className: "check", hidden: true }, guests, " Let people without an account join");
  panel.append(choice);
  panel.allow = (host, allowed) => {
    choice.hidden = !host;
    guests.checked = allowed;
    about.textContent = "Anyone who opens this link " + (allowed ? "can play. They don’t need an account." : "and signs in can play.");
  };
  panel.allow(false, true);
  if (guest) return panel;
  window.cmSession.request("spaces-list").then(({ spaces }) => {
    if (!spaces.length) return;
    const choice = el("select", { "aria-label": "Group Space" }, new Option("Choose a Group Space", ""), ...spaces.map(space => new Option(space.title, space.id)));
    const feedback = el("p", { role: "status" });
    const post = button("Post to space", async () => {
      if (!choice.value) return void (feedback.textContent = "Choose a Group Space first.");
      post.disabled = true;
      try {
        await window.cmSession.request("spaces-message", { id: choice.value, messageId: crypto.randomUUID(),
          body: "Come play " + title() + " with me: " + link.value });
        feedback.textContent = "Posted to " + choice.selectedOptions[0].text + ".";
      } catch (error) { feedback.textContent = error.message; }
      post.disabled = false;
    });
    panel.append(el("div", { className: "invite-row" }, choice, post), feedback);
  }).catch(() => { /* This person doesn't use Group Spaces. */ });
  return panel;
}
