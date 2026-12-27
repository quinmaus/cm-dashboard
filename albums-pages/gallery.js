// The photo wall and the full-size viewer, for guests and for the album's owner.
import { button, el, picture, plural, thumb } from "./common.js";

// A button that asks again before it does something that can't be undone.
export function careful(text, question, run) {
  const node = button(text, () => {
    if (node.textContent === question) return run(node);
    node.textContent = question;
    node.onblur = () => { node.textContent = text; };
  }, "delete");
  return node;
}

export const orders = {
  newest: { title: "Newest first", sort: (a, b) => b.at - a.at },
  taken: { title: "In the order they were taken", sort: (a, b) => a.taken - b.taken },
  liked: { title: "Most liked", sort: (a, b) => b.likes - a.likes || b.at - a.at }
};
// A menu for the order, and for one person's photos.
export function chooser(album, change) {
  const node = el("select", { "aria-label": "Show", onchange: () => change(node.value) });
  node.refresh = () => {
    const chosen = node.value || "newest", mine = album.photos.filter(photo => photo.person === album.me).length;
    const people = Object.entries(album.people).filter(([person]) => Number(person) !== album.me && album.photos.some(photo => photo.person === Number(person)))
      .sort(([, a], [, b]) => a.localeCompare(b));
    node.replaceChildren(...Object.entries(orders).map(([value, order]) => new Option(order.title, value)), ...(mine ? [new Option("Yours (" + mine + ")", "p" + album.me)] : []),
      ...(people.length ? [el("optgroup", { label: "One person" }, ...people.map(([person, name]) => new Option(name, "p" + person)))] : []));
    node.value = chosen;
    if (node.selectedIndex < 0) node.value = "newest";
  };
  return node;
}
export function choose(photos, choice) {
  const person = /^p\d+$/.test(choice) && Number(choice.slice(1));
  return photos.filter(photo => !person || photo.person === person).sort((orders[choice] || orders.taken).sort);
}

// Puts one live change into the album this page holds. Returns false when the page has to load it all again.
export function take(album, news) {
  if (news.now) {
    const known = album.photos.filter(photo => album.host || photo.shown);
    return news.now === known.length + "-" + Math.max(0, ...known.map(photo => photo.at));
  }
  if (news.photo) {
    album.people[news.photo.person] = news.name;
    album.photos = [news.photo, ...album.photos.filter(photo => photo.id !== news.photo.id)];
  }
  if (news.gone) album.photos = album.photos.filter(photo => photo.id !== news.gone);
  if (news.person && album.people[news.person]) album.people[news.person] = news.name;
  if (news.album) album.album = news.album;
  const liked = news.liked && album.photos.find(photo => photo.id === news.liked);
  if (liked) liked.likes = news.likes;
  return true;
}

// Draws photos in rows of one height. Tiles that are already there stay, so nothing flickers.
export function wall(album, open) {
  const node = el("ul", { className: "wall" }), tiles = new Map();
  node.show = photos => {
    for (const [id, tile] of tiles) if (!photos.some(photo => photo.id === id)) { tile.remove(); tiles.delete(id); }
    node.replaceChildren(...photos.map(photo => {
      let tile = tiles.get(photo.id);
      if (!tile) {
        tile = el("li", {}, el("button", { type: "button", "data-open": photo.id, onclick: () => open(photo.id) }, thumb(album.code, photo.id, "")));
        tile.style.setProperty("--ratio", Math.min(2.4, Math.max(.6, photo.width / photo.height)));
        tiles.set(photo.id, tile);
      }
      const name = album.people[photo.person] || "Guest", cover = album.album.cover === photo.id;
      tile.firstChild.setAttribute("aria-label", "Open photo from " + name + (photo.likes ? ", " + plural(photo.likes, "like") : "") + (photo.shown ? "" : ", waiting for the host"));
      tile.querySelector(".tags")?.remove();
      tile.firstChild.append(el("span", { className: "tags", ariaHidden: "true" }, !photo.shown && el("b", { textContent: "Waiting" }), cover && el("b", { textContent: "Cover" }), photo.likes > 0 && el("b", { textContent: "♥ " + photo.likes })));
      return tile;
    }));
  };
  return node;
}

// The full-size viewer. "list" gives the photos on the page now, and "tools" makes the buttons for one photo.
export function viewer(album, list, tools) {
  const image = el("img", { alt: "", draggable: false }), who = el("p"), feedback = el("p", { role: "status" }), actions = el("div", { className: "actions" });
  const step = by => {
    const photos = list(), at = photos.findIndex(photo => photo.id === current);
    if (photos[at + by]) show(photos[at + by].id);
  };
  const before = button("‹", () => step(-1), "step before"), after = button("›", () => step(1), "step after");
  before.setAttribute("aria-label", "Previous photo");
  after.setAttribute("aria-label", "Next photo");
  const close = button("Close", () => node.close());
  const node = el("dialog", { className: "viewer", ariaLabel: "Photo" }, el("div", { className: "stage" }, image, before, after), el("footer", {}, who, actions, feedback));
  let current, place = 0, url;
  const files = new Map();
  const load = id => {
    if (!files.has(id)) {
      const file = picture(album.code, id);
      files.set(id, file);
      file.catch(() => files.delete(id));
      if (files.size > 8) files.delete(files.keys().next().value);
    }
    return files.get(id);
  };
  async function show(id) {
    const photos = list(), at = photos.findIndex(photo => photo.id === id), photo = photos[at];
    if (!photo) { if (node.open) node.close(); return; }
    const changed = current !== id;
    current = id;
    place = at;
    before.disabled = !photos[at - 1];
    after.disabled = !photos[at + 1];
    const name = album.people[photo.person] || "Guest";
    who.replaceChildren(el("strong", { textContent: name }), " · " + new Date(photo.taken).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
      ...(photo.shown ? [] : [" · Waiting for the host"]));
    const focused = document.activeElement?.dataset?.tool;
    actions.replaceChildren(...tools(photo, { load, feedback, name }).filter(Boolean), close);
    if (focused) actions.querySelector('[data-tool="' + focused + '"]')?.focus();
    if (!node.open) node.showModal();
    if (!changed) return;
    feedback.textContent = "";
    // The preview shows until the full photo is here.
    image.alt = "Photo from " + name;
    image.removeAttribute("src");
    const small = document.querySelector('.wall [data-open="' + id + '"] img');
    if (small?.src) image.src = small.src;
    try {
      const blob = await load(id);
      if (current !== id) return;
      if (url) URL.revokeObjectURL(url);
      image.src = url = URL.createObjectURL(blob);
      if (photos[at + 1]) load(photos[at + 1].id).catch(() => {});
    } catch (error) { if (current === id) feedback.textContent = error.message; }
  }
  node.onkeydown = event => { const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]; if (by) step(by); };
  node.onclose = () => { current = undefined; image.removeAttribute("src"); };
  let from;
  const stage = node.firstChild;
  stage.onpointerdown = event => { from = event.isPrimary && event.target === image ? [event.clientX, event.clientY] : undefined; };
  stage.onpointerup = event => {
    if (!from) return;
    const across = event.clientX - from[0], down = event.clientY - from[1];
    from = undefined;
    if (Math.abs(across) > 45 && Math.abs(across) > Math.abs(down) * 1.5) step(across < 0 ? 1 : -1);
  };
  node.show = show;
  // Draws the buttons again, and moves on when the open photo was removed.
  node.refresh = () => {
    if (!node.open) return;
    const photos = list();
    show(photos.some(photo => photo.id === current) ? current : photos[Math.min(place, photos.length - 1)]?.id);
  };
  document.body.append(node);
  return node;
}
