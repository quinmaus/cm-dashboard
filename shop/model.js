// What a shop may contain, and how an order is checked against it. Prices are whole cents.
export const CONTACTS = ["required", "optional", "none"];
export const ORDER_LIMIT = 3000;
const ID = /^[a-z0-9]{6,12}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PRICE_LIMIT = 1000000;
const EACH_LIMIT = 100;
export const isUuid = value => typeof value === "string" && UUID.test(value);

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

function whole(value, low, high, name) {
  if (value === undefined || value === null || value === "") return undefined;
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new Problem("Use a whole number from " + low + " to " + high + " for " + name + ".");
  }
  return value;
}

function unique(items, seen) {
  for (const item of items) {
    if (!ID.test(item?.id) || seen.has(item.id)) throw new Problem("This shop couldn’t be read. Reload it and try again.");
    seen.add(item.id);
  }
  return items;
}

export function cleanShop(input) {
  const items = input?.items, times = input?.times ?? [];
  if (!Array.isArray(items) || !Array.isArray(times)) throw new Problem("This shop couldn’t be read. Reload it and try again.");
  if (items.length > 100) throw new Problem("A shop can have up to 100 items.");
  if (times.length > 40) throw new Problem("A shop can have up to 40 pick-up times.");
  if (!CONTACTS.includes(input.contact)) throw new Problem("Choose whether buyers leave a phone number or email.");
  if (input.closes && !Number.isFinite(Date.parse(input.closes))) throw new Problem("Choose a valid closing time.");
  // One set of ids for everything, because orders count what is left by id.
  const ids = new Set();
  const shop = {
    title: text(input.title, 120, "a name for the shop", true),
    about: text(input.about, 2000, "the description"),
    pickup: text(input.pickup, 500, "the pick-up details"),
    pay: text(input.pay, 300, "how to pay"),
    thanks: text(input.thanks, 500, "the message after ordering"),
    closes: input.closes ? new Date(input.closes).toISOString() : "",
    contact: input.contact,
    notes: input.notes === true,
    times: unique(times, ids).map(time => ({ id: time.id, text: text(time.text, 120, "each pick-up time", true),
      limit: whole(time.limit, 1, ORDER_LIMIT, "the orders at each pick-up time") })),
    items: unique(items, ids).map((item, index) => {
      const name = text(item.name, 120, "a name for item " + (index + 1), true);
      if (!Number.isInteger(item.price) || item.price < 0 || item.price > PRICE_LIMIT) {
        throw new Problem("Set a price from $0 to $10,000 for “" + name + "”.");
      }
      if (item.photo && !isUuid(item.photo)) throw new Problem("Choose the photo of “" + name + "” again.");
      const choices = item.choices ?? [];
      if (!Array.isArray(choices) || choices.length > 20) throw new Problem("An item can have up to 20 choices.");
      const result = { id: item.id, name, about: text(item.about, 500, "the description of “" + name + "”"), price: item.price,
        photo: item.photo || "", most: whole(item.most, 1, EACH_LIMIT, "the most per order of “" + name + "”"), hidden: item.hidden === true || undefined };
      if (choices.length) {
        result.choices = unique(choices, ids).map(choice => ({ id: choice.id, text: text(choice.text, 80, "each choice of “" + name + "”", true),
          stock: whole(choice.stock, 0, 100000, "how many you have of “" + name + "”") }));
        if (new Set(result.choices.map(choice => choice.text.toLowerCase())).size !== choices.length) {
          throw new Problem("Two choices of “" + name + "” are the same.");
        }
      } else result.stock = whole(item.stock, 0, 100000, "how many you have of “" + name + "”");
      return result;
    })
  };
  if (JSON.stringify(shop).length > 100000) throw new Problem("This shop is too long to save.");
  return shop;
}

// Everything that can be ordered: an item, or each choice of an item that has choices.
const products = shop => shop.items.filter(item => !item.hidden).flatMap(item => (item.choices || [item]).map(part =>
  ({ id: part.id, item, choice: item.choices ? part.text : "", stock: part.stock })));

const left = (limit, taken = 0) => limit === undefined ? undefined : Math.max(0, limit - taken);

// `taken` counts what current orders hold, by item, choice or pick-up time.
export function publicShop(shop, taken) {
  const { title, about, pickup, pay, closes, contact, notes } = shop;
  return { title, about, pickup, pay, closes, contact, notes,
    times: shop.times.map(({ id, text, limit }) => ({ id, text, left: left(limit, taken[id]) })),
    items: shop.items.filter(item => !item.hidden).map(({ id, name, about, price, photo, most, stock, choices }) => ({ id, name, about, price, photo,
      most: most || EACH_LIMIT, ...(choices ? { choices: choices.map(choice => ({ id: choice.id, text: choice.text, left: left(choice.stock, taken[choice.id]) })) }
        : { left: left(stock, taken[id]) }) })) };
}

const shortage = (name, count) => count ? "Only " + count + " left of " + name + "." : name + " just sold out.";
const label = product => product.item.name + (product.choice ? " (" + product.choice + ")" : "");

// Returns the order to keep, with the names and prices of this moment, so later changes to the shop don't change it.
export function cleanOrder(shop, input, taken) {
  if (!input || typeof input !== "object" || !input.counts || typeof input.counts !== "object") {
    throw new Problem("Your order couldn’t be read. Reload the page and try again.");
  }
  const fields = {};
  const field = (name, max, message) => {
    const value = typeof input[name] === "string" ? input[name].trim() : "";
    if (!value && message) fields[name] = message;
    else if (value.length > max) fields[name] = "Use up to " + max + " characters.";
    return value;
  };
  const order = { name: field("name", 80, "Add your name."),
    contact: shop.contact === "none" ? "" : field("contact", 200, shop.contact === "required" && "Add a phone number or email."),
    note: shop.notes ? field("note", 500) : "" };
  if (shop.times.length) {
    const time = shop.times.find(time => time.id === input.time);
    if (!time) fields.time = "Choose a pick-up time.";
    else if (left(time.limit, taken[time.id]) === 0) fields.time = "That time just filled up. Choose another.";
    else Object.assign(order, { timeId: time.id, time: time.text });
  }
  const available = new Map(products(shop).map(product => [product.id, product]));
  const perItem = {};
  order.lines = Object.entries(input.counts).filter(([, count]) => count !== 0).map(([id, count]) => {
    const product = available.get(id);
    if (!product) throw new Problem("An item in your order isn’t sold any more. Check your order.", { changed: true });
    const { item } = product, remaining = left(product.stock, taken[id]);
    if (!Number.isInteger(count) || count < 1) throw new Problem("Choose how many you want.");
    if (count > remaining) throw new Problem(shortage(label(product), remaining), { changed: true });
    perItem[item.id] = (perItem[item.id] || 0) + count;
    const most = item.most || EACH_LIMIT;
    if (perItem[item.id] > most) throw new Problem("You can order up to " + most + " of " + item.name + ".");
    return { id, name: item.name, choice: product.choice, price: item.price, count };
  });
  if (!order.lines.length) throw new Problem("Add something to your order first.");
  order.total = order.lines.reduce((sum, line) => sum + line.price * line.count, 0);
  if (Object.keys(fields).length) throw new Problem("Check the marked boxes.", { fields });
  if (input.total !== order.total) throw new Problem("A price changed while you were ordering. Check the new total.", { changed: true });
  return order;
}

// What an order takes up, as [id, count].
export const holds = order => [...order.lines.map(line => [line.id, line.count]), ...(order.timeId ? [[order.timeId, 1]] : [])];

// Why a canceled order can't come back, or nothing if it can. Things no longer sold don't stop it.
export function blocked(shop, order, taken) {
  const parts = new Map([...shop.items.flatMap(item => (item.choices || [item]).map(part =>
    [part.id, { limit: part.stock, name: item.name + (item.choices ? " (" + part.text + ")" : "") }])),
    ...shop.times.map(time => [time.id, { limit: time.limit, name: time.text }])]);
  for (const [id, count] of holds(order)) {
    const part = parts.get(id), remaining = left(part?.limit, taken[id]);
    if (count > remaining) return "There isn’t enough left for this order: " + part.name + ".";
  }
  return "";
}

// Photos arrive already made smaller by the browser. Only real JPEG files are kept.
export function cleanPhoto(value) {
  let bytes;
  try { bytes = Uint8Array.from(atob(value), letter => letter.charCodeAt(0)); }
  catch { throw new Problem("Choose the photo again."); }
  if (bytes.length > 300000) throw new Problem("This photo is too large. Choose another.");
  if (bytes.length < 100 || bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF) throw new Problem("Choose the photo again.");
  return bytes;
}
