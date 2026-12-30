// The pages for people who make albums.
import { button, download, el, follow, link, photoName, picture, plural, post, qrCode, thumb } from "./common.js";
import { careful, choose, chooser, take, viewer, wall } from "./gallery.js";
import { themes } from "./themes.js";
import { zip } from "./zip.js";

const byId = id => document.getElementById(id);
const status = byId("status"), editorStatus = byId("editor-status"), dialog = byId("dialog"), panel = byId("panel");
const tabs = ["photos", "share", "settings"];

// The open album: { id, revision, open, album, cover, code, live, count, bytes, waiting }.
let current, tab = "photos", dirty = false, view, saving = false, leaveAlbum = () => {};

async function api(action, value = {}) {
  try { return await post(action, value, sessionStorage.getItem("cm-apps.session")); }
  catch (error) {
    if (error.message !== "Sign in again.") throw error;
    // This renews a session that ran out while the page was open.
    await cmSession.request("account");
    return post(action, value, sessionStorage.getItem("cm-apps.session"));
  }
}
async function work(control, busy, run, feedback = editorStatus) {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = busy;
  try { feedback.textContent = await run() || ""; }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}
function ask(title, message, action, run) {
  const feedback = el("p", { role: "status" });
  const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
    el("div", { className: "album-actions" }, confirm, button("Cancel", () => dialog.close())));
  dialog.showModal();
}
const badge = open => el("span", { className: "album-badge" + (open ? " on" : ""), textContent: open ? "Open" : "Closed" });

// ---- The list of albums ----

function drawList({ albums, bytes, room }) {
  byId("album-list").replaceChildren(...albums.sort((a, b) => b.updated - a.updated).map(album => {
    const cover = el("div", { className: "album-cover" }, album.cover ? thumb(album.code, album.cover, "") : el("span", { textContent: "No photos yet" }));
    const { back, top, ink } = themes[album.theme].colors;
    cover.style.background = "linear-gradient(" + top + ", " + back + ")";
    cover.style.color = ink;
    return el("li", { className: "card" }, cover, el("div", {},
      el("a", { href: "?open=" + album.id, textContent: album.title, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(album.id, album.count ? "photos" : "share");
      } }),
      el("p", { textContent: [album.date, plural(album.count, "photo"), album.waiting && album.waiting + " waiting for you"].filter(Boolean).join(" · ") }), badge(album.open)));
  }), ...(albums.length ? [] : [el("li", { className: "card album-none", textContent: "You have no albums yet. Make one for your next event." })]));
  byId("room").textContent = bytes ? "Your photos use " + Math.max(1, Math.round(bytes / 1e6)) + " MB of " + Math.round(room / 1e6) + " MB." : "";
}

byId("new-album").onclick = () => {
  const name = el("input", { maxLength: 60, required: true, placeholder: "Maya’s 16th birthday" }), feedback = el("p", { role: "status" });
  const make = el("button", { type: "submit", className: "primary", textContent: "Make album" });
  const form = el("form", { onsubmit: event => {
    event.preventDefault();
    work(make, "Making your album…", async () => {
      current = await api("create", { album: { title: name.value, date: new Date().toLocaleDateString(undefined, { dateStyle: "long" }), note: "",
        theme: cmLayout.setting("theme"), approve: false } });
      dialog.close();
      go(current.id, "share");
    }, feedback);
  } }, el("h2", { id: "dialog-heading", textContent: "New album" }), el("label", { className: "album-field" }, "What’s the event?", name), feedback,
    el("div", { className: "album-actions" }, make, button("Cancel", () => dialog.close())));
  dialog.replaceChildren(form);
  dialog.showModal();
};

// ---- Moving between pages ----

const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");
function go(id, next = "photos") {
  if (!leave(id)) return;
  history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "photos" && { tab: next }) }) : location.pathname);
  route();
}
async function route() {
  const query = new URLSearchParams(location.search), id = query.get("open"), here = view = {};
  tab = tabs.includes(query.get("tab")) ? query.get("tab") : "photos";
  byId("home").hidden = Boolean(id);
  byId("editor").hidden = !id;
  document.title = "Shared album | CM Apps";
  leaveAlbum();
  leaveAlbum = () => {};
  if (!id) {
    current = undefined;
    setDirty(false);
    status.textContent = "Loading your albums…";
    try {
      const list = await api("list");
      if (here !== view) return;
      drawList(list);
      status.textContent = "";
    } catch (error) { if (here === view) status.textContent = error.message; }
    return;
  }
  if (current?.id !== id) {
    current = undefined;
    setDirty(false);
    byId("editor-title").textContent = "";
    byId("editor-state").hidden = true;
    byId("editor-actions").replaceChildren();
    panel.replaceChildren();
    editorStatus.textContent = "Opening…";
    try {
      const loaded = await api("get", { id });
      if (here !== view) return;
      current = loaded;
    } catch (error) {
      if (here === view) editorStatus.textContent = error.message;
      return;
    }
  }
  editorStatus.textContent = "";
  drawHead();
  for (const node of document.querySelectorAll("[data-tab]")) {
    const selected = node.dataset.tab === tab;
    node.setAttribute("aria-selected", String(selected));
    node.tabIndex = selected ? 0 : -1;
  }
  panel.setAttribute("aria-labelledby", "tab-" + tab);
  ({ photos: drawPhotos, share: drawShare, settings: drawSettings })[tab]();
}
addEventListener("popstate", () => {
  const id = new URLSearchParams(location.search).get("open");
  if (leave(id)) route();
  else history.pushState(null, "", "?" + new URLSearchParams({ open: current.id, tab }));
});
addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });
byId("back").onclick = event => { event.preventDefault(); go(); };
for (const node of document.querySelectorAll("[data-tab]")) {
  node.onclick = () => current && go(current.id, node.dataset.tab);
  node.onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step || !current) return;
    const next = tabs[(tabs.indexOf(node.dataset.tab) + step + tabs.length) % tabs.length];
    go(current.id, next);
    byId("tab-" + next).focus();
  };
}

// ---- The top of an album's page ----

function setDirty(value) {
  dirty = value;
  const save = byId("save");
  if (save) save.textContent = value ? "Save changes" : "Saved";
  save?.classList.toggle("primary", value);
}
// Settings that are being typed stay when something else about the album changes.
const keep = fresh => { current = { ...fresh, album: dirty ? current.album : fresh.album }; };
async function save() {
  if (saving) throw new Error("Still saving. Try again in a moment.");
  saving = true;
  const { id, revision, album } = current, before = JSON.stringify(album);
  try {
    const saved = await api("save", { id, revision, album });
    if (current?.id !== id) return;
    const same = JSON.stringify(current.album) === before;
    current = { ...saved, album: same ? saved.album : current.album };
    setDirty(!same);
    drawHead();
  } finally { saving = false; }
}
function drawHead() {
  const { id, album, open, count, waiting } = current;
  byId("editor-title").textContent = document.title = album.title || "Untitled";
  byId("editor-state").replaceWith(Object.assign(badge(open), { id: "editor-state" }));
  byId("tab-photos").textContent = "Photos" + (count ? " (" + count + ")" : "");
  const openButton = button(open ? "Close to new photos" : "Open to new photos", () => work(openButton, open ? "Closing…" : "Opening…", async () => {
    keep(await api("open", { id, open: !open }));
    drawHead();
    return open ? "Closed. Guests can still look and save, but not add photos." : "Open. Guests can add photos.";
  }));
  byId("editor-actions").replaceChildren(el("a", { className: "album-button", href: link("album", current.code), target: "_blank", rel: "noopener", textContent: "Open the album" }), openButton,
    button("Delete album", () => ask("Delete this album?", (count ? "This also deletes " + plural(count, "photo") + " for you and your guests. Download them first if you want to keep them. " : "") + "You can’t undo it.",
      "Delete", async () => {
        await api("delete", { id });
        setDirty(false);
        go();
      }), "delete"));
}

// ---- Photos ----

async function drawPhotos() {
  const here = view, { id, code } = current;
  // "album" in here is what guests see of the settings. gallery.js uses its cover.
  const album = { code, host: true, me: 0, photos: [], people: {}, album: { cover: current.cover } };
  const waitingBox = el("section", { className: "card album-waiting", hidden: true }), actions = el("div", { className: "album-actions" }), empty = el("p", { className: "card album-none", hidden: true });
  const menu = chooser(album, () => draw());
  const list = () => [...album.photos.filter(photo => !photo.shown).sort((a, b) => a.at - b.at), ...choose(album.photos.filter(photo => photo.shown), menu.value)];
  const shown = wall(album, photo => look.show(photo)), pending = wall(album, photo => look.show(photo));
  const forget = photo => { take(album, { gone: photo }); draw(); };
  const approve = async photos => {
    await api("approve", { id, photos });
    for (const photo of album.photos) if (photos.includes(photo.id)) photo.shown = 1;
    draw();
  };
  const look = viewer(album, list, (photo, { load, feedback, name }) => {
    const save = button("Download", () => work(save, "Downloading…", async () => { download(await load(photo.id), photoName(current.album.title, name, photo.taken)); }, feedback));
    const isCover = album.album.cover === photo.id;
    const cover = button(isCover ? "Stop using as cover" : "Use as cover", () => work(cover, "Saving…", async () => {
      keep(await api("cover", { id, photo: isCover ? "" : photo.id }));
      album.album = { ...album.album, cover: current.cover };
      draw();
      return isCover ? "" : "This photo is now at the top of the album.";
    }, feedback));
    const yes = button("Add to the album", () => work(yes, "Adding…", async () => {
      const next = list().find(other => !other.shown && other.id !== photo.id);
      await approve([photo.id]);
      if (next) look.show(next.id);
    }, feedback), "primary");
    return [photo.shown ? cover : yes, save, careful("Delete", "Delete for everyone?", node => work(node, "Deleting…", async () => {
      await api("remove", { id, photos: [photo.id] });
      forget(photo.id);
    }, feedback))];
  });
  const stop = follow(current.live, news => {
    if (!take(album, news)) return load();
    if (news.album) { current = { ...current, open: news.album.open, cover: news.album.cover }; drawHead(); }
    draw();
  }, () => load());
  leaveAlbum = () => { stop(); look.close(); look.remove(); };
  panel.replaceChildren(waitingBox, actions, empty, shown);

  const all = button("Download all", () => work(all, "Getting your photos…", async () => {
    const photos = album.photos.filter(photo => photo.shown).sort((a, b) => a.taken - b.taken), files = [];
    for (const [index, photo] of photos.entries()) {
      if (here !== view) return;
      editorStatus.textContent = "Getting photo " + (index + 1) + " of " + photos.length + "…";
      // Numbered in the order they were taken.
      const number = String(index + 1).padStart(3, "0");
      files.push({ name: photoName("", album.people[photo.person], photo.taken, number), blob: await picture(code, photo.id), date: new Date(photo.taken) });
    }
    download(await zip(files), photoName(current.album.title, "", Date.now()).replace(/ \d{4}-\d\d-\d\d\.jpg$/, "") + ".zip");
    return "Downloaded " + plural(files.length, "photo") + ".";
  }), "primary");
  function draw() {
    const pendingPhotos = album.photos.filter(photo => !photo.shown).sort((a, b) => a.at - b.at), rest = album.photos.filter(photo => photo.shown);
    current.count = album.photos.length;
    current.waiting = pendingPhotos.length;
    byId("tab-photos").textContent = "Photos" + (album.photos.length ? " (" + album.photos.length + ")" : "");
    waitingBox.hidden = !pendingPhotos.length;
    if (pendingPhotos.length) {
      const everyone = button("Add all", () => work(everyone, "Adding…", () => approve(pendingPhotos.map(photo => photo.id))), "primary");
      waitingBox.replaceChildren(el("div", { className: "album-heading" }, el("h3", { textContent: plural(pendingPhotos.length, "photo") + " waiting for you" }), everyone),
        el("p", { textContent: "Guests can’t see these yet. Open one to add or delete it." }), pending);
    }
    pending.show(pendingPhotos);
    actions.replaceChildren(...(rest.length ? [all, menu] : []));
    menu.refresh();
    empty.hidden = Boolean(album.photos.length);
    empty.textContent = "No photos yet. Share the link or code, and photos show up here as guests add them.";
    shown.show(choose(rest, menu.value));
    look.refresh();
  }
  async function load() {
    try {
      const result = await api("photos", { id });
      if (here !== view) return;
      Object.assign(album, result);
      editorStatus.textContent = "";
      draw();
    } catch (error) { if (here === view) editorStatus.textContent = error.message; }
  }
  editorStatus.textContent = "Loading photos…";
  await load();
}

// ---- Share ----

function drawShare() {
  const { id, code, album } = current;
  const place = (title, about, kind, open, extra) => {
    const url = link(kind, code);
    const field = el("input", { value: url, readOnly: true, "aria-label": title + " link", onfocus: () => field.select() });
    const copy = button("Copy link", async () => {
      try {
        await navigator.clipboard.writeText(url);
        editorStatus.textContent = title + " link copied.";
      } catch { editorStatus.textContent = "Copy this link: " + url; }
    }, "primary");
    return el("section", { className: "card album-link" }, qrCode(url, "QR code for: " + title), el("div", {}, el("h3", { textContent: title }),
      el("p", { textContent: about }), field, el("div", { className: "album-actions" }, copy, extra, el("a", { href: url, target: "_blank", rel: "noopener", textContent: open }))));
  };
  const print = button("Print a sign", () => {
    byId("sign").replaceChildren(el("h1", { textContent: album.title }), el("p", { textContent: "Add your photos to our album" }), qrCode(link("album", code), "QR code that opens the album"),
      el("p", { textContent: "Point your phone’s camera at the code. You don’t need an app or an account." }), el("p", { className: "sign-link", textContent: link("album", code).replace("https://", "") }));
    window.print();
  });
  const renew = button("Make a new link", () => ask("Make a new link?", "The old link and code stop working for everyone, including signs you printed. Photos stay in the album.", "Make a new link", async () => {
    keep(await api("link", { id }));
    drawShare();
    editorStatus.textContent = "The album has a new link and code.";
  }));
  panel.replaceChildren(
    place("Guests", "Send this link, or let people scan the code. They can see the album, add their own photos and save the ones they like. They don’t need an account.", "album", "See what guests see", print),
    place("Big screen", "Open this on a TV, projector or laptop. It plays the photos as a slideshow, and new ones show up by themselves with a code to scan.", "screen", "Open the big screen"),
    el("section", { className: "card" }, el("h3", { textContent: "Link sent to the wrong person?" }), el("p", { textContent: "Anyone with the link can see the album. A new link shuts out everyone who has the old one." }), renew));
}

// ---- Settings ----

function drawSettings() {
  const { album } = current;
  const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved. Guests see the change right away."; }));
  saveButton.id = "save";
  const changed = () => setDirty(true);
  const text = (title, name, maxLength, help, tag = "input") => el("label", { className: "album-field" }, title, el(tag, { value: album[name], maxLength, oninput: event => {
    album[name] = event.target.value;
    if (name === "title") byId("editor-title").textContent = album.title || "Untitled";
    changed();
  } }), help && el("small", { textContent: help }));
  const looks = el("div", { className: "album-tiles" }, ...Object.entries(themes).map(([value, theme]) => {
    const sample = el("div", { className: "album-sample" }, el("b", { textContent: theme.title }), el("i", {}));
    const { back, top, ink, button: color } = theme.colors;
    sample.style.background = "linear-gradient(" + top + ", " + back + ")";
    sample.style.color = ink;
    sample.style.fontFamily = theme.font;
    sample.lastChild.style.background = color;
    return el("label", {}, el("input", { type: "radio", name: "theme", value, checked: album.theme === value, onchange: () => { album.theme = value; changed(); } }), sample);
  }));
  panel.replaceChildren(
    el("section", { className: "card" }, el("h3", { textContent: "At the top of the album" }), text("Name", "title", 60), text("Date or place (optional)", "date", 60),
      text("Welcome note (optional)", "note", 300, "Guests see it when they open the album.", "textarea"),
      el("p", { textContent: "To put a photo at the top, open it under Photos and choose Use as cover." })),
    el("fieldset", { className: "card" }, el("legend", { textContent: "Look" }), looks),
    el("section", { className: "card" }, el("h3", { textContent: "New photos" }), el("label", { className: "album-check" },
      el("input", { type: "checkbox", checked: album.approve, onchange: event => { album.approve = event.target.checked; changed(); } }),
      el("span", {}, "I look at each photo first", el("small", { textContent: "New photos wait under Photos until you add them. Photos already in the album stay." })))),
    el("div", { className: "album-actions album-save" }, saveButton));
  setDirty(dirty);
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async event => {
  if (!leave()) return;
  event.target.disabled = true;
  await cmSession.request("signout").catch(() => {});
  cmSession.clear();
  setDirty(false);
  location.href = location.pathname;
};
status.textContent = "Opening Shared album…";
try {
  const session = await cmSession.load();
  if (!session) {
    status.replaceChildren("Shared album is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    byId("sign-in").hidden = false;
  } else {
    byId("sign-out").hidden = byId("library").hidden = false;
    route();
  }
} catch (error) {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
}
