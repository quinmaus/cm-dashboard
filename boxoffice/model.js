// What an event may contain, and how a request for tickets is checked against it.
export const COLORS = ["green", "blue", "purple", "pink", "red", "orange", "gray"];
export const TICKET_LIMIT = 2000;
const ID = /^[a-z0-9]{6,12}$/;
// No I, L, O or U, so a code can be read aloud and typed at the door.
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// An error the person can fix. Anything else is reported without details.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

export function text(value, max, name, required) {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new Problem("Add " + name + ".");
  if (result.length > max) throw new Problem("Use up to " + max + " characters for " + name + ".");
  return result;
}

function whole(value, low, high, name) {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new Problem("Use a whole number from " + low + " to " + high + " for " + name + ".");
  }
  return value;
}

// Times are kept as the clock at the event shows them, such as 2027-01-15T19:00, with the event's time zone.
function clock(value, name, required) {
  if (!value && !required) return "";
  const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? Date.parse(value + "Z") : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== value) throw new Problem("Choose " + name + ".");
  return value;
}

// The exact moment when a clock in the zone shows this time.
export function instant(value, zone) {
  const wall = Date.parse(value + "Z");
  const format = new Intl.DateTimeFormat("en", { timeZone: zone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const offset = time => {
    const part = Object.fromEntries(format.formatToParts(time).map(({ type, value }) => [type, value]));
    return Date.parse(part.year.padStart(4, "0") + "-" + part.month + "-" + part.day + "T" + part.hour + ":" + part.minute + "Z") - time;
  };
  return wall - offset(wall - offset(wall));
}

export function cleanEvent(input) {
  const unreadable = "This event couldn’t be read. Reload it and try again.";
  if (!input || typeof input !== "object" || !Array.isArray(input.types)) throw new Problem(unreadable);
  const event = {
    title: text(input.title, 120, "a name for the event", true),
    description: text(input.description, 2000, "the description"),
    place: text(input.place, 200, "the place"),
    notice: text(input.notice, 500, "the message for guests"),
    starts: clock(input.starts, "when the event starts", true),
    ends: clock(input.ends, "when the event ends"),
    closes: clock(input.closes, "when tickets stop"),
    zone: input.zone,
    limit: whole(input.limit, 1, TICKET_LIMIT, "the number of tickets"),
    each: whole(input.each, 1, 20, "tickets for each person"),
    askEmail: input.askEmail === true,
    color: COLORS.includes(input.color) ? input.color : COLORS[0],
    types: input.types.map(type => ({ id: type?.id, name: text(type?.name, 60, "a name for each kind of ticket", true),
      limit: type.limit === undefined || type.limit === null ? undefined : whole(type.limit, 1, TICKET_LIMIT, "each kind of ticket") }))
  };
  if (typeof event.zone !== "string" || event.zone.length > 60) throw new Problem(unreadable);
  try { instant(event.starts, event.zone); } catch { throw new Problem(unreadable); }
  if (event.ends && event.ends <= event.starts) throw new Problem("The event has to end after it starts.");
  if (!event.types.length || event.types.length > 10) throw new Problem("An event has 1 to 10 kinds of tickets.");
  if (!event.types.every(type => ID.test(type.id)) || new Set(event.types.map(type => type.id)).size !== event.types.length) throw new Problem(unreadable);
  if (new Set(event.types.map(type => type.name.toLowerCase())).size !== event.types.length) throw new Problem("Two kinds of tickets have the same name.");
  return event;
}

export function moments({ starts, ends, closes, zone }) {
  return { starts: instant(starts, zone), ends: ends ? instant(ends, zone) : undefined, closes: instant(closes || starts, zone) };
}

// `taken` counts the tickets in use of each kind.
export const total = taken => Object.values(taken).reduce((sum, count) => sum + count, 0);
export function left(event, taken) {
  const all = Math.max(0, event.limit - total(taken));
  return Object.fromEntries(event.types.map(type => [type.id, type.limit ? Math.min(all, Math.max(0, type.limit - (taken[type.id] || 0))) : all]));
}

export function publicEvent(event, taken) {
  const spots = left(event, taken);
  const { limit, types, ...shown } = event;
  return { ...shown, at: moments(event), left: Math.max(0, limit - total(taken)), types: types.map(({ id, name }) => ({ id, name, left: spots[id] })) };
}

// Returns the kind of each ticket to make.
export function cleanPicks(event, input, taken, most, limitMessage) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Problem("Choose your tickets.");
  const spots = left(event, taken);
  const picks = [];
  for (const [id, count] of Object.entries(input)) {
    if (count === 0) continue;
    const type = event.types.find(type => type.id === id);
    if (!type) throw new Problem("The kinds of tickets changed. Choose again.", { changed: true });
    if (!Number.isInteger(count) || count < 0) throw new Problem("Choose your tickets.");
    if (count > most) throw new Problem(limitMessage);
    if (count > spots[id]) {
      throw new Problem(spots[id] ? "Only " + spots[id] + " left of “" + type.name + "”." : "“" + type.name + "” just ran out.", { changed: true });
    }
    for (let index = 0; index < count; index++) picks.push(id);
  }
  if (!picks.length) throw new Problem("Choose at least one ticket.");
  if (picks.length > most) throw new Problem(limitMessage);
  const all = Math.max(0, event.limit - total(taken));
  if (picks.length > all) throw new Problem(all ? "Only " + all + (all === 1 ? " ticket is" : " tickets are") + " left." : "The last tickets were just taken.", { changed: true });
  return picks;
}

export function cleanEmail(value) {
  const email = text(value, 254, "your email address", true);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Problem("Enter an email address.");
  return email;
}

export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), value => LETTERS[value % 32]).join("");
// What someone typed or scanned, as a code. boxoffice-pages/door.js does the same without a connection.
export const readCode = value => typeof value === "string"
  ? value.slice(0, 200).toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0") : "";
