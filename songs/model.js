// The rules for events and songs, with nothing about storage or the network.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

export const text = (value, limit) => typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, limit).trim() : "";

const oneOf = (value, choices) => {
  if (!choices.includes(value)) throw new Problem("Invalid request.");
  return value;
};

export function cleanEvent(input) {
  if (!input || typeof input !== "object") throw new Problem("Invalid request.");
  const name = text(input.name, 80);
  if (!name) throw new Problem("Give the event a name.");
  return {name, message: text(input.message, 300), limit: oneOf(input.limit, [0, 1, 2, 3, 5, 10]),
    names: oneOf(input.names, ["off", "optional", "required"]), notes: input.notes === true, approve: input.approve === true, vote: input.vote !== false};
}

export function cleanSong(input) {
  const title = text(input?.title, 100), artist = text(input?.artist, 100);
  if (!title) throw new Problem("Enter the name of the song.");
  return {title, artist};
}

// Two ways of typing the same song compare as equal: capitals, accents, punctuation and guest singers don't count.
const plain = value => {
  const words = value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[([](feat|ft|featuring|with)\b[^)\]]*[)\]]/g, " ").replace(/\s(feat|ft|featuring)\b.*$/, " ")
    .replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^the /, "");
  return words || value.trim().toLowerCase();
};

// The song already on the list that this one means, if any. When either has no artist, the title is enough.
export function same(songs, {title, artist}) {
  const wanted = plain(title), by = artist && plain(artist);
  return songs.filter(song => plain(song.title) === wanted && (!by || !song.artist || plain(song.artist) === by))
    .sort((a, b) => Boolean(b.artist) - Boolean(a.artist) || b.votes - a.votes)[0];
}
