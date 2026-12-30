// What a public page can contain, and how it is drawn. The editor's preview and the Worker that
// serves the published page (sites/worker.js) both use this file, so they always match.
// Everything a person types is escaped here, and a page can't hold HTML, scripts or forms.

import { pageColors } from "./colors.js";

export const COLORS = {
  green: { title: "Green", light: "#19594a", dark: "#8bd6bd" },
  blue: { title: "Blue", light: "#1d4f91", dark: "#9cc4f5" },
  purple: { title: "Purple", light: "#5b3a8c", dark: "#cbb3f0" },
  pink: { title: "Pink", light: "#9c2860", dark: "#f2aeca" },
  red: { title: "Red", light: "#9b2c2c", dark: "#f3b0a8" },
  orange: { title: "Orange", light: "#8f4600", dark: "#f3bd86" },
  gray: { title: "Gray", light: "#3a4750", dark: "#c3ced5" }
};
export const BACKGROUNDS = { light: "Light", tint: "Tinted", dark: "Dark" };
export const FONTS = {
  modern: { title: "Modern", stack: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
  classic: { title: "Classic", stack: 'Georgia, "Times New Roman", serif' },
  friendly: { title: "Friendly", stack: 'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, "Arial Rounded MT Bold", Calibri, sans-serif' }
};

const IMAGE = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
export const LIMITS = { sections: 40, items: 40, images: 30 };

// Each kind of section and its fields. The editor builds its form from this list.
const items = (title, add, fields) => ({ type: "items", title, add, fields });
const text = (title, limit, more) => ({ type: "text", title, limit, ...more });
const image = (title = "Picture") => ({ type: "image", title });
const alt = text("Describe the picture, for people who can’t see it", 200);
const link = text("Link", 1000, { link: true, hint: "A web address, email address or phone number" });
export const SECTIONS = {
  hero: { title: "Big heading", fields: { heading: text("Heading", 120), body: text("Text under it", 400, { long: true }),
    image: image("Picture above it"), alt, label: text("Button text", 60), link } },
  text: { title: "Text", fields: { heading: text("Heading", 120), body: text("Text", 6000, { long: true, hint: "Leave a blank line between paragraphs. Start a line with - for a list." }) } },
  image: { title: "Picture", fields: { image: image(), alt, caption: text("Caption", 200) } },
  gallery: { title: "Picture gallery", fields: { heading: text("Heading", 120), items: items("Pictures", "Add a picture", { image: image(), alt }) } },
  button: { title: "Button", fields: { label: text("Button text", 60), link } },
  schedule: { title: "Schedule", fields: { heading: text("Heading", 120), items: items("Lines", "Add a line",
    { when: text("When", 80), title: text("What", 160), body: text("Details", 600, { long: true }) }) } },
  questions: { title: "Questions and answers", fields: { heading: text("Heading", 120), items: items("Questions", "Add a question",
    { title: text("Question", 200), body: text("Answer", 2000, { long: true }) }) } },
  quote: { title: "Quote", fields: { body: text("Quote", 600, { long: true }), name: text("Who said it", 120) } },
  contact: { title: "Contact details", fields: { heading: text("Heading", 120), email: text("Email", 254), phone: text("Phone", 40),
    address: text("Address", 300, { long: true, hint: "Everyone with the link can see what you put here." }) } }
};

// Returns a safe address, or "" for anything a page may not link to.
export function safeLink(value) {
  const typed = String(value || "").trim();
  if (!typed) return "";
  if (/^[^\s@/:?]+@[^\s@/:?]+\.[^\s@/:?]+$/.test(typed)) return "mailto:" + typed;
  if (/^\+?[\d\s().-]{7,25}$/.test(typed)) return "tel:" + typed.replace(/[^\d+]/g, "");
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/:]+\.[^/:]+:\d/.test(typed) ? typed : "https://" + typed); } catch { return ""; }
  if (["mailto:", "tel:"].includes(url.protocol)) return url.href;
  // A name and password in an address can disguise where it goes.
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return "";
  return url.href;
}

function cleanFields(fields, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("This page has an invalid section.");
  const result = {};
  for (const [name, field] of Object.entries(fields)) {
    const given = value[name];
    if (field.type === "items") {
      if (given !== undefined && (!Array.isArray(given) || given.length > LIMITS.items)) throw new Error("Use up to " + LIMITS.items + " lines in a section.");
      result[name] = (given || []).map(item => cleanFields(field.fields, item));
    } else if (given === undefined || given === null || given === "") continue;
    else if (typeof given !== "string") throw new Error("This page has an invalid section.");
    else if (field.type === "image") {
      if (!IMAGE.test(given)) throw new Error("Choose the picture again.");
      result[name] = given;
    } else {
      if (given.length > field.limit) throw new Error(field.title + " can have up to " + field.limit + " characters.");
      result[name] = given;
    }
  }
  return result;
}

const pick = (table, value, normal) => Object.hasOwn(table, value) ? value : normal;

// A palette from Color palettes, and the position of its color for links and buttons. The page keeps its own copy.
function cleanPalette(value) {
  const colors = Array.isArray(value?.colors) ? value.colors : [];
  if (colors.length < 2 || colors.length > 10 || !colors.every(color => typeof color === "string" && /^#[0-9a-f]{6}$/.test(color))) return;
  return { colors: [...colors], main: Number.isInteger(value.main) && colors[value.main] ? value.main : 0 };
}

// Copies only known settings, so nothing else is ever stored or shown.
export function cleanPage(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.sections)) throw new Error("This page is invalid.");
  if (value.sections.length > LIMITS.sections) throw new Error("A page can have up to " + LIMITS.sections + " sections.");
  const line = (input, limit, name) => {
    const typed = typeof input === "string" ? input.trim() : "";
    if (typed.length > limit) throw new Error(name + " can have up to " + limit + " characters.");
    return typed;
  };
  const page = {
    title: line(value.title, 80, "The page name") || "Untitled page",
    description: line(value.description, 200, "The description"),
    color: pick(COLORS, value.color, "green"), background: pick(BACKGROUNDS, value.background, "light"), font: pick(FONTS, value.font, "modern"),
    search: value.search === true,
    sections: value.sections.map(section => {
      if (!Object.hasOwn(SECTIONS, section?.kind)) throw new Error("This page has an unknown section.");
      return { kind: section.kind, ...cleanFields(SECTIONS[section.kind].fields, section) };
    })
  };
  const palette = cleanPalette(value.palette);
  if (palette) page.palette = palette;
  if (imagesIn(page).length > LIMITS.images) throw new Error("A page can have up to " + LIMITS.images + " pictures.");
  return page;
}

export function imagesIn(page) {
  return [...new Set(page.sections.flatMap(section => [section.image, ...(section.items || []).map(item => item.image)]).filter(Boolean))];
}

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => "&#" + character.charCodeAt(0) + ";");

// Turns web addresses inside text into links.
function inline(value) {
  return String(value).split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])/g).map((part, index) => {
    const href = index % 2 && safeLink(part);
    return href ? anchor(href, escapeHtml(part)) : escapeHtml(part);
  }).join("");
}
const anchor = (href, inner, className) => `<a${className ? ` class="${className}"` : ""} href="${escapeHtml(href)}" rel="noopener noreferrer nofollow ugc">${inner}</a>`;

function paragraphs(value) {
  return String(value || "").replace(/\r/g, "").split(/\n\s*\n/).filter(block => block.trim()).map(block => {
    let html = "", list = [], lines = [];
    const flush = () => {
      if (lines.length) html += "<p>" + lines.map(inline).join("<br>") + "</p>";
      if (list.length) html += "<ul>" + list.map(entry => "<li>" + inline(entry) + "</li>").join("") + "</ul>";
      list = []; lines = [];
    };
    for (const line of block.split("\n").filter(entry => entry.trim())) {
      const bullet = /^\s*[-•*]\s+(.*)$/.exec(line);
      if (bullet ? lines.length : list.length) flush();
      if (bullet) list.push(bullet[1]); else lines.push(line);
    }
    flush();
    return html;
  }).join("");
}

const heading = value => value?.trim() ? "<h2>" + escapeHtml(value) + "</h2>" : "";
const picture = (section, address, eager) => section.image
  ? `<img src="${escapeHtml(address(section.image))}" alt="${escapeHtml(section.alt || "")}"${eager ? "" : ' loading="lazy"'}>` : "";
const button = section => {
  const href = safeLink(section.link);
  return href && section.label?.trim() ? "<p>" + anchor(href, escapeHtml(section.label), "button") + "</p>" : "";
};
const list = section => section.items || [];

const DRAW = {
  hero: (section, address) => picture(section, address, true) + (section.heading?.trim() ? "<h1>" + escapeHtml(section.heading) + "</h1>" : "") +
    paragraphs(section.body) + button(section),
  text: section => heading(section.heading) + paragraphs(section.body),
  image: (section, address) => section.image ? "<figure>" + picture(section, address) +
    (section.caption?.trim() ? "<figcaption>" + escapeHtml(section.caption) + "</figcaption>" : "") + "</figure>" : "",
  gallery: (section, address) => {
    const pictures = list(section).filter(item => item.image);
    return pictures.length ? heading(section.heading) + '<div class="grid">' + pictures.map(item => picture(item, address)).join("") + "</div>" : "";
  },
  button,
  schedule: section => {
    const lines = list(section).filter(item => item.when || item.title || item.body);
    return lines.length ? heading(section.heading) + '<ul class="lines">' + lines.map(item => "<li><b>" + escapeHtml(item.when) + "</b><div>" +
      (item.title ? "<strong>" + escapeHtml(item.title) + "</strong>" : "") + paragraphs(item.body) + "</div></li>").join("") + "</ul>" : "";
  },
  questions: section => {
    const asked = list(section).filter(item => item.title);
    return asked.length ? heading(section.heading) + asked.map(item =>
      "<details><summary>" + escapeHtml(item.title) + "</summary>" + paragraphs(item.body) + "</details>").join("") : "";
  },
  quote: section => section.body?.trim() ? "<blockquote>" + paragraphs(section.body) +
    (section.name?.trim() ? "<footer>" + escapeHtml(section.name) + "</footer>" : "") + "</blockquote>" : "",
  contact: section => {
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(section.email?.trim() || "") && safeLink(section.email);
    const phone = safeLink(section.phone);
    const lines = [
      section.email?.trim() && ["Email", email ? anchor(email, escapeHtml(section.email)) : escapeHtml(section.email)],
      section.phone?.trim() && ["Phone", phone.startsWith("tel:") ? anchor(phone, escapeHtml(section.phone)) : escapeHtml(section.phone)],
      section.address?.trim() && ["Address", escapeHtml(section.address).replace(/\n/g, "<br>") + "<br>" +
        anchor("https://www.google.com/maps/search/?" + new URLSearchParams({ api: "1", query: section.address }), "Open in Google Maps")]
    ].filter(Boolean);
    return lines.length ? heading(section.heading) + '<ul class="lines">' + lines.map(([name, value]) => "<li><b>" + name + "</b><div>" + value + "</div></li>").join("") + "</ul>" : "";
  }
};

// Empty sections are left out of the page.
export function drawBody(page, address) {
  return page.sections.map((section, index) => {
    const html = DRAW[section.kind](section, address);
    return html && `<section class="${section.kind}" data-section="${index}">${html}</section>`;
  }).join("") || '<section class="text"><h1>' + escapeHtml(page.title) + "</h1></section>";
}

export function drawStyles(page) {
  const dark = page.background === "dark";
  const mine = page.palette && pageColors(page.palette, page.background);
  const accent = mine ? mine.accent : COLORS[page.color][dark ? "dark" : "light"];
  const [back, card, ink, muted] = mine ? [mine.back, mine.card, mine.ink, mine.muted] : dark ? ["#15191c", "#20262a", "#eef1f2", "#b6c0c5"]
    : [page.background === "tint" ? `color-mix(in srgb, ${accent} 9%, #fff)` : "#fff", page.background === "tint" ? "#fff" : `color-mix(in srgb, ${accent} 6%, #fff)`, "#1c2326", "#566166"];
  return `:root{color-scheme:${dark ? "dark" : "light"};--accent:${accent};--second:${mine ? mine.second : accent};--back:${back};--card:${card};--ink:${ink};--muted:${muted};--line:color-mix(in srgb,var(--ink) 16%,transparent);-webkit-text-size-adjust:100%;text-size-adjust:100%}
*{box-sizing:border-box}
body{margin:0;background:var(--back);color:var(--ink);font:1.075rem/1.65 ${FONTS[page.font].stack};overflow-wrap:break-word}
main{max-width:46rem;margin:auto;padding:clamp(1.5rem,6vw,4rem) clamp(1rem,5vw,2rem)}
section+section{margin-top:clamp(2rem,6vw,3.25rem)}
h1{font-size:clamp(2.1rem,8vw,3.4rem);line-height:1.1;letter-spacing:-.025em;margin:0 0 1rem;text-wrap:balance}
h2{font-size:1.55rem;line-height:1.25;margin:0 0 .9rem}
p,ul{margin:0 0 1rem}
section>:last-child,li>div>:last-child,blockquote>:last-child{margin-bottom:0}
a{color:var(--accent)}
img{display:block;max-width:100%;height:auto;border-radius:.9rem}
.hero{text-align:center}
.hero img{width:100%;max-height:28rem;object-fit:cover;margin-bottom:1.75rem}
.hero p{font-size:1.2rem;color:var(--muted)}
.button{text-align:center}
a.button{display:inline-block;padding:.75rem 1.5rem;border-radius:.7rem;background:var(--accent);color:${dark ? "#15191c" : "#fff"};font-size:1.075rem;font-weight:650;text-decoration:none}
a.button:hover{filter:brightness(1.12)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:.3rem}
figure{margin:0}
figure img{margin:auto}
figcaption{margin-top:.6rem;text-align:center;color:var(--muted);font-size:.95rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,13rem),1fr));gap:.75rem}
.grid img{width:100%;aspect-ratio:4/3;object-fit:cover}
.lines{list-style:none;padding:0;border-block:1px solid var(--line)}
.lines li{display:grid;grid-template-columns:minmax(6rem,10rem) minmax(0,1fr);gap:.25rem 1.25rem;padding:.85rem 0}
.lines li+li{border-top:1px solid var(--line)}
.lines b{color:var(--accent)}
.lines p{color:var(--muted)}
details{background:var(--card);border-radius:.8rem;padding:.9rem 1.1rem}
details+details{margin-top:.6rem}
summary{cursor:pointer;font-weight:650}
details p:first-of-type{margin-top:.7rem}
blockquote{margin:0;padding:1.4rem 1.6rem;background:var(--card);border-inline-start:4px solid var(--second);border-radius:.4rem;font-size:1.2rem}
blockquote footer{color:var(--muted);font-size:1rem}
.made{max-width:46rem;margin:auto;padding:1rem clamp(1rem,5vw,2rem) 2rem;color:var(--muted);font-size:.85rem;text-align:center}
@media(max-width:32rem){.lines li{grid-template-columns:minmax(0,1fr)}}`;
}
