// What the owner's pages, the page for people in line and the big screen all use.
import qrcode from "./qrcode.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return node;
}
export const button = (text, onclick, props) => el("button", { type: "button", textContent: text, onclick, ...props });
export const plural = (count, word, many = word + "s") => count + " " + (count === 1 ? word : many);
export const joinLink = id => location.origin + "/?line=" + id;

// Rough on purpose, because nobody knows exactly how long a turn takes.
export function about(minutes) {
  if (minutes <= 2) return "a minute or two";
  if (minutes < 10) return "about " + minutes + " minutes";
  if (minutes < 60) return "about " + Math.round(minutes / 5) * 5 + " minutes";
  const hours = Math.round(minutes / 30) / 2;
  return "about " + (hours === 1 ? "an hour" : hours + " hours");
}

// Always dark on white, because many scanners can't read it the other way around.
export function codeFor(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount(), size = count + 8;
  let dark = "";
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) dark += `M${x + 4} ${y + 4}h1v1h-1z`;
  const box = el("div", { className: "serving-code", role: "img", "aria-label": "QR code to join the line" });
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${dark}"/></svg>`;
  return box;
}

// Browsers only allow sound after a tap, so wake() is called from one.
let audio;
export const sound = {
  wake() {
    try {
      audio ||= new AudioContext();
      return audio.resume();
    } catch { /* This browser has no sound. */ }
  },
  get ready() { return audio?.state === "running"; },
  chime(times = 1) {
    if (!sound.ready) return;
    for (let round = 0; round < times; round++) [659, 880].forEach((pitch, index) => {
      const start = audio.currentTime + round * 1.1 + index * .22;
      const tone = audio.createOscillator(), volume = audio.createGain();
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(.4, start + .02);
      volume.gain.exponentialRampToValueAtTime(.001, start + .7);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + .75);
    });
  }
};

// Keeps the screen on, since a phone that goes to sleep can't show that it's someone's turn.
let lock, wanted = false;
export async function stayAwake(on) {
  wanted = on;
  if (!on) {
    lock?.release().catch(() => {});
    lock = null;
  } else if (!document.hidden && (!lock || lock.released)) {
    try { lock = await navigator.wakeLock.request("screen"); } catch { /* Not available, or the battery is low. */ }
    if (!wanted) stayAwake(false);
  }
}
document.addEventListener("visibilitychange", () => { if (wanted) stayAwake(true); });

// Stays connected to a line. hello() gives the first message, show() gets each view, and state() hears
// "ready", "lost" while it reconnects, or "ended" with the reason.
export function connect(id, { hello, show, state }) {
  let socket, tries = 0, timer, answered = true, stopped = false, waiting = [];
  const settle = error => {
    for (const { reject } of waiting.splice(0)) reject(Error(error));
  };
  async function open() {
    clearTimeout(timer);
    if (stopped) return;
    const mine = socket = new WebSocket(window.CM_SERVING_API.replace(/^http/, "ws") + id);
    let ready = false;
    answered = true;
    mine.onopen = async () => {
      const first = await hello();
      if (mine.readyState === 1) mine.send(JSON.stringify(first));
    };
    mine.onmessage = ({ data }) => {
      answered = true;
      if (data === "pong") return;
      const message = JSON.parse(data);
      // Answers come back in the order things were asked.
      if (message.done) waiting.shift()?.resolve();
      else if (message.error) waiting.shift()?.reject(Error(message.error));
      else {
        if (!ready) {
          ready = true;
          tries = 0;
          state("ready");
        }
        show(Object.values(message)[0]);
      }
    };
    mine.onclose = ({ code, reason }) => {
      if (mine !== socket || stopped) return;
      settle("The connection was lost. Try again in a moment.");
      if (code === 4003 || code === 4004) {
        stopped = true;
        clearInterval(beat);
        return state("ended", reason);
      }
      state("lost");
      timer = setTimeout(open, Math.min(1000 * 2 ** tries++, 15000) * (.7 + Math.random() * .6));
    };
  }
  const check = () => {
    if (stopped || socket.readyState !== 1) return;
    // Phones can drop a connection without saying so.
    if (!answered) {
      const old = socket;
      settle("The connection was lost. Try again in a moment.");
      state("lost");
      open();
      return old.close();
    }
    answered = false;
    socket.send("ping");
  };
  const beat = setInterval(check, 20000);
  const back = () => {
    if (document.hidden || stopped) return;
    if (socket.readyState === 3) open();
    else if (socket.readyState === 1) {
      check();
      setTimeout(() => { if (!answered) check(); }, 3000);
    }
  };
  document.addEventListener("visibilitychange", back);
  addEventListener("online", back);
  open();
  return {
    // Resolves once the server has done it.
    ask: message => new Promise((resolve, reject) => {
      if (socket.readyState !== 1) return reject(Error("Not connected. Try again in a moment."));
      waiting.push({ resolve, reject });
      socket.send(JSON.stringify(message));
    }),
    tell(message) { if (socket.readyState === 1) socket.send(JSON.stringify(message)); },
    stop() {
      stopped = true;
      clearInterval(beat);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      removeEventListener("online", back);
      settle("Closed.");
      socket.close();
    }
  };
}
