// The big screen: a slideshow for a TV or projector that picks up new photos during the event.
import { button, el, follow, link, newKey, picture, post, qrCode, wait } from "./common.js";
import { take } from "./gallery.js";
import { dress } from "./themes.js";

const SHOW_FOR = 7000;

export async function screen(code) {
  const page = document.getElementById("show");
  page.className = "screen";
  const title = el("h1"), date = el("p"), who = el("p", { className: "who" }), stage = el("div", { className: "slides" });
  const note = el("p", { className: "alone", role: "status", textContent: "Opening the album…" });
  const invite = el("aside", {}, qrCode(link("album", code), "QR code that opens the album"), el("p", { textContent: "Scan to add your photos" }));
  const full = button("Full screen", async () => {
    try { await document.documentElement.requestFullscreen?.({ navigationUI: "hide" }); } catch { /* Not every device has it. */ }
    hold();
  }, "full");
  const hold = () => navigator.wakeLock?.request("screen").catch(() => {});
  document.addEventListener("visibilitychange", () => { if (!document.hidden) hold(); });
  hold();
  page.replaceChildren(stage, el("header", {}, title, date), who, invite, full, note);

  const guest = newKey(16), album = { code, photos: [], people: {} };
  // Photos that arrived since the last slide go first. The rest take turns in a mixed order.
  let fresh = [], turn = [], skip = () => {}, problem = "Opening the album…";
  async function load() {
    try {
      Object.assign(album, await post("album", { code, guest }));
      problem = "";
    } catch (error) {
      problem = error.message;
      if (!error.retry) { album.photos = []; album.album = undefined; }
    }
    draw();
  }
  function draw() {
    const { album: face, photos } = album;
    if (face) {
      dress(page, face.theme);
      document.title = title.textContent = face.title;
      date.textContent = face.date;
    }
    invite.hidden = !face?.open;
    note.textContent = photos.length ? "" : problem || "Photos show up here as soon as someone adds one.";
    page.classList.toggle("empty", !photos.length);
    if (!photos.length) { stage.replaceChildren(); who.textContent = ""; }
  }
  await load();
  while (problem) { await wait(5000); await load(); }
  follow(code, news => {
    if (!take(album, news)) return load();
    if (news.photo) fresh.push(news.photo.id);
    if (news.gone) for (const slide of stage.querySelectorAll('[data-photo="' + news.gone + '"]')) { slide.remove(); skip(); }
    draw();
  }, load);

  let shown;
  for (;;) {
    const has = id => album.photos.some(photo => photo.id === id);
    fresh = fresh.filter(has);
    turn = turn.filter(has);
    if (!turn.length) {
      turn = album.photos.map(photo => photo.id).filter(id => id !== shown || album.photos.length === 1);
      for (let at = turn.length - 1; at > 0; at--) {
        const other = Math.floor(Math.random() * (at + 1));
        [turn[at], turn[other]] = [turn[other], turn[at]];
      }
    }
    const id = fresh.shift() || turn.shift();
    if (!id) { await wait(1000); continue; }
    turn = turn.filter(other => other !== id);
    if (id === shown && stage.childElementCount) { await wait(2000); continue; }
    try {
      const url = URL.createObjectURL(await picture(code, id));
      const slide = el("div", { className: "slide" }, el("img", { src: url, alt: "", className: "behind" }), el("img", { src: url, alt: "" }));
      slide.dataset.photo = id;
      await slide.lastChild.decode();
      const photo = album.photos.find(item => item.id === id);
      if (!photo) { URL.revokeObjectURL(url); continue; }
      const before = [...stage.children];
      stage.append(slide);
      who.textContent = album.people[photo.person] ? "Photo by " + album.people[photo.person] : "";
      shown = id;
      setTimeout(() => { for (const old of before) { URL.revokeObjectURL(old.firstChild.src); old.remove(); } }, 1300);
      // A photo that is removed while it is up makes way for the next one.
      await Promise.race([wait(SHOW_FOR), new Promise(done => { skip = done; })]);
    } catch { await wait(3000); }
  }
}
