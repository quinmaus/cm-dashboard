// What a podcast can contain, and how its public pages and feed are drawn. The app's preview and the
// Worker that serves the public pages (podcast/worker.js) both use this file, so they always match.
// Everything a person types is escaped here, and a page can't hold HTML, scripts or forms.

export const COLORS = {
  green: { title: "Green", tone: "#19594a" },
  blue: { title: "Blue", tone: "#1d4f91" },
  purple: { title: "Purple", tone: "#5b3a8c" },
  pink: { title: "Pink", tone: "#9c2860" },
  red: { title: "Red", tone: "#9b2c2c" },
  orange: { title: "Orange", tone: "#8f4600" },
  gray: { title: "Gray", tone: "#3a4750" }
};
// Apple's list, which other podcast apps use too. The words have to match it exactly.
export const CATEGORIES = ["Arts", "Business", "Comedy", "Education", "Fiction", "Government", "Health & Fitness", "History", "Kids & Family", "Leisure",
  "Music", "News", "Religion & Spirituality", "Science", "Society & Culture", "Sports", "Technology", "True Crime", "TV & Film"];
export const LANGUAGES = { en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", zh: "Chinese", ja: "Japanese", ko: "Korean", ar: "Arabic", hi: "Hindi", ru: "Russian", vi: "Vietnamese" };
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
export const LIMITS = { shows: 5, episodes: 200, sound: 100e6, person: 200e6, title: 120, author: 80, description: 3000, notes: 4000 };
export const TYPES = { "audio/mpeg": "mp3", "audio/x-m4a": "m4a" };

// Characters that a feed isn't allowed to contain would stop podcast apps from reading all of it.
const plain = value => (typeof value === "string" ? value : "").toWellFormed().replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, "").trim();
function words(value, limit, name) {
  const typed = plain(value);
  if (typed.length > limit) throw new Error(name + " can have up to " + limit + " characters.");
  return typed;
}
const line = (value, limit, name) => words(value, limit, name).replace(/\s+/g, " ");

// Copies only known details, so nothing else is ever stored or shown.
export function cleanShow(value) {
  if (!value || typeof value !== "object") throw new Error("This podcast is invalid.");
  const show = {
    title: line(value.title, LIMITS.title, "The name"), author: line(value.author, LIMITS.author, "Who makes it"),
    description: words(value.description, LIMITS.description, "The description"), email: line(value.email, 254, "The email address"),
    category: CATEGORIES.includes(value.category) ? value.category : "Education", language: Object.hasOwn(LANGUAGES, value.language) ? value.language : "en",
    color: Object.hasOwn(COLORS, value.color) ? value.color : "green", explicit: value.explicit === true, listed: value.listed === true
  };
  if (!show.title) throw new Error("Give your podcast a name.");
  if (show.email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(show.email)) throw new Error("Check the email address.");
  return show;
}
export function cleanEpisode(value) {
  const episode = { title: line(value?.title, LIMITS.title, "The title"), notes: words(value?.notes, LIMITS.notes, "The notes") };
  if (!episode.title) throw new Error("Give this episode a title.");
  return episode;
}

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => "&#" + character.charCodeAt(0) + ";");
export function length(seconds) {
  const minutes = Math.round(seconds / 60);
  return !seconds ? "" : seconds < 60 ? Math.max(1, Math.round(seconds)) + " sec" : minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " hr" + (minutes % 60 ? " " + minutes % 60 + " min" : "");
}
// Dates are in Mountain time, like the rest of CM Apps.
export const day = time => new Date(time).toLocaleDateString("en-US", { timeZone: "America/Denver", month: "long", day: "numeric", year: "numeric" });

// Returns a safe address, or "" for anything a page may not link to.
function safeLink(value) {
  try {
    const url = new URL(value);
    // A name and password in an address can disguise where it goes.
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.hostname.includes(".") ? url.href : "";
  } catch { return ""; }
}
function paragraphs(value) {
  const inline = text => text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])/g).map((part, index) => {
    const href = index % 2 && safeLink(part);
    return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow ugc">${escapeHtml(part)}</a>` : escapeHtml(part);
  }).join("");
  return value.split(/\n\s*\n/).filter(block => block.trim()).map(block => "<p>" + block.split("\n").map(inline).join("<br>") + "</p>").join("");
}

const file = ({ sound, type }) => "/audio/" + sound + "." + TYPES[type];
// The addresses are left out of the app's preview, where nothing is public yet.
function player(episode, address) {
  const source = address && episode.sound ? escapeHtml(address(file(episode))) : "";
  return `<audio controls preload="none"${source ? ` src="${source}"` : ""} aria-label="${escapeHtml("Play " + episode.title)}"></audio>` + (source ? `<p class="more"><a href="${source}?download=1">Download</a></p>` : "");
}
const facts = episode => [episode.published && day(episode.published), length(episode.seconds)].filter(Boolean).map(escapeHtml).join(" · ");
const art = (show, cover) => cover ? `<img class="cover" src="${escapeHtml(cover)}" alt="">` : `<div class="cover" aria-hidden="true">${escapeHtml([...show.title][0].toUpperCase())}</div>`;

export function drawShow(show, episodes, { cover, address, slug } = {}) {
  return `<main><header>${art(show, cover)}<div><h1>${escapeHtml(show.title)}</h1>${show.author ? `<p class="by">By ${escapeHtml(show.author)}</p>` : ""}${show.explicit ? '<p class="explicit">Not for children</p>' : ""}
${paragraphs(show.description)}${slug ? `<p><a class="button" href="/${slug}/feed.xml">Feed for podcast apps</a></p><p class="hint">To follow this podcast, copy that link and add it in your podcast app.</p>` : ""}</div></header>
<h2>Episodes</h2>${episodes.map(episode => `<article><h3>${slug ? `<a href="/${slug}/${episode.id}">${escapeHtml(episode.title)}</a>` : escapeHtml(episode.title)}</h3><p class="facts">${facts(episode)}</p>${player(episode, address)}
${episode.notes ? `<details><summary>About this episode</summary>${paragraphs(episode.notes)}</details>` : ""}</article>`).join("") || "<p>There are no episodes yet. Check back soon.</p>"}</main>`;
}
export function drawEpisode(show, episode, { cover, address, slug }) {
  return `<main><header>${art(show, cover)}<div><p class="by"><a href="/${slug}">${escapeHtml(show.title)}</a></p><h1>${escapeHtml(episode.title)}</h1><p class="facts">${facts(episode)}</p>${player(episode, address)}</div></header>
${paragraphs(episode.notes)}<p><a class="button" href="/${slug}">All episodes</a></p></main>`;
}

export const drawStyles = ({ color }) => `:root{color-scheme:light;--accent:${COLORS[color].tone};--soft:color-mix(in srgb,var(--accent) 7%,#fff);--ink:#1c2326;--muted:#566166;--line:#1c232626;-webkit-text-size-adjust:100%;text-size-adjust:100%}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:1.05rem/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:50rem;margin:auto;padding:clamp(1.25rem,5vw,3.5rem) clamp(1rem,5vw,2rem)}
header{display:grid;grid-template-columns:minmax(0,15rem) minmax(0,1fr);gap:clamp(1.25rem,4vw,2.25rem);align-items:start;margin-bottom:2.5rem}
.cover{display:grid;place-items:center;width:100%;aspect-ratio:1;border-radius:1.1rem;background:var(--accent);color:#fff;font-size:7rem;font-weight:700;line-height:1;object-fit:cover}
h1{font-size:clamp(1.9rem,6vw,2.9rem);line-height:1.12;letter-spacing:-.02em;margin:0 0 .5rem;text-wrap:balance}
h2{font-size:1.5rem;margin:0 0 1rem}
h3{font-size:1.2rem;line-height:1.35;margin:0}
p{margin:0 0 1rem}
a{color:var(--accent)}
.by,.facts,.hint,.more{color:var(--muted)}
.facts{margin:.15rem 0 .8rem;font-size:.95rem}
.hint,.more{font-size:.92rem}
.more{margin:.35rem 0 0}
.explicit{display:inline-block;padding:.1rem .6rem;border:1px solid var(--muted);border-radius:.4rem;color:var(--muted);font-size:.85rem}
.button{display:inline-block;padding:.6rem 1.2rem;border-radius:.7rem;background:var(--accent);color:#fff;font-weight:650;text-decoration:none}
.button:hover{filter:brightness(1.15)}
article{padding:1.2rem 1.3rem;border-radius:1rem;background:var(--soft)}
article+article{margin-top:.9rem}
audio{display:block;width:100%}
details{margin-top:.8rem}
summary{cursor:pointer;font-weight:650}
details p{margin:.7rem 0 0}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:.3rem}
.made{margin:auto;padding:1rem 1rem 2rem;color:var(--muted);font-size:.85rem;text-align:center}
@media(max-width:38rem){header{grid-template-columns:minmax(0,1fr)}.cover{max-width:12rem;font-size:5.5rem}}`;

// The feed that podcast apps read. Apple's rules: https://help.apple.com/itc/podcasts_connect/en.lproj/itcb54353390.html
export function drawFeed(origin, slug, show, cover, episodes) {
  const tag = (name, value) => value ? `<${name}>${escapeHtml(value)}</${name}>` : "";
  const home = origin + "/" + slug;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
${tag("title", show.title)}${tag("link", home)}<atom:link href="${home}/feed.xml" rel="self" type="application/rss+xml"/>${tag("description", show.description || show.title)}${tag("language", show.language)}
${tag("itunes:author", show.author)}${show.email ? `<itunes:owner>${tag("itunes:name", show.author || show.title)}${tag("itunes:email", show.email)}</itunes:owner>` : ""}${cover ? `<itunes:image href="${origin + cover}"/>` : ""}
<itunes:category text="${escapeHtml(show.category)}"/>${tag("itunes:explicit", String(show.explicit))}${show.listed ? "" : "<itunes:block>Yes</itunes:block>"}
${episodes.map(episode => `<item>${tag("title", episode.title)}${tag("link", home + "/" + episode.id)}<guid isPermaLink="false">cm-podcast-${episode.id}</guid>${tag("pubDate", new Date(episode.published).toUTCString())}${tag("description", episode.notes)}
<enclosure url="${origin + file(episode)}" length="${episode.size}" type="${episode.type}"/>${tag("itunes:duration", episode.seconds)}${tag("itunes:explicit", String(show.explicit))}</item>`).join("\n")}
</channel></rss>`;
}
