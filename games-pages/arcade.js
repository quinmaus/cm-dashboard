// The moving solo games: Snake, Falling Blocks, Brick Breaker and Echo.
import { el, button, random, shuffle } from "./ui.js";

// A canvas with a score, a best score, and a start and pause that work the same way in each game.
// play: { begin(), step(seconds), draw(paper, look), key(name), pads }. stage.end(text) finishes a round.
function stage(root, game, { width, height, label, how, play }) {
  const score = el("strong", { textContent: "0" }), best = el("strong");
  const canvas = el("canvas", { className: "stage", width: width * 2, height: height * 2, tabIndex: 0, role: "img", "aria-label": label });
  canvas.style.setProperty("--shape", width / height);
  const start = button("Start", toggle, { className: "primary" });
  const message = el("p", { className: "message", role: "status", textContent: how });
  root.append(el("div", { className: "scores" }, el("span", {}, "Score ", score), el("span", {}, "Best ", best), start), canvas, message);
  const paper = canvas.getContext("2d");
  let running = false, over = true, last = 0, frame;
  const self = {
    canvas, score: 0,
    get running() { return running; },
    add(points) { self.score += points; score.textContent = self.score.toLocaleString(); },
    end(text) {
      running = false;
      over = true;
      start.textContent = "Play again";
      message.textContent = text;
      game.report(self.score);
      showBest();
    }
  };
  const showBest = () => { best.textContent = Math.max(game.best || 0, self.score).toLocaleString(); };
  function toggle() {
    if (over) {
      over = false;
      self.score = 0;
      self.add(0);
      play.begin();
      running = true;
    } else running = !running;
    start.textContent = running ? "Pause" : "Carry on";
    message.textContent = running ? "" : "Paused";
    canvas.focus({ preventScroll: true });
  }
  function loop(now) {
    const seconds = Math.min(.05, (now - last) / 1000);
    last = now;
    if (running) play.step(seconds);
    const style = getComputedStyle(root);
    const look = Object.fromEntries(["ink", "muted", "surface", "soft", "line", "accent"].map(name => [name, style.getPropertyValue("--" + name).trim()]));
    paper.setTransform(2, 0, 0, 2, 0, 0);
    paper.fillStyle = look.soft;
    paper.fillRect(0, 0, width, height);
    play.draw(paper, look);
    frame = requestAnimationFrame(loop);
  }
  const press = name => {
    if (!running && !(over && name !== "Space")) return void toggle();
    if (running) play.key(name);
  };
  const keys = event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest("input, select, textarea, dialog, .site-header, .scores button")) return;
    const name = event.key === " " ? "Space" : event.key.startsWith("Arrow") ? event.key.slice(5) : "";
    if (!name) return;
    event.preventDefault();
    if (event.repeat && (name === "Up" || name === "Space")) return;
    press(name);
  };
  const away = () => { if (document.hidden && running) toggle(); };
  document.addEventListener("keydown", keys);
  document.addEventListener("visibilitychange", away);
  if (play.pads) root.insertBefore(el("div", { className: "pads" }, ...play.pads.map(([name, text, title]) => {
    let repeat;
    const stop = () => clearInterval(repeat);
    const pad = button(text, event => { if (!event.detail) press(name); }, { "aria-label": title });
    pad.addEventListener("pointerdown", event => {
      event.preventDefault();
      if (!running) return void toggle();
      press(name);
      stop();
      if (["Left", "Right", "Down"].includes(name)) repeat = setInterval(() => { if (running) play.key(name); }, 110);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) pad.addEventListener(type, stop);
    return pad;
  })), message);
  showBest();
  play.begin();
  frame = requestAnimationFrame(loop);
  self.toggle = toggle;
  self.stop = () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("keydown", keys);
    document.removeEventListener("visibilitychange", away);
    // Leaving in the middle still counts what was scored.
    if (!over && self.score) game.report(self.score);
  };
  return self;
}

// Calls go with Left, Right, Up or Down as soon as a finger has moved far enough, and again if it turns.
function swipes(canvas, go, tap) {
  let from, moved;
  canvas.addEventListener("pointerdown", event => { from = [event.clientX, event.clientY]; moved = false; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener("pointermove", event => {
    if (!from) return;
    const x = event.clientX - from[0], y = event.clientY - from[1];
    if (Math.max(Math.abs(x), Math.abs(y)) < 22) return;
    from = [event.clientX, event.clientY];
    moved = true;
    go(Math.abs(x) > Math.abs(y) ? x > 0 ? "Right" : "Left" : y > 0 ? "Down" : "Up");
  });
  canvas.addEventListener("pointerup", () => { if (from && !moved) tap(); from = null; });
  canvas.addEventListener("pointercancel", () => { from = null; });
}

const WAYS = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] };
export function snake(root, game) {
  const SIZE = 17, CELL = 20;
  let body, way, turns, food, wait;
  function feed() {
    const open = [];
    for (let x = 0; x < SIZE; x++) for (let y = 0; y < SIZE; y++) if (!body.some(part => part[0] === x && part[1] === y)) open.push([x, y]);
    food = open[random(open.length)];
  }
  const play = {
    begin() {
      body = [[8, 8], [7, 8], [6, 8]];
      way = "Right";
      turns = [];
      wait = 0;
      feed();
    },
    key(name) {
      if (!WAYS[name]) return board.toggle();
      // Two quick turns both count, and the snake can't turn back on itself.
      const before = WAYS[turns.at(-1) || way], next = WAYS[name];
      if (turns.length < 2 && before[0] + next[0] + before[1] + next[1] !== 0 && turns.at(-1) !== name && (turns.length || way !== name)) turns.push(name);
    },
    step(seconds) {
      wait += seconds;
      const pace = Math.max(.075, .15 - board.score * .002);
      if (wait < pace) return;
      wait -= pace;
      way = turns.shift() || way;
      const head = [body[0][0] + WAYS[way][0], body[0][1] + WAYS[way][1]];
      const eats = food && head[0] === food[0] && head[1] === food[1];
      const rest = eats ? body : body.slice(0, -1);
      if (head.some(at => at < 0 || at >= SIZE) || rest.some(part => part[0] === head[0] && part[1] === head[1])) {
        return board.end("The snake crashed. You ate " + board.score + ".");
      }
      body = [head, ...rest];
      if (!eats) return;
      board.add(1);
      feed();
      if (!food) board.end("You filled the whole board!");
    },
    draw(paper, look) {
      const dot = ([x, y], color, inset) => {
        paper.fillStyle = color;
        paper.beginPath();
        paper.roundRect(x * CELL + inset, y * CELL + inset, CELL - 2 * inset, CELL - 2 * inset, 6);
        paper.fill();
      };
      body.forEach((part, index) => dot(part, index ? look.accent : look.ink, index ? 1.5 : .5));
      if (food) dot(food, "#d9731a", 3);
    }
  };
  const board = stage(root, game, { width: SIZE * CELL, height: SIZE * CELL, label: "Snake", how: "Use the arrow keys, or swipe on the board. Eat, grow, and don’t hit the walls or yourself.", play });
  swipes(board.canvas, name => { if (!board.running) board.toggle(); play.key(name); }, () => { if (!board.running) board.toggle(); });
  return board.stop;
}

const SHAPES = [
  ["#2a9db0", ["....", "####", "....", "...."]], ["#d9a821", ["##", "##"]], ["#8a4fb5", [".#.", "###", "..."]], ["#3f9a4b", [".##", "##.", "..."]],
  ["#cc4437", ["##.", ".##", "..."]], ["#2f74c0", ["#..", "###", "..."]], ["#dd7a24", ["..#", "###", "..."]]
];
const turnShape = shape => shape.map((row, y) => row.map((cell, x) => shape[shape.length - 1 - x][y]));
export function blocks(root, game) {
  const WIDE = 10, HIGH = 20, CELL = 18, SIDE = 84;
  let grid, piece, next, bag, wait, lines;
  const draw7 = () => {
    if (!bag.length) bag = shuffle(SHAPES.map((shape, index) => index));
    const index = bag.pop();
    return { color: SHAPES[index][0], shape: SHAPES[index][1].map(row => [...row].map(cell => cell === "#")) };
  };
  const level = () => Math.floor(lines / 10) + 1;
  const fits = (shape, x, y) => shape.every((row, r) => row.every((cell, c) => !cell || (x + c >= 0 && x + c < WIDE && y + r < HIGH && !(grid[y + r]?.[x + c]))));
  function enter() {
    piece = { ...next, x: 0, y: 0 };
    piece.x = Math.floor((WIDE - piece.shape.length) / 2);
    piece.y = piece.shape.length === 4 ? -1 : 0;
    next = draw7();
    wait = 0;
    if (!fits(piece.shape, piece.x, piece.y)) board.end("The blocks reached the top. You cleared " + lines + (lines === 1 ? " line." : " lines."));
  }
  function land() {
    piece.shape.forEach((row, r) => row.forEach((cell, c) => { if (cell && piece.y + r >= 0) grid[piece.y + r][piece.x + c] = piece.color; }));
    const left = grid.filter(row => row.some(cell => !cell));
    const cleared = HIGH - left.length;
    if (cleared) {
      board.add([0, 100, 300, 500, 800][cleared] * level());
      lines += cleared;
      grid = [...Array.from({ length: cleared }, () => Array(WIDE).fill("")), ...left];
    }
    enter();
  }
  const drop = () => { if (fits(piece.shape, piece.x, piece.y + 1)) { piece.y++; return true; } return false; };
  const play = {
    pads: [["Left", "◀\uFE0E", "Left"], ["Up", "⟳", "Turn"], ["Right", "▶\uFE0E", "Right"], ["Down", "▼\uFE0E", "Down"], ["Space", "⤓", "Drop"]],
    begin() {
      grid = Array.from({ length: HIGH }, () => Array(WIDE).fill(""));
      bag = [];
      lines = 0;
      next = draw7();
      enter();
    },
    key(name) {
      if (name === "Left" || name === "Right") {
        const x = piece.x + (name === "Left" ? -1 : 1);
        if (fits(piece.shape, x, piece.y)) piece.x = x;
      } else if (name === "Up") {
        const shape = turnShape(piece.shape);
        // Beside a wall or another block, it moves over to make room.
        for (const [x, y] of [[0, 0], [-1, 0], [1, 0], [0, -1], [-2, 0], [2, 0]]) {
          if (!fits(shape, piece.x + x, piece.y + y)) continue;
          Object.assign(piece, { shape, x: piece.x + x, y: piece.y + y });
          break;
        }
      } else if (name === "Down") {
        if (drop()) { board.add(1); wait = 0; }
      } else {
        let far = 0;
        while (drop()) far++;
        board.add(far * 2);
        land();
      }
    },
    step(seconds) {
      wait += seconds;
      const pace = Math.max(.06, .8 * .82 ** (level() - 1));
      if (wait < pace) return;
      wait = 0;
      if (!drop()) land();
    },
    draw(paper, look) {
      const cell = (x, y, color, alpha = 1) => {
        paper.globalAlpha = alpha;
        paper.fillStyle = color;
        paper.beginPath();
        paper.roundRect(x + 1, y + 1, CELL - 2, CELL - 2, 3);
        paper.fill();
        paper.globalAlpha = 1;
      };
      paper.fillStyle = look.surface;
      paper.fillRect(WIDE * CELL, 0, SIDE, HIGH * CELL);
      grid.forEach((row, y) => row.forEach((color, x) => { if (color) cell(x * CELL, y * CELL, color); }));
      let ghost = piece.y;
      while (board?.running && fits(piece.shape, piece.x, ghost + 1)) ghost++;
      piece.shape.forEach((row, r) => row.forEach((filled, c) => {
        if (!filled) return;
        if (ghost !== piece.y) cell((piece.x + c) * CELL, (ghost + r) * CELL, piece.color, .25);
        cell((piece.x + c) * CELL, (piece.y + r) * CELL, piece.color);
      }));
      const left = WIDE * CELL + 8;
      paper.fillStyle = look.muted;
      paper.font = "600 13px system-ui, sans-serif";
      paper.fillText("Next", left, 20);
      paper.fillText("Level " + level(), left, 130);
      paper.fillText("Lines " + lines, left, 152);
      next.shape.forEach((row, r) => row.forEach((filled, c) => { if (filled) cell(left - 2 + c * CELL, 32 + r * CELL, next.color); }));
    }
  };
  let board;
  board = stage(root, game, { width: WIDE * CELL + SIDE, height: HIGH * CELL, label: "Falling Blocks", how: "Arrow keys move and turn. Space drops. Fill whole rows to clear them.", play });
  return board.stop;
}

const BRICKS = ["#cc4437", "#dd7a24", "#d9a821", "#3f9a4b", "#2f74c0", "#8a4fb5"];
export function bricks(root, game) {
  const W = 360, H = 420, PAD = 64, R = 6, ACROSS = 9, BW = W / ACROSS, BH = 18;
  let pad, balls, wall, lives, wave, held = 0, waiting;
  const speed = () => 230 + wave * 25;
  function serve() {
    waiting = .7;
    balls = [{ x: pad, y: H - 40, dx: .5 * (Math.random() < .5 ? -1 : 1), dy: -.866 }];
  }
  function build() {
    wall = [];
    for (let row = 0; row < Math.min(4 + wave, 8); row++) for (let column = 0; column < ACROSS; column++) {
      // Each new wall leaves different gaps.
      if (wave && (row * wave + column) % (wave % 3 + 3) === 0) continue;
      wall.push({ x: column * BW, y: 40 + row * BH, color: BRICKS[row % BRICKS.length] });
    }
  }
  const play = {
    begin() { pad = W / 2; lives = 3; wave = 0; held = 0; build(); serve(); },
    key(name) {
      if (name === "Space") return board.toggle();
      if (name === "Left" || name === "Right") held = name === "Left" ? -1 : 1;
    },
    step(seconds) {
      pad = Math.max(PAD / 2, Math.min(W - PAD / 2, pad + held * 420 * seconds));
      if (waiting > 0) {
        waiting -= seconds;
        balls[0].x = pad;
        return;
      }
      // Small steps, so a fast ball never jumps through a brick.
      const pieces = Math.ceil(speed() * seconds / 4);
      for (let i = 0; i < pieces; i++) for (const ball of balls) {
        const far = speed() * seconds / pieces;
        const oldX = ball.x;
        ball.x += ball.dx * far;
        ball.y += ball.dy * far;
        if (ball.x < R || ball.x > W - R) { ball.dx = Math.abs(ball.dx) * (ball.x < R ? 1 : -1); ball.x = Math.max(R, Math.min(W - R, ball.x)); }
        if (ball.y < R) ball.dy = Math.abs(ball.dy);
        if (ball.dy > 0 && ball.y > H - 26 - R && ball.y < H - 16 && Math.abs(ball.x - pad) < PAD / 2 + R) {
          const angle = (ball.x - pad) / (PAD / 2 + R) * 1.05;
          ball.dx = Math.sin(angle);
          ball.dy = -Math.cos(angle);
        }
        const hit = wall.findIndex(brick => ball.x > brick.x - R && ball.x < brick.x + BW + R && ball.y > brick.y - R && ball.y < brick.y + BH + R);
        if (hit >= 0) {
          const [brick] = wall.splice(hit, 1);
          if (oldX <= brick.x - R || oldX >= brick.x + BW + R) ball.dx *= -1;
          else ball.dy *= -1;
          board.add(10);
        }
      }
      balls = balls.filter(ball => ball.y < H + R);
      if (!wall.length) { wave++; build(); return serve(); }
      if (balls.length) return;
      if (--lives) return serve();
      board.end("Out of balls. You scored " + board.score.toLocaleString() + ".");
      balls = [];
    },
    draw(paper, look) {
      for (const { x, y, color } of wall) {
        paper.fillStyle = color;
        paper.beginPath();
        paper.roundRect(x + 1.5, y + 1.5, BW - 3, BH - 3, 3);
        paper.fill();
      }
      paper.fillStyle = look.accent;
      paper.beginPath();
      paper.roundRect(pad - PAD / 2, H - 26, PAD, 10, 5);
      paper.fill();
      paper.fillStyle = look.ink;
      for (const { x, y } of balls) { paper.beginPath(); paper.arc(x, y, R, 0, 7); paper.fill(); }
      for (let i = 0; i < lives; i++) { paper.beginPath(); paper.arc(14 + i * 17, 18, 5, 0, 7); paper.fill(); }
      paper.font = "600 13px system-ui, sans-serif";
      paper.textAlign = "right";
      paper.fillText("Wall " + (wave + 1), W - 10, 23);
      paper.textAlign = "left";
    }
  };
  const board = stage(root, game, { width: W, height: H, label: "Brick Breaker", how: "Move with the mouse, a finger or the arrow keys. You get three balls.", play });
  const release = event => { if (event.key === (held < 0 ? "ArrowLeft" : "ArrowRight")) held = 0; };
  document.addEventListener("keyup", release);
  board.canvas.addEventListener("pointerdown", () => { if (!board.running) board.toggle(); });
  board.canvas.addEventListener("pointermove", event => {
    if (!board.running) return;
    const box = board.canvas.getBoundingClientRect();
    pad = Math.max(PAD / 2, Math.min(W - PAD / 2, (event.clientX - box.left) / box.width * W));
  });
  return () => { document.removeEventListener("keyup", release); board.stop(); };
}

const TONES = [["Green", "#3f9a4b", 330], ["Red", "#cc4437", 262], ["Yellow", "#d9a821", 392], ["Blue", "#2f74c0", 523]];
export function echo(root, game) {
  const score = el("strong", { textContent: "0" }), best = el("strong");
  const message = el("p", { className: "message", role: "status", textContent: "Watch the colors light up, then repeat them." });
  const start = button("Start", begin, { className: "primary" });
  let order = [], at = 0, listening = false, sound, timers = [];
  const pads = TONES.map(([name, color], index) => button("", () => press(index), { "aria-label": name, style: "--piece:" + color, disabled: true }));
  const grid = el("div", { className: "echo", role: "group", "aria-label": "Colors" }, ...pads);
  root.append(el("div", { className: "scores" }, el("span", {}, "Score ", score), el("span", {}, "Best ", best), start), grid, message);
  const showBest = () => { best.textContent = game.best || 0; };
  const later = (act, wait) => { timers.push(setTimeout(act, wait)); };
  function light(index, length) {
    pads[index].classList.add("lit");
    later(() => pads[index].classList.remove("lit"), length);
    if (!sound) return;
    const tone = sound.createOscillator(), volume = sound.createGain();
    tone.frequency.value = TONES[index][2];
    tone.type = "triangle";
    volume.gain.setValueAtTime(.12, sound.currentTime);
    volume.gain.exponentialRampToValueAtTime(.001, sound.currentTime + length / 1000);
    tone.connect(volume).connect(sound.destination);
    tone.start();
    tone.stop(sound.currentTime + length / 1000);
  }
  const listen = on => { listening = on; for (const pad of pads) pad.disabled = !on; };
  function show() {
    listen(false);
    at = 0;
    order.push(random(4));
    message.textContent = "Watch…";
    const pace = Math.max(260, 620 - order.length * 25);
    order.forEach((index, turn) => later(() => light(index, pace * .7), 600 + turn * pace));
    later(() => { listen(true); message.textContent = "Your turn"; }, 600 + order.length * pace);
  }
  function begin() {
    timers.forEach(clearTimeout);
    timers = [];
    for (const pad of pads) pad.classList.remove("lit");
    try { sound ||= new AudioContext(); } catch { /* It works without sound. */ }
    order = [];
    score.textContent = 0;
    start.textContent = "Start again";
    show();
  }
  function press(index) {
    if (!listening) return;
    light(index, 220);
    if (order[at] !== index) {
      listen(false);
      message.textContent = "That was " + TONES[order[at]][0].toLowerCase() + ". You remembered " + (order.length - 1) + ".";
      if (order.length > 1) game.report(order.length - 1);
      showBest();
      return;
    }
    if (++at < order.length) return;
    score.textContent = order.length;
    show();
  }
  const keys = event => {
    const index = "1234".indexOf(event.key);
    if (index >= 0 && !event.target.closest("input, select")) press(index);
  };
  document.addEventListener("keydown", keys);
  showBest();
  return () => {
    timers.forEach(clearTimeout);
    document.removeEventListener("keydown", keys);
    if (order.length > 1) game.report(order.length - 1);
    sound?.close();
  };
}
