// What an album can be set to, how its links look, and how much Shared album may store.

// The most all albums together can hold. This is the one number to raise. Cloudflare's free plan has 5 GB of
// this storage for every CM Apps service together, so Shared album keeps to its share.
export const TOTAL_BYTES = 1000000000;
export const PERSON_BYTES = TOTAL_BYTES * .4;
export const ALBUM_LIMIT = 30;
export const PHOTO_LIMIT = 600;
// The most one guest can add to one album.
export const GUEST_LIMIT = 100;

export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

// Keep these the same as themes.js in albums-pages/.
export const THEMES = ["paper", "night", "confetti", "garden", "ocean", "sunset"];

const LETTERS = "abcdefghijklmnopqrstuvwxyz234567";
export const newKey = size => Array.from(crypto.getRandomValues(new Uint8Array(size)), value => LETTERS[value % 32]).join("");

// An album's link holds its id and a key, so it can be replaced without losing the album.
const CODE = /^([a-z2-7]{12})-([a-z2-7]{10})$/;
export function parse(code) {
  const [, id, key] = typeof code === "string" && CODE.exec(code.toLowerCase()) || [];
  if (!id) throw new Problem("This link isn’t right. Check it with the person who sent it.");
  return {id, key};
}
export const albumId = value => {
  if (typeof value !== "string" || !/^[a-z2-7]{12}$/.test(value)) throw new Problem("This album isn’t available.");
  return value;
};
// Photos and guests both use a long random key that the browser makes.
export const isKey = value => typeof value === "string" && /^[a-z2-7]{16}$/.test(value);
export function guestKey(value) {
  if (!isKey(value)) throw new Problem("Invalid request.");
  return value;
}

export function line(value, limit, name) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text.length > limit) throw new Problem(name + " can have up to " + limit + " letters.");
  return text;
}
export function cleanAlbum(value) {
  if (!value || typeof value !== "object") throw new Problem("Invalid request.");
  const title = line(value.title, 60, "The name");
  if (!title) throw new Problem("Give your album a name.");
  if (!THEMES.includes(value.theme)) throw new Problem("Choose a look.");
  return {title, date: line(value.date, 60, "The date"), note: line(value.note, 300, "The welcome note"),
    theme: value.theme, approve: value.approve === true};
}
export function cleanPhoto(value) {
  const side = name => {
    const size = Number(value[name]);
    if (!Number.isInteger(size) || size < 1 || size > 5000) throw new Problem("Invalid request.");
    return size;
  };
  const taken = Number(value.taken);
  return {width: side("width"), height: side("height"),
    // A camera with the wrong date would put its photos far from the event, so those use the time they were added.
    taken: taken > Date.UTC(1990, 0) && taken < Date.now() + 86400000 ? Math.round(taken) : Date.now()};
}
