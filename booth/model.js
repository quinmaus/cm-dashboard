// What a booth can be set to, and how its links look.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

// Keep these the same as strip.js and dares.js in booth-pages/.
export const THEMES = ["classic", "disco", "birthday", "garden", "film", "comic", "space", "winter"];
export const LAYOUTS = ["four", "three", "grid", "postcard"];
export const FILTERS = ["none", "mono", "noir", "vintage", "sunset", "frost", "candy"];
export const PACKS = ["silly", "movies", "party", "acting"];
const COUNTDOWNS = [3, 5, 10];

const LETTERS = "abcdefghijklmnopqrstuvwxyz234567";
export const newKey = size => Array.from(crypto.getRandomValues(new Uint8Array(size)), value => LETTERS[value % 32]).join("");

// Every link holds the booth's id and a key. The iPad, the party wall and each strip have their own key,
// so a guest's link never opens the booth or anyone else's strip.
const CODE = /^([a-z2-7]{12})-([a-z2-7]{10}|[a-z2-7]{16})$/;
export function parse(code) {
  const [, id, key] = typeof code === "string" && CODE.exec(code.toLowerCase()) || [];
  if (!id) throw new Problem("This link isn’t right. Check it with the person who sent it.");
  return {id, key};
}
export const boothId = value => {
  if (typeof value !== "string" || !/^[a-z2-7]{12}$/.test(value)) throw new Problem("This booth isn’t available.");
  return value;
};
export const isStrip = value => typeof value === "string" && /^[a-z2-7]{16}$/.test(value);

function line(value, limit, name) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text.length > limit) throw new Problem(name + " can have up to " + limit + " letters.");
  return text;
}
function some(values, known) {
  return known.filter(value => Array.isArray(values) && values.includes(value));
}
function one(value, known, name) {
  if (!known.includes(value)) throw new Problem("Choose a " + name + ".");
  return value;
}

export function cleanBooth(value) {
  if (!value || typeof value !== "object") throw new Problem("Invalid request.");
  const title = line(value.title, 40, "The name");
  if (!title) throw new Problem("Give your booth a name.");
  const own = (Array.isArray(value.own) ? value.own : []).map(dare => line(dare, 80, "Each dare")).filter(Boolean);
  if (own.length > 30) throw new Problem("You can add up to 30 dares of your own.");
  const filters = some(value.filters, FILTERS);
  return {title, caption: line(value.caption, 60, "The second line"),
    theme: one(value.theme, THEMES, "theme"), layout: one(value.layout, LAYOUTS, "strip"),
    countdown: one(value.countdown, COUNTDOWNS, "countdown"),
    filters: filters.length ? filters : ["none"], packs: some(value.packs, PACKS), own,
    surprise: value.surprise === true, stickers: value.stickers === true, sound: value.sound === true, wall: value.wall === true};
}
