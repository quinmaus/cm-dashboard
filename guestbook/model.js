// What a book and a guest's page may contain.
export const COVERS = ["forest", "blush", "midnight", "confetti", "garden", "linen", "winter", "sunset"];
export const KINDS = ["note", "drawing", "voice"];
export const SOUNDS = ["audio/mp4", "audio/webm", "audio/ogg"];
export const SECONDS = [30, 60, 120];
export const INKS = 10; // Ink colors by position, in guestbook-pages/book.js.
export const PAPER = [1000, 750]; // The size of a drawing, in its own units.
const NUMBERS = 60000;
const SOUND_BYTES = 3000000;

// An error the person can fix. Anything else is reported without details.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

function text(value, max, name, required) {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new Problem("Add " + name + ".");
  if (result.length > max) throw new Problem("Use up to " + max + " characters for " + name + ".");
  return result;
}
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

export function cleanBook(input) {
  if (!input || !Array.isArray(input.kinds) || !Array.isArray(input.prompts)) throw new Problem("This book couldn’t be read. Reload it and try again.");
  if (!COVERS.includes(input.cover)) throw new Problem("Choose a cover.");
  const kinds = KINDS.filter(kind => input.kinds.includes(kind));
  if (!kinds.length) throw new Problem("Let guests do at least one thing: write, draw or record.");
  if (!SECONDS.includes(input.seconds)) throw new Problem("Choose how long voice messages can be.");
  const prompts = input.prompts.map(prompt => text(prompt, 160, "each question")).filter(Boolean);
  if (prompts.length > 8) throw new Problem("A book can have up to 8 questions.");
  return {
    title: text(input.title, 80, "a title", true), date: text(input.date, 60, "the line under the title"),
    welcome: text(input.welcome, 200, "the welcome line"), cover: input.cover, kinds, prompts, seconds: input.seconds, read: input.read === true
  };
}

const damaged = () => new Problem("This page couldn’t be read. Try again.");

// Strokes are {c: ink, w: width, p: [x, y, x, y…]}. An ink of -1 is the eraser.
function cleanStrokes(strokes) {
  if (!Array.isArray(strokes) || !strokes.length) throw new Problem("Draw something first.");
  let numbers = 0;
  return strokes.map(stroke => {
    const { c, w, p } = stroke || {};
    if (!whole(c, -1, INKS - 1) || !whole(w, 1, 120) || !Array.isArray(p) || p.length < 2 || p.length % 2) throw damaged();
    if ((numbers += p.length + 4) > NUMBERS) throw new Problem("This drawing is too big to save.");
    if (!p.every((value, index) => whole(value, 0, PAPER[index % 2]))) throw damaged();
    return { c, w, p };
  });
}

// Returns the page to keep, with its sound apart from it.
export function cleanPage(book, input) {
  if (!input || !KINDS.includes(input.kind)) throw damaged();
  // A guest may have started before the owner changed what the book takes, so any kind is still kept.
  const page = { kind: input.kind, name: text(input.name, 60, "your name"), prompt: text(input.prompt, 160, "the question") };
  if (page.prompt && !book.prompts.includes(page.prompt)) page.prompt = "";
  if (page.kind === "drawing") return { page: { ...page, strokes: cleanStrokes(input.strokes) } };
  if (page.kind === "note") {
    if (!whole(input.ink, 0, INKS - 1)) throw damaged();
    return { page: { ...page, text: text(input.text, 1000, "your note", true), ink: input.ink } };
  }
  const { type, seconds, peaks, data } = input;
  if (!SOUNDS.includes(type) || !whole(seconds, 1, Math.max(...SECONDS) + 2) || typeof data !== "string") throw damaged();
  if (!Array.isArray(peaks) || peaks.length > 60 || !peaks.every(peak => whole(peak, 0, 100))) throw damaged();
  if (data.length > SOUND_BYTES / 3 * 4 + 4) throw new Problem("This voice message is too long to save.");
  let sound;
  try { sound = Uint8Array.from(atob(data), letter => letter.charCodeAt(0)); } catch { throw damaged(); }
  if (!sound.length) throw new Problem("Record something first.");
  return { page: { ...page, type, seconds, peaks }, sound };
}
