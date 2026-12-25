// Fills in a source from a link, DOI, ISBN or PubMed number. Only that link or number is sent: a DOI to
// Crossref, an ISBN to Open Library, and links or anything those two don't know to Wikipedia's citation service.
import { doiOf } from "./cite.js";

const kinds = { journalArticle: "journal", conferencePaper: "journal", preprint: "journal", magazineArticle: "news", newspaperArticle: "news",
  book: "book", bookSection: "chapter", encyclopediaArticle: "chapter", dictionaryEntry: "chapter", report: "report", thesis: "thesis",
  videoRecording: "video", film: "video", tvBroadcast: "video", webpage: "website", blogPost: "website", forumPost: "website" };

export function isbnOf(value) {
  const digits = value.replace(/^isbn(?:-1[03])?:?\s*/i, "").replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(digits)) {
    return [...digits].reduce((sum, digit, index) => sum + (digit === "X" ? 10 : Number(digit)) * (10 - index), 0) % 11 ? "" : digits;
  }
  if (!/^97[89]\d{10}$/.test(digits)) return "";
  return [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10 ? "" : digits;
}

export function recognize(value) {
  const text = value.trim();
  const doi = doiOf(text);
  if (doi && (/^(doi:\s*)?10\./i.test(text) || /^https?:\/\/(dx\.)?doi\.org\//i.test(text))) return { kind: "doi", id: doi };
  const isbn = isbnOf(text);
  if (isbn) return { kind: "isbn", id: isbn };
  const pubmed = /^pmid:?\s*(\d{1,9})$/i.exec(text);
  if (pubmed) return { kind: "pmid", id: pubmed[1] };
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text) ? "https://" + text : "");
    if (url.hostname.includes(".")) {
      // Sign-in details and tracking tags in a link are nobody else's business.
      url.username = url.password = "";
      for (const name of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_[ce]id$)/i.test(name)) url.searchParams.delete(name);
      return { kind: "url", id: url.href };
    }
  } catch { /* Not a link. */ }
  return null;
}

async function json(url) {
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Lookup failed (" + response.status + ").");
  return response.json();
}

const plain = value => {
  // Titles can hold tags such as <i>. DOMParser reads them without running or loading anything.
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" ? (new DOMParser().parseFromString(text, "text/html").body.textContent || "").replace(/\s+/g, " ").trim() : "";
};
const person = (given, family) => plain(given) && plain(family) ? { given: plain(given), family: plain(family) } : { literal: plain(family) || plain(given) };
const pairs = list => Array.isArray(list) ? list.map(([given, family]) => person(given, family)).filter(item => item.literal || item.family) : [];
const day = value => {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(plain(value));
  if (match) return match[0];
  return /\b(1[5-9]\d\d|20\d\d)\b/.exec(plain(value))?.[0] || "";
};

function fromCitoid(item) {
  const type = kinds[item.itemType] || "website";
  return { type, title: plain(item.title), authors: pairs(item.author || item.director || item.contributor || item.podcaster), editors: pairs(item.editor),
    date: day(item.date || item.dateEnacted), container: plain(item.publicationTitle || item.bookTitle || item.encyclopediaTitle || item.dictionaryTitle ||
      item.proceedingsTitle || item.websiteTitle || item.blogTitle || item.programTitle || (type === "video" && (item.studio || item.libraryCatalog)) || ""),
    publisher: plain(item.publisher || item.university || item.institution), edition: plain(item.edition), volume: plain(item.volume), issue: plain(item.issue),
    pages: plain(item.pages), number: plain(item.reportNumber || item.thesisType), doi: doiOf(plain(item.DOI)), isbn: plain(item.ISBN).split(" ")[0],
    url: /^https?:/i.test(plain(item.url)) ? plain(item.url) : "", language: plain(item.language) };
}

async function crossref(doi) {
  const { message: item } = await json("https://api.crossref.org/works/" + encodeURIComponent(doi));
  const names = list => (list || []).map(({ given, family, name }) => family ? person(given, family) : { literal: plain(name) }).filter(entry => entry.literal || entry.family);
  const type = { book: "book", monograph: "book", "edited-book": "book", "reference-book": "book", "book-chapter": "chapter", report: "report", dissertation: "thesis" }[item.type] || "journal";
  const parts = (item.published || item.issued)?.["date-parts"]?.[0]?.filter(Boolean) || [];
  return { type, title: [plain(item.title), plain(item.subtitle)].filter(Boolean).join(": "), authors: names(item.author), editors: names(item.editor),
    date: parts.map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-"), container: plain(item["container-title"]),
    publisher: type === "journal" ? "" : plain(item.publisher), volume: plain(item.volume), issue: plain(item.issue), pages: plain(item.page),
    doi: doiOf(item.DOI), language: plain(item.language) };
}

async function openLibrary(isbn) {
  const key = "ISBN:" + isbn;
  const item = (await json("https://openlibrary.org/api/books?" + new URLSearchParams({ bibkeys: key, format: "json", jscmd: "data" })))[key];
  if (!item) throw new Error("No book found.");
  const split = name => {
    const words = plain(name).split(" ");
    return words.length > 1 ? person(words.slice(0, -1).join(" "), words.at(-1)) : { literal: words[0] };
  };
  return { type: "book", title: [plain(item.title), plain(item.subtitle)].filter(Boolean).join(": "), authors: (item.authors || []).map(({ name }) => split(name)),
    date: day(item.publish_date), publisher: plain(item.publishers?.[0]?.name) };
}

export async function lookUp(found) {
  const { kind, id } = found;
  const finish = source => {
    if (!source.title) throw new Error("No details found.");
    if (kind === "isbn") Object.assign(source, { isbn: id, url: "" });
    if (kind === "doi") Object.assign(source, { doi: source.doi || id, url: "" });
    if (kind === "url") source.url ||= id;
    return source;
  };
  const wikipedia = async () => {
    const [item] = await json("https://en.wikipedia.org/api/rest_v1/data/citation/mediawiki/" + encodeURIComponent(id));
    return fromCitoid(item);
  };
  const services = kind === "doi" ? [() => crossref(id), wikipedia] : kind === "isbn" ? [() => openLibrary(id), wikipedia] : [wikipedia];
  for (const service of services) {
    try { return finish(await service()); } catch { /* Try the next one. */ }
  }
  throw new Error("No details came back for that. You can type them in below.");
}
