// Citation styles for the Citations app and CM Document. Everything here returns
// runs, a list of {text, italic}, so each app can draw them its own way.
//
// A source is {id, type, title, authors, editors, date, container, publisher, edition,
// volume, issue, pages, number, url, doi, isbn, accessed, language}. People are
// {family, given} or {literal} for a group. Dates are YYYY, YYYY-MM or YYYY-MM-DD.

export const styles = {
  apa: { name: "APA", edition: "7", heading: "References" },
  mla: { name: "MLA", edition: "9", heading: "Works Cited" },
  chicago: { name: "Chicago", edition: "18 (author-date)", heading: "References" }
};

// The fields each type uses, with the label people see.
const common = { url: "Web link" };
export const types = {
  website: { name: "Website", fields: { container: "Website name", publisher: "Publisher, if different", ...common, accessed: "Date you visited" } },
  journal: { name: "Journal article", fields: { container: "Journal", volume: "Volume", issue: "Issue", pages: "Pages", doi: "DOI", ...common } },
  book: { name: "Book", fields: { publisher: "Publisher", edition: "Edition", editors: "Editors", isbn: "ISBN", doi: "DOI", ...common } },
  chapter: { name: "Book chapter", fields: { container: "Book title", editors: "Editors", publisher: "Publisher", edition: "Edition", pages: "Pages", isbn: "ISBN", doi: "DOI", ...common } },
  news: { name: "News or magazine article", fields: { container: "Newspaper or magazine", pages: "Pages", ...common } },
  video: { name: "Video", fields: { container: "Site or channel, such as YouTube", ...common } },
  report: { name: "Report", fields: { publisher: "Organization", number: "Report number", doi: "DOI", ...common } },
  thesis: { name: "Thesis or dissertation", fields: { number: "Kind, such as PhD dissertation", publisher: "University", ...common } }
};

const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortMonths = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
const smallWords = new Set("a an and as at but by for from in into nor of off on or over per so the to up via vs with yet".split(" "));

export function dateParts(value) {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value || "");
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  return { year, month: month >= 1 && month <= 12 ? month : 0, day: month && day >= 1 && day <= 31 ? day : 0 };
}

// ---- People ----

const clean = value => (value || "").trim();
export const people = list => (list || []).map(person => person.literal !== undefined
  ? { literal: clean(person.literal) } : { family: clean(person.family), given: clean(person.given) })
  .filter(person => person.literal || person.family || person.given)
  .map(person => person.literal || person.family ? person : { literal: person.given });
const lastName = person => person.literal || person.family;
const initials = given => given.split(/\s+/).filter(Boolean)
  .map(part => part.split("-").filter(Boolean).map(piece => piece[0].toUpperCase() + ".").join("-")).join(" ");
const inverted = person => person.literal || [person.family, person.given].filter(Boolean).join(", ");
const natural = person => person.literal || [person.given, person.family].filter(Boolean).join(" ");
const apaName = person => person.literal || [person.family, initials(person.given)].filter(Boolean).join(", ");
const apaEditor = person => person.literal || [initials(person.given), person.family].filter(Boolean).join(" ");

function join(list, word, serial = true) {
  if (list.length < 2) return list.join("");
  return list.slice(0, -1).join(", ") + (serial && list.length > 2 ? "," : "") + " " + word + " " + list.at(-1);
}

function apaPeople(list) {
  const names = list.map(apaName);
  if (names.length > 20) return names.slice(0, 19).join(", ") + ", . . . " + names.at(-1);
  // APA keeps the comma before & even with two people, except between two groups.
  if (names.length === 2 && list.every(person => person.literal)) return names.join(" & ");
  return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + ", & " + names.at(-1);
}

function mlaPeople(list) {
  if (list.length > 2) return inverted(list[0]) + ", et al.";
  return list.length === 2 ? inverted(list[0]) + ", and " + natural(list[1]) : list.map(inverted).join("");
}

function chicagoPeople(list) {
  const shown = list.length > 6 ? list.slice(0, 3) : list;
  const names = shown.map((person, index) => index ? natural(person) : inverted(person));
  if (list.length > 6) return names.join(", ") + ", et al.";
  return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + ", and " + names.at(-1);
}

// ---- Text ----

const run = (text, italic = false) => ({ text, italic });
const plain = runs => runs.map(({ text }) => text).join("");

// Joins pieces that touch and share a look, and drops empty ones.
function tidy(runs) {
  const result = [];
  for (const { text, italic } of runs) {
    if (!text) continue;
    const last = result.at(-1);
    if (last && last.italic === italic) last.text += text;
    else result.push({ text, italic });
  }
  return result;
}

const list = (parts, separator) => parts.filter(part => part && plain(part)).flatMap((part, index) => index ? [run(separator), ...part] : part);
const comma = parts => list(parts, ", ");

// Ends each piece with a period, unless it already ends with one or with ? or !, even inside a closing quote.
function sentences(parts) {
  return tidy(parts.filter(part => part && plain(part)).flatMap((part, index) => {
    const ended = /[.?!][”’)]?$/.test(plain(part)) && !/\)$/.test(plain(part));
    return [...(index ? [run(" ")] : []), ...part, ...(ended ? [] : [run(".")])];
  }));
}

// MLA and Chicago capitalize titles. This only ever raises letters, so names and acronyms keep theirs.
function titleCase(source, text) {
  if (source.language && !/^en/i.test(source.language)) return text;
  const words = text.split(/(\s+)/);
  const last = words.length - 1;
  return words.map((word, index) => {
    const bare = word.replace(/[^\p{L}\p{N}'’-]/gu, "").toLowerCase();
    const starts = !index || /[:.?!—–]["”’)]*$/.test(words[index - 2] || "");
    if (!bare || word !== word.toLowerCase() || /[/@]|\w\.\w/.test(word)) return word;
    if (!starts && index !== last && smallWords.has(bare)) return word;
    return word.replace(/\p{L}/u, letter => letter.toUpperCase());
  }).join("");
}

// A title in quotation marks. Quotes inside it become single, and end punctuation goes inside.
function quoted(text, end = "") {
  const inside = text.replace(/[“"]([^”"]*)[”"]/g, "‘$1’");
  return run("“" + inside + (/[.?!]$/.test(inside) ? "" : end) + "”");
}

const pageRange = value => clean(value).replace(/^pp?\.?\s*/i, "").replace(/\s*(?:--?|–|—)\s*/g, "–");
const pageLabel = pages => (/[–,]/.test(pages) ? "pp. " : "p. ") + pages;

function ordinal(value) {
  const text = clean(value).replace(/\.$/, "");
  const number = /^(\d+)(?:st|nd|rd|th)?(?:\s*(?:ed|edition))?$/i.exec(text)?.[1];
  if (number === "1") return "";
  if (!number) return text && (/\b(ed|edition)$/i.test(text) ? text.replace(/\bedition$/i, "ed") + "." : text + " ed.");
  const tail = /1[123]$/.test(number) ? "th" : { 1: "st", 2: "nd", 3: "rd" }[number.at(-1)] || "th";
  return number + tail + " ed.";
}

export function doiOf(value) {
  return /\b(10\.\d{4,9}\/[^\s"<>]+)/i.exec(clean(value))?.[1].replace(/[.,;)]+$/, "") || "";
}

// The DOI if there is one, otherwise the link.
function linkOf(source) {
  const doi = doiOf(source.doi);
  return doi ? "https://doi.org/" + doi : /^https?:\/\//i.test(clean(source.url)) ? clean(source.url) : "";
}
const bareLink = source => linkOf(source).replace(/^https?:\/\/(?!doi\.org)/i, "");

// Only the fields that belong to the source's type count. Others can remain from before its type changed.
function read(source) {
  const fields = types[source.type]?.fields || types.website.fields;
  const result = { ...source, type: types[source.type] ? source.type : "website", title: clean(source.title) || "Untitled", authors: people(source.authors) };
  for (const name of ["container", "publisher", "edition", "volume", "issue", "pages", "number", "url", "doi", "accessed"]) {
    result[name] = Object.hasOwn(fields, name) ? clean(source[name]) : "";
  }
  result.editors = Object.hasOwn(fields, "editors") ? people(source.editors) : [];
  result.pages = pageRange(result.pages);
  result.date = dateParts(clean(source.date));
  result.accessed = dateParts(result.accessed);
  // An edited book with no author is listed under its editors.
  result.edited = result.type === "book" && !result.authors.length && result.editors.length > 0;
  result.lead = result.edited ? result.editors : result.authors;
  const same = result.lead.length === 1 && lastName(result.lead[0]).toLowerCase();
  if (same && result.publisher.toLowerCase() === same) result.publisher = "";
  if (same && result.type === "website" && result.container.toLowerCase() === same) result.sameSite = true;
  if (result.publisher.toLowerCase() === result.container.toLowerCase()) result.publisher = "";
  return result;
}

const whole = type => ["book", "report", "thesis"].includes(type);
const dated = type => ["website", "news", "video"].includes(type);

// ---- Bibliography entries ----

function apaEntry(source, letter) {
  const { type, date } = source;
  const day = date && dated(type) && date.month
    ? ", " + months[date.month - 1] + (date.day ? " " + date.day : "") : "";
  const year = run("(" + (date ? date.year + letter + day : "n.d." + (letter && "-" + letter)) + ")");
  const authors = apaPeople(source.lead) + (source.edited ? (source.lead.length > 1 ? " (Eds.)" : " (Ed.)") : "");
  const edition = ordinal(source.edition);
  const italicTitle = whole(type) || type === "website" || type === "video";
  const title = [run(source.title, italicTitle)];
  const detail = {
    book: edition, report: source.number && (/^\d/.test(source.number) ? "Report No. " : "") + source.number
  }[type];
  if (detail) title.push(run(" (" + detail + ")"));
  if (type === "video") title.push(run(" [Video]"));
  if (type === "thesis") title.push(run(" [" + [source.number || "Thesis", source.publisher].filter(Boolean).join(", ") + "]"));
  const rest = [];
  if (type === "journal") {
    const issue = source.issue && "(" + source.issue + ")";
    rest.push(comma([[run(source.container, true)], [run(source.volume, true), run(issue)], [run(source.pages)]]));
  } else if (type === "news") rest.push(comma([[run(source.container, true)], [run(source.pages)]]));
  else if (type === "chapter") {
    const editors = source.editors.length ? join(source.editors.map(apaEditor), "&") + (source.editors.length > 1 ? " (Eds.), " : " (Ed.), ") : "";
    const inside = [edition, source.pages && pageLabel(source.pages)].filter(Boolean).join(", ");
    rest.push([run("In " + editors), run(source.container || "Untitled book", true), run(inside && " (" + inside + ")")], [run(source.publisher)]);
  } else if (type === "website") {
    if (!source.sameSite) rest.push([run(source.container || source.publisher)]);
  } else if (type === "video") rest.push([run(source.container)]);
  else if (type !== "thesis") rest.push([run(source.publisher)]);
  const link = linkOf(source);
  const visited = !date && source.accessed?.day && link
    ? "Retrieved " + months[source.accessed.month - 1] + " " + source.accessed.day + ", " + source.accessed.year + ", from " : "";
  const head = authors ? [[run(authors)], [year], title] : [title, [year]];
  const body = sentences([...head, ...rest]);
  // APA leaves the period off after a link.
  return tidy([...body, ...(link ? [run(" " + visited + link)] : [])]);
}

function mlaDate(date) {
  if (!date) return "";
  return [date.day || "", date.month ? shortMonths[date.month - 1] : "", date.year].filter(Boolean).join(" ");
}

function mlaEntry(source) {
  const { type } = source;
  const authors = mlaPeople(source.lead) + (source.edited ? (source.lead.length > 1 ? ", editors" : ", editor") : "");
  const title = titleCase(source, source.title);
  const container = titleCase(source, source.container);
  const edition = ordinal(source.edition);
  const editors = source.editors.length && !source.edited
    ? "edited by " + (source.editors.length > 2 ? natural(source.editors[0]) + " et al." : source.editors.map(natural).join(" and ")) : "";
  const facts = [];
  if (container && !whole(type)) facts.push([run(container, true)]);
  if (type === "journal") facts.push([run(source.volume && "vol. " + source.volume)], [run(source.issue && "no. " + source.issue)]);
  if (type === "book" || type === "chapter") facts.push([run(editors)], [run(edition)]);
  if (type === "thesis") facts.push([run(source.publisher)], [run(source.number || "Thesis")]);
  else {
    if (type === "report") facts.push([run(source.number)]);
    facts.push([run(source.publisher)]);
  }
  // A thesis puts its year right after the title.
  const year = [run(mlaDate(source.date))];
  if (type !== "thesis") facts.push(year);
  if (source.pages) facts.push([run(pageLabel(source.pages))]);
  facts.push([run(bareLink(source))]);
  const visited = source.accessed && linkOf(source) ? [run("Accessed " + mlaDate(source.accessed))] : null;
  return sentences([[run(authors)], whole(type) ? [run(title, true)] : [quoted(title, ".")],
    type === "thesis" ? year : null, comma(facts), visited]);
}

function chicagoEntry(source, letter) {
  const { type, date } = source;
  const authors = chicagoPeople(source.lead) + (source.edited ? (source.lead.length > 1 ? ", eds." : ", ed.") : "");
  const year = [run(date ? date.year + letter : "n.d." + (letter && "-" + letter))];
  const title = titleCase(source, source.title);
  const container = titleCase(source, source.container);
  const day = date?.month && dated(type) ? months[date.month - 1] + (date.day ? " " + date.day : "") : "";
  const edition = ordinal(source.edition);
  const editors = source.editors.length && !source.edited ? join(source.editors.map(natural), "and") : "";
  const rest = [];
  if (type === "journal") {
    const numbers = [source.volume, source.issue && (source.volume ? "(" + source.issue + ")" : "no. " + source.issue)].filter(Boolean).join(" ");
    rest.push([run(container, true), run(numbers && " " + numbers), run(source.pages && (numbers ? ": " : ", ") + source.pages)]);
  } else if (type === "news") rest.push(comma([[run(container, true)], [run(day)]]));
  else if (type === "chapter") {
    rest.push(comma([[run("In "), run(container || "Untitled Book", true)], [run(editors && "edited by " + editors)]]), [run(edition)], [run(source.publisher)]);
  } else if (type === "book") rest.push([run(editors && "Edited by " + editors)], [run(edition)], [run(source.publisher)]);
  else if (type === "website") rest.push([run(source.sameSite ? "" : source.container)], [run(source.publisher)], [run(day)]);
  else if (type === "video") rest.push([run(day && "Posted " + day)], [run(source.container)]);
  else if (type === "thesis") rest.push(comma([[run(source.number || "Thesis")], [run(source.publisher)]]));
  else rest.push([run(source.number)], [run(source.publisher)]);
  const link = linkOf(source);
  if (link && !date && source.accessed?.day) rest.push([run("Accessed " + months[source.accessed.month - 1] + " " + source.accessed.day + ", " + source.accessed.year)]);
  rest.push([run(link)]);
  const heading = whole(type) ? [run(title, true)] : [quoted(title, ".")];
  return sentences(authors ? [[run(authors)], year, heading, ...rest] : [heading, year, ...rest]);
}

// ---- Order, and letters for the same author and year ----

const sortText = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const sortTitle = source => sortText(source.title).replace(/^(a|an|the)\s+/, "").replace(/[^\p{L}\p{N} ]/gu, "");
const sortNames = source => sortText(source.lead.length ? source.lead.map(inverted).join(" ") : sortTitle(source));
const yearOf = source => source.date?.year || 0;

function ordered(sources, style) {
  const byYear = style !== "mla";
  return sources.map(read).sort((a, b) => sortNames(a).localeCompare(sortNames(b)) ||
    (byYear ? yearOf(a) - yearOf(b) : 0) || sortTitle(a).localeCompare(sortTitle(b)) || String(a.id).localeCompare(String(b.id)));
}

// The name a reader sees in a citation, without a year.
function nameIn(source, style) {
  const names = source.lead.map(lastName);
  if (!names.length) return null;
  if (names.length > 2) return names[0] + " et al.";
  return names.join(style === "apa" ? " & " : " and ");
}

// How each source is told apart from the others in the same document.
function context(sources, style) {
  const all = ordered(sources, style), letters = new Map(), repeated = new Set(), groups = new Map();
  for (const source of all) {
    const name = nameIn(source, style);
    if (!name) continue;
    const key = name.toLowerCase() + (style === "mla" ? "" : "|" + yearOf(source));
    groups.set(key, [...(groups.get(key) || []), source]);
  }
  for (const group of groups.values()) if (group.length > 1) group.forEach((source, index) => {
    repeated.add(source.id);
    if (style !== "mla") letters.set(source.id, String.fromCharCode(97 + index % 26));
  });
  return { all, letters, repeated };
}

// Sorted entries as [{id, runs}]. MLA replaces a repeated author with three dashes.
export function bibliography(sources, style) {
  const { all, letters } = context(sources, style);
  let previous = "";
  return all.map(source => {
    const letter = letters.get(source.id) || "";
    const runs = style === "mla" ? mlaEntry(source) : style === "chicago" ? chicagoEntry(source, letter) : apaEntry(source, letter);
    if (style === "mla") {
      const names = source.edited ? "" : mlaPeople(source.lead);
      if (names && names === previous) {
        const start = /[.?!]$/.test(names) ? names : names + ".";
        runs[0] = run("---." + runs[0].text.slice(start.length), runs[0].italic);
      }
      previous = names;
    }
    return { id: source.id, runs };
  });
}

function shortTitle(source, style) {
  const title = style === "apa" ? source.title : titleCase(source, source.title);
  const main = title.split(/[:?!.—](?:\s|$)/)[0].trim() || title;
  // MLA shortens a title to the word it's listed under, so without A, An or The.
  const words = (style === "mla" && main.replace(/^(?:an?|the)\s+(?=\S)/i, "") || main).split(/\s+/);
  const short = words.length > 5 ? words.slice(0, 4).join(" ") : words.join(" ");
  const italic = whole(source.type) || (style === "apa" && ["website", "video"].includes(source.type));
  return italic ? run(short, true) : quoted(short);
}

// The citation in the text for one or more sources. `sources` is everything cited in the same
// document, so sources that would look alike can be told apart. `page` belongs to a single source.
export function inText(ids, style, sources, page = "") {
  const { all, letters, repeated } = context(sources, style);
  const cited = all.filter(source => ids.includes(source.id));
  const pages = ids.length === 1 ? pageRange(page) : "";
  const parts = cited.map(source => {
    const name = nameIn(source, style);
    const runs = [name ? run(name) : shortTitle(source, style)];
    if (style === "mla") {
      if (name && repeated.has(source.id)) runs.push(run(", "), shortTitle(source, style));
      if (pages) runs.push(run(" " + pages));
      return runs;
    }
    const letter = letters.get(source.id) || "";
    const year = source.date ? source.date.year + letter : "n.d." + (letter && "-" + letter);
    // APA puts the comma inside the closing quote.
    const last = runs.at(-1);
    if (style === "apa" && last.text.endsWith("”")) last.text = last.text.slice(0, -1) + ",”";
    else if (style === "apa") runs.push(run(","));
    runs.push(run(" " + year));
    if (pages) runs.push(run(", " + (style === "apa" ? (/^\d|^[ivxlc]+$/i.test(pages) ? pageLabel(pages) : pages) : pages)));
    return runs;
  });
  return tidy([run("("), ...list(parts, "; "), run(")")]);
}

export const text = plain;
export function html(runs) {
  const escape = value => value.replace(/[&<>"]/g, character => "&#" + character.charCodeAt(0) + ";");
  return runs.map(({ text, italic }) => italic ? "<i>" + escape(text) + "</i>" : escape(text)).join("");
}
