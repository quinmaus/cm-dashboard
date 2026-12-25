// What a form may contain, and how an answer is checked against it.
export const TYPES = ["short", "long", "choice", "checks", "dropdown", "rating", "number", "date", "email"];
export const KINDS = ["survey", "signup", "quiz"];
const PICKS = ["choice", "checks", "dropdown"];
const picks = question => PICKS.includes(question.type);
const ID = /^[a-z0-9]{6,12}$/;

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

function unique(items) {
  if (!items.every(item => ID.test(item?.id)) || new Set(items.map(item => item.id)).size !== items.length) {
    throw new Problem("This form couldn’t be read. Reload it and try again.");
  }
  return items;
}

export function cleanForm(input) {
  const questions = input?.questions;
  if (!input || !Array.isArray(questions)) throw new Problem("This form couldn’t be read. Reload it and try again.");
  if (questions.length > 60) throw new Problem("A form can have up to 60 questions.");
  if (!KINDS.includes(input.kind)) throw new Problem("Choose what kind of form this is.");
  if (input.closes && !Number.isFinite(Date.parse(input.closes))) throw new Problem("Choose a valid closing time.");
  const form = {
    kind: input.kind,
    title: text(input.title, 120, "a title", true),
    description: text(input.description, 2000, "the description"),
    thanks: text(input.thanks, 500, "the message after sending"),
    closes: input.closes ? new Date(input.closes).toISOString() : "",
    limit: whole(input.limit, 1, 5000, "the answer limit"),
    once: input.once === true,
    edit: input.edit === true && input.kind !== "quiz",
    showScore: input.showScore === true,
    showAnswers: input.showAnswers === true,
    questions: unique(questions).map((question, index) => {
      const name = "question " + (index + 1);
      if (!TYPES.includes(question.type)) throw new Problem("Choose a type for " + name + ".");
      const result = { id: question.id, type: question.type, title: text(question.title, 300, "the text of " + name, true),
        help: text(question.help, 500, "the help text of " + name), required: question.required === true };
      if (input.kind === "quiz") result.points = whole(question.points, 0, 100, "the points of " + name) ?? 1;
      if (picks(question)) {
        const options = question.options;
        if (!Array.isArray(options) || !options.length) throw new Problem("Add a choice to " + name + ".");
        if (options.length > 60) throw new Problem("A question can have up to 60 choices.");
        result.options = unique(options).map(option => ({ id: option.id, text: text(option.text, 200, "the text of each choice in " + name, true),
          spots: whole(option.spots, 1, 5000, "the spots in " + name), correct: option.correct === true || undefined }));
        const texts = result.options.map(option => option.text.toLowerCase());
        if (new Set(texts).size !== texts.length) throw new Problem("Two choices in " + name + " are the same.");
      } else if (question.type === "rating") {
        result.scale = whole(question.scale, 3, 10, "the rating in " + name) ?? 5;
        result.low = text(question.low, 40, "the rating labels");
        result.high = text(question.high, 40, "the rating labels");
      } else if (["short", "number"].includes(question.type)) {
        const accept = question.accept ?? [];
        if (!Array.isArray(accept) || accept.length > 20) throw new Problem("Use up to 20 correct answers for " + name + ".");
        result.accept = accept.map(value => text(value, 200, "each correct answer")).filter(Boolean);
      }
      return result;
    })
  };
  if (JSON.stringify(form).length > 100000) throw new Problem("This form is too long to save.");
  return form;
}

// Leaves out the correct answers. `taken` counts the people who picked each choice.
export function publicForm(form, taken = {}) {
  return { kind: form.kind, title: form.title, description: form.description, once: form.once, edit: form.edit, closes: form.closes,
    questions: form.questions.map(({ accept, options, points, ...question }) => ({ ...question,
      ...(form.kind === "quiz" && { points }),
      ...(options && { options: options.map(({ id, text, spots }) => ({ id, text,
        ...(form.kind === "signup" && spots && { left: Math.max(0, spots - (taken[id] || 0)) }) })) }) })) };
}

export const chosen = (form, answers) => form.questions.filter(picks).flatMap(question => [answers[question.id] ?? []].flat());

// Returns the answers to keep. `taken` leaves out this person's own earlier picks.
export function cleanAnswers(form, input, taken) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Problem("Your answers couldn’t be read. Reload the page and try again.");
  const answers = {};
  const fields = {};
  for (const question of form.questions) {
    const { id, type } = question;
    let value = Object.hasOwn(input, id) ? input[id] : undefined;
    let wrong = "";
    if (typeof value === "string") value = value.trim();
    if (value === undefined || value === null || value === "" || Array.isArray(value) && !value.length) {
      if (question.required) fields[id] = "Answer this question.";
      continue;
    }
    if (picks(question)) {
      const list = type === "checks" ? value : [value];
      const options = Array.isArray(list) && new Set(list).size === list.length &&
        list.map(pick => question.options.find(option => option.id === pick));
      if (!options || options.includes(undefined)) wrong = "This question changed. Choose again.";
      else if (form.kind === "signup") {
        const full = options.find(option => option.spots && (taken[option.id] || 0) >= option.spots);
        if (full) wrong = "“" + full.text + "” just filled up. Choose another.";
      }
    } else if (type === "rating") {
      if (!Number.isInteger(value) || value < 1 || value > question.scale) wrong = "Choose a rating.";
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) wrong = "Enter a number.";
    } else if (typeof value !== "string") wrong = "Answer this question.";
    else if (type === "date") {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : NaN;
      if (!(day.getTime?.() > -1e14) || day.toISOString().slice(0, 10) !== value) wrong = "Choose a date.";
    } else if (type === "email") {
      if (value.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) wrong = "Enter an email address.";
    } else {
      const max = type === "long" ? 2000 : 300;
      if (value.length > max) wrong = "Use up to " + max + " characters.";
    }
    if (wrong) fields[id] = wrong;
    else answers[id] = value;
  }
  if (Object.keys(fields).length) throw new Problem("Check the marked questions.", { fields });
  if (!Object.keys(answers).length) throw new Problem("Answer at least one question.");
  return answers;
}

const plain = value => String(value).trim().toLowerCase().replace(/\s+/g, " ");

function correct(question, value) {
  if (question.options) {
    const right = question.options.filter(option => option.correct).map(option => option.id);
    if (!right.length) return undefined;
    const given = [value ?? []].flat();
    // A question with one answer can have several right ones. Checkboxes need all of them.
    return question.type === "checks" ? given.length === right.length && given.every(id => right.includes(id)) : right.includes(value);
  }
  if (!question.accept?.length) return undefined;
  return value !== undefined && question.accept.some(answer => question.type === "number" ? Number(answer) === value : plain(answer) === plain(value));
}

// Only questions with a correct answer count.
export function grade(form, answers) {
  if (form.kind !== "quiz") return undefined;
  const marks = {};
  let points = 0, total = 0;
  for (const question of form.questions) {
    const right = correct(question, answers[question.id]);
    if (right === undefined) continue;
    marks[question.id] = right;
    total += question.points;
    if (right) points += question.points;
  }
  return { points, total, marks };
}

export function answerKey(form) {
  return Object.fromEntries(form.questions.map(question => [question.id, question.options
    ? question.options.filter(option => option.correct).map(option => option.text) : question.accept || []]).filter(([, list]) => list.length));
}

// Questions and choices that people answered before they were removed keep their names in the results.
export function retire(before, after, retired = { questions: [], options: {} }) {
  const kept = new Map(after.questions.map(question => [question.id, question]));
  const questions = [...retired.questions, ...before.questions].filter((question, index, all) =>
    !kept.has(question.id) && all.findIndex(other => other.id === question.id) === index);
  const options = { ...retired.options };
  for (const question of before.questions) {
    const now = kept.get(question.id);
    if (!now) continue;
    for (const option of question.options || []) if (!now.options?.some(other => other.id === option.id)) options[option.id] = option.text;
  }
  return { questions, options };
}
