// The page guests open from the album's link or code: see everyone's photos and add their own.
import { button, download, el, follow, newKey, photoName, picture, plural, post, upload, wait } from "./common.js";
import { careful, choose, chooser, take, viewer, wall } from "./gallery.js";
import { shrink } from "./shrink.js";
import { dress } from "./themes.js";

const phoneLike = matchMedia("(pointer: coarse)").matches;

export async function guest(code) {
  const page = document.getElementById("show");
  page.className = "guest";
  const note = el("p", { className: "alone", role: "status", textContent: "Opening the album…" });
  page.replaceChildren(note);

  // This key is how the album knows which photos came from this device.
  const place = "cm-apps.album." + code.split("-")[0];
  let me = {};
  try { me = JSON.parse(localStorage.getItem(place) || "{}"); } catch { /* Start again. */ }
  me.guest ||= newKey(16);
  me.name ||= "";
  const remember = () => {
    try {
      localStorage.setItem(place, JSON.stringify(me));
      if (me.name) localStorage.setItem("cm-apps.album-name", me.name);
    } catch { /* Private windows may not allow it. */ }
  };
  remember();

  const load = () => post("album", { code, guest: me.guest });
  let album;
  while (!album) {
    try { album = { code, ...await load() }; }
    catch (error) {
      note.textContent = error.message;
      if (!error.retry) return;
      await wait(4000);
    }
  }
  const liked = new Set(album.liked);

  // ---- The page ----
  const banner = el("header", { className: "banner" }), title = el("h1"), date = el("p", { className: "date" }), welcome = el("p", { className: "welcome" });
  const many = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const camera = el("input", { type: "file", accept: "image/*", hidden: true });
  camera.setAttribute("capture", "environment");
  for (const input of [many, camera]) input.onchange = () => { add([...input.files]); input.value = ""; };
  const adding = el("div", { className: "actions" }, button("Add photos", () => start(many), "big"), phoneLike && button("Take a photo", () => start(camera), "big second"));
  const closed = el("p", { className: "closed", textContent: "This album is closed to new photos. You can still look and save." });
  const small = el("p", { className: "small" });
  const progress = el("section", { className: "progress", hidden: true, "aria-label": "Adding photos" });
  const count = el("p", { className: "count" });
  const grid = wall(album, id => look.show(id));
  const menu = chooser(album, () => draw());
  const list = () => choose(album.photos, menu.value);
  const empty = el("p", { className: "none" });
  const look = viewer(album, list, (photo, { load, feedback, name }) => {
    const mine = album.me && photo.person === album.me;
    const heart = photo.shown && button((liked.has(photo.id) ? "♥ " : "♡ ") + photo.likes, async () => {
      const like = !liked.has(photo.id);
      try {
        photo.likes = (await post("like", { code, guest: me.guest, photo: photo.id, like })).likes;
        liked[like ? "add" : "delete"](photo.id);
        draw();
      } catch (error) { feedback.textContent = error.message; }
    }, "heart");
    if (heart) {
      heart.dataset.tool = "like";
      heart.setAttribute("aria-pressed", String(liked.has(photo.id)));
      heart.setAttribute("aria-label", "Like, " + plural(photo.likes, "like"));
    }
    const save = button("Save", async () => {
      save.disabled = true;
      try {
        const file = new File([await load(photo.id)], photoName(album.album.title, name, photo.taken), { type: "image/jpeg" });
        // On phones, sharing is how a photo gets into the camera roll.
        if (phoneLike && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
        else { download(file, file.name); feedback.textContent = "Saved to your downloads."; }
      } catch (error) { if (error.name !== "AbortError") feedback.textContent = error.name === "NotAllowedError" ? "Tap Save again." : error.message; }
      save.disabled = false;
    });
    save.dataset.tool = "save";
    return [heart, save, mine && careful("Remove", "Remove for everyone?", async node => {
      node.disabled = true;
      try {
        await post("remove-mine", { code, guest: me.guest, photo: photo.id });
        take(album, { gone: photo.id });
        draw();
      } catch (error) { feedback.textContent = error.message; node.disabled = false; }
    })];
  });
  page.replaceChildren(banner, el("div", { className: "body" }, progress, el("div", { className: "bar" }, count, menu), empty, grid,
    el("footer", { className: "small" }, "Anyone with this link can see these photos. To have one taken down, ask the host.")), many, camera);
  banner.append(el("div", {}, title, date, welcome, adding, closed, small));

  let coverShown;
  async function cover() {
    const { cover } = album.album;
    if (cover === coverShown) return;
    coverShown = cover;
    if (!cover) { banner.classList.remove("pictured"); banner.style.backgroundImage = ""; return; }
    try {
      const url = URL.createObjectURL(await picture(code, cover));
      if (coverShown !== cover) return;
      banner.style.backgroundImage = "linear-gradient(#0003, #000b), url(" + url + ")";
      banner.classList.add("pictured");
    } catch { coverShown = undefined; }
  }
  function draw() {
    const { album: face, photos, people } = album;
    dress(page, face.theme);
    document.title = title.textContent = face.title;
    date.textContent = face.date;
    welcome.textContent = face.note;
    adding.hidden = !face.open;
    closed.hidden = face.open;
    small.replaceChildren(...(me.name ? ["Adding as " + me.name + ". ", button("Change name", () => askName(), "link")] : []),
      ...(face.approve && face.open ? [" The host looks at new photos before they show."] : []));
    const guests = new Set(photos.map(photo => photo.person)).size;
    count.textContent = photos.length ? plural(photos.length, "photo") + " from " + (guests === 1 ? "1 person" : guests + " people") : "";
    menu.hidden = !photos.length;
    menu.refresh();
    empty.textContent = photos.length ? "" : face.open ? "No photos yet. Add the first one." : "There are no photos in this album.";
    grid.show(list());
    look.refresh();
    cover();
  }
  draw();

  async function reload() {
    try {
      const fresh = await load();
      Object.assign(album, fresh);
      liked.clear();
      for (const id of fresh.liked) liked.add(id);
      draw();
      return true;
    } catch (error) {
      if (error.retry) return;
      // The link was replaced, or the album was deleted.
      stop();
      if (look.open) look.close();
      note.textContent = error.message;
      page.replaceChildren(note);
    }
  }
  const stop = follow(code, news => take(album, news) ? draw() : reload(), async () => {
    if (await reload()) location.reload();
  });

  // ---- Names ----
  function askName(next) {
    const field = el("input", { value: me.name || localStorage.getItem("cm-apps.album-name") || "", maxLength: 40, required: true, autocomplete: "name", name: "name" });
    const feedback = el("p", { role: "status" }), done = el("button", { type: "submit", className: "big", textContent: next ? "Continue" : "Save" });
    const form = el("form", {}, el("h2", { textContent: next ? "Who’s adding photos?" : "Your name" }), el("label", {}, "Your name", field),
      el("p", { className: "small", textContent: "Everyone with the album sees it next to your photos." }), feedback, el("div", { className: "actions" }, done, button("Cancel", () => dialog.close())));
    const dialog = el("dialog", { className: "ask", onclose: () => dialog.remove() }, form);
    form.onsubmit = async event => {
      event.preventDefault();
      const name = field.value.replace(/\s+/g, " ").trim();
      if (!name) return;
      if (next) {
        me.name = name;
        remember();
        dialog.close();
        draw();
        // Straight away, because browsers only open the photo picker from a tap.
        return next();
      }
      done.disabled = true;
      try {
        await post("name", { code, guest: me.guest, name });
        me.name = name;
        remember();
        dialog.close();
        draw();
      } catch (error) { feedback.textContent = error.message; done.disabled = false; }
    };
    page.append(dialog);
    dialog.showModal();
  }
  const start = input => me.name ? input.click() : askName(() => input.click());

  // ---- Adding photos ----
  let queue = [], total = 0, sent = 0, running = false, failed = [];
  addEventListener("beforeunload", event => { if (running) event.preventDefault(); });
  function report(text) {
    progress.hidden = false;
    progress.replaceChildren(el("p", { role: "status", textContent: text }), running && el("progress", { max: total, value: sent + failed.length, "aria-label": "Photos added" }),
      ...(failed.length ? [el("ul", {}, ...failed.map(({ name, reason }) => el("li", { textContent: name + ": " + reason })))] : []),
      ...(running ? [] : [button("OK", () => { progress.hidden = true; })]));
  }
  async function add(files) {
    if (!files.length) return;
    queue.push(...files);
    total += files.length;
    if (running) return;
    running = true;
    while (queue.length) {
      const file = queue.shift(), id = newKey(16);
      const step = "Adding photo " + (sent + failed.length + 1) + " of " + total + "…";
      report(step + " Keep this page open.");
      let ready;
      try { ready = await shrink(file); }
      catch (error) { failed.push({ name: file.name, reason: error.message }); continue; }
      for (let tries = 0; ; tries++) {
        try {
          const { photo } = await upload({ code, guest: me.guest, name: me.name, photo: id, ...ready });
          album.me ||= photo?.person;
          if (photo) take(album, { photo, name: me.name });
          sent += 1;
          draw();
          break;
        } catch (error) {
          if (error.retry) {
            report(error.message + " Your photos are still here and will be sent. Keep this page open.");
            await Promise.race([wait(Math.min(3000 + tries * 3000, 30000)), new Promise(done => addEventListener("online", done, { once: true }))]);
            report(step + " Keep this page open.");
            continue;
          }
          failed.push({ name: file.name, reason: error.message });
          // The rest would be turned down for the same reason.
          if (error.full || error.closed) for (const left of queue.splice(0)) failed.push({ name: left.name, reason: "not sent" });
          break;
        }
      }
    }
    running = false;
    const waiting = album.album.approve && sent;
    report(!sent ? "No photos were added." : "Added " + plural(sent, "photo") + "." + (waiting ? " " + (sent === 1 ? "It shows" : "They show") + " for everyone once the host says yes." : " Thank you!"));
    if (sent && !failed.length) window.cmConfetti?.rain();
    total = sent = 0;
    failed = [];
  }
}
