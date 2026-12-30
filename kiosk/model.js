// What a kiosk may contain, and how a visitor's sign-in is checked against it.
export const COLORS = ["green", "blue", "purple", "pink", "red", "orange", "gray"];
const ID = /^[a-z0-9]{6,12}$/;
// The only addresses that a kiosk can show. kiosk-pages/index.html blocks every other one too.
const LINKS = {
  form: { pattern: /^https:\/\/forms\.charlesmaus\.com\/\?form=[a-f0-9-]{36}$/, problem: "Use the link that Forms gives you under Share, such as https://forms.charlesmaus.com/?form=…" },
  site: { pattern: /^https:\/\/pages\.charlesmaus\.com\/[a-z0-9][a-z0-9-]*$/, problem: "Use the address of a page made in Sites, such as https://pages.charlesmaus.com/my-page" }
};

// An error the person can fix. Anything else is reported without details.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

export function text(value, max, name, required) {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new Problem("Add " + name + ".");
  if (result.length > max) throw new Problem("Use up to " + max.toLocaleString("en-US") + " characters for " + name + ".");
  return result;
}

const unreadable = "This kiosk couldn’t be read. Reload it and try again.";
function unique(items) {
  if (!items.every(item => ID.test(item.id)) || new Set(items.map(item => item.id)).size !== items.length) throw new Problem(unreadable);
}

function cleanQuestion(input) {
  const label = text(input?.label, 150, "the words for each question", true);
  const kind = ["text", "choice", "email", "phone", "agree"].includes(input.kind) ? input.kind : "text";
  const question = { id: input.id, label, kind, required: input.required === true };
  if (kind === "agree") question.text = text(input.text, 3000, "the text to agree to");
  if (kind === "choice") {
    question.options = (Array.isArray(input.options) ? input.options : []).map(option => text(option, 80, "each choice")).filter(Boolean);
    if (question.options.length < 2 || question.options.length > 30) throw new Problem("“" + label + "” needs 2 to 30 choices.");
    if (new Set(question.options).size !== question.options.length) throw new Problem("“" + label + "” has the same choice twice.");
  }
  return question;
}

function cleanPage(input) {
  const page = { id: input?.id, kind: input?.kind };
  if (page.kind === "desk") {
    if (!Array.isArray(input.questions) || input.questions.length > 10) throw new Problem("Ask up to 10 questions.");
    page.out = input.out === true;
    page.thanks = text(input.thanks, 300, "the message after signing in");
    page.questions = input.questions.map(cleanQuestion);
    unique(page.questions);
    return page;
  }
  page.name = text(input?.name, 40, "a name for each page", true);
  // The inventory station has no settings of its own. Its items are in Home Inventory and its people in Checkout.
  if (page.kind === "station") return page;
  if (page.kind === "notice") page.text = text(input.text, 5000, "the words on “" + page.name + "”", true);
  else if (Object.hasOwn(LINKS, page.kind)) {
    page.url = text(input.url, 300, "a link for “" + page.name + "”", true).replace(/\/$/, "");
    if (!LINKS[page.kind].pattern.test(page.url)) throw new Problem("Check the link for “" + page.name + "”. " + LINKS[page.kind].problem);
  } else throw new Problem(unreadable);
  return page;
}

export function cleanKiosk(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.pages)) throw new Problem(unreadable);
  const kiosk = {
    title: text(input.title, 80, "a name for the kiosk", true),
    welcome: text(input.welcome, 300, "the welcome message"),
    color: COLORS.includes(input.color) ? input.color : COLORS[0],
    idle: [30, 60, 120, 300].includes(input.idle) ? input.idle : 60,
    keep: [7, 30, 90, 365].includes(input.keep) ? input.keep : 90,
    pin: typeof input.pin === "string" ? input.pin.trim() : "",
    pages: input.pages.map(cleanPage)
  };
  if (!/^\d{4,8}$/.test(kiosk.pin)) throw new Problem("Use 4 to 8 digits for the staff PIN.");
  if (!kiosk.pages.length) throw new Problem("Add at least one page.");
  if (kiosk.pages.length > 8) throw new Problem("A kiosk has up to 8 pages.");
  if (kiosk.pages.filter(page => page.kind === "desk").length > 1) throw new Problem("A kiosk has one sign-in desk.");
  if (kiosk.pages.filter(page => page.kind === "station").length > 1) throw new Problem("A kiosk has one inventory station.");
  unique(kiosk.pages);
  return kiosk;
}

// What the device gets. The PIN is only ever checked here.
export function publicKiosk({ title, welcome, color, idle, pages }) {
  return { title, welcome, color, idle, pages };
}

// Returns the answers as [question, answer] pairs, so changing a question later leaves old visits readable.
// `late` is for a sign-in that waited for a connection: the visitor has left, so nothing is refused.
export function cleanAnswers({ questions }, input, late) {
  const given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const answers = [];
  for (const { id, label, kind, required, options } of questions) {
    const value = Object.hasOwn(given, id) ? given[id] : undefined;
    if (kind === "agree") {
      if (value !== true && required && !late) throw new Problem("Check “" + label + "” to go on.", { question: id });
      answers.push([label, value === true ? "Yes" : "No"]);
      continue;
    }
    const answer = typeof value === "string" ? value.trim().slice(0, 300) : "";
    if (!late) {
      if (!answer && required) throw new Problem("Answer “" + label + "”.", { question: id });
      if (answer && kind === "choice" && !options.includes(answer)) throw new Problem("The choices changed. Choose again.", { question: id, changed: true });
      if (answer && kind === "email" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(answer)) throw new Problem("Check the email address.", { question: id });
      if (answer && kind === "phone" && answer.replace(/\D/g, "").length < 7) throw new Problem("Check the phone number.", { question: id });
    }
    if (answer) answers.push([label, answer]);
  }
  return answers;
}

// Lets someone sign out without matching capitals, accents, spaces or punctuation.
export const foldName = name => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || name.trim().toLowerCase();
