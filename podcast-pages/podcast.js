import { CATEGORIES, COLORS, LANGUAGES, LIMITS, day, drawShow, drawStyles, length } from "./show.js";
import { meetStudio } from "./from-audio.js";

const PUBLIC = "https://listen.charlesmaus.com";
const byId = id => document.getElementById(id);
const status = byId("status"), detailsForm = byId("details-form"), episodeForm = byId("episode-form"), publishingForm = byId("publishing-form");
let owner = false, show = null, cover = "";
const covers = new Map();

const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (textContent, onclick, values) => make("button", { type: "button", textContent, onclick, ...values });
const megabytes = bytes => (bytes < 10e6 ? (bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6)) + " MB";
const count = (number, one, many = one + "s") => number + " " + (number === 1 ? one : many);
const bare = name => name.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, LIMITS.title);

// Podcasts are stored by the Worker in podcast/, which checks this app's session itself.
async function post(path, headers, body, signal) {
  let response;
  try { response = await fetch(PUBLIC + path, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers, body, signal }); }
  catch (error) { if (signal?.aborted) throw error; throw new Error("Could not reach Podcast. Check your connection and try again."); }
  if (!response.ok) throw new Error("Could not reach Podcast. Try again.");
  return response.json();
}
async function signedIn(send) {
  const token = () => sessionStorage.getItem("cm-apps.session");
  let reply = await send(token());
  if (reply.error === "Sign in again.") {
    // This renews the session when the shared sign-in is still active.
    await cmSession.request("account");
    reply = await send(token());
  }
  if (reply.error) throw new Error(reply.error);
  return reply;
}
const api = (action, value) => signedIn(token => post("/api", { "Content-Type": "application/json" }, JSON.stringify({ token, action, value })));

// Asks for a second click instead of opening a browser popup.
function confirmFirst(control, question, run) {
  const label = control.textContent;
  let timer;
  const reset = () => { delete control.dataset.confirm; control.textContent = label; };
  control.onclick = () => {
    if ("confirm" in control.dataset) { clearTimeout(timer); reset(); return run(); }
    control.dataset.confirm = "";
    control.textContent = question;
    timer = setTimeout(reset, 4000);
  };
  return control;
}
async function busy(controls, feedback, run) {
  controls = [controls].flat();
  if (controls.some(control => control.disabled)) return;
  for (const control of controls) control.disabled = true;
  feedback.textContent = "";
  try { await run(); }
  catch (error) { feedback.textContent = error.message; }
  finally { for (const control of controls) control.disabled = false; }
}
for (const dialog of document.querySelectorAll(".podcast dialog")) dialog.querySelector("[data-close]").onclick = () => dialog.close();

// ---- The list of podcasts ----

const publicLink = slug => make("a", { href: PUBLIC + "/" + slug, target: "_blank", rel: "noopener", textContent: "listen.charlesmaus.com/" + slug });
const stateOf = ({ blocked, live }) => blocked ? "Taken down by the owner of CM Apps" : live ? "Published" : "Not published";
function showUsed(used) {
  for (const id of ["space", "show-space"]) byId(id).textContent = used ? "Your episodes use " + megabytes(used) + " of " + megabytes(LIMITS.person) + "." : "";
}
async function refresh() {
  const result = await api("list");
  owner = result.owner;
  showUsed(result.used);
  byId("shows").replaceChildren(...result.shows.map(item => make("li", {}, make("div", {}, button(item.title, () => openShow(item.id), { className: "podcast-link" }),
    make("p", { textContent: stateOf(item) + " · " + count(item.episodes, "episode") + (item.plays ? " · " + count(item.plays, "play") : "") }), ...(item.live && !item.blocked ? [publicLink(item.slug)] : [])),
    button("Open", () => openShow(item.id), { ariaLabel: "Open " + item.title }))));
  if (!result.shows.length) byId("shows").append(make("li", { textContent: "You haven’t made a podcast yet. Choose New podcast to start." }));
  byId("new").disabled = result.shows.length >= LIMITS.shows;
  if (owner) showAll(await api("all-list"));
}
function showAll({ shows, used, limit }) {
  byId("all").hidden = false;
  byId("all-space").textContent = "Everyone’s episodes use " + megabytes(used) + " of the " + megabytes(limit) + " set aside for Podcast.";
  byId("all-shows").replaceChildren(...shows.map(item => {
    const change = button(item.blocked ? "Allow again" : "Take down");
    const run = () => busy(change, status, async () => showAll(await api("all-block", { id: item.id, blocked: !item.blocked })));
    if (item.blocked) change.onclick = run; else confirmFirst(change, "Click again to take down", run);
    return make("li", {}, make("div", {}, make("strong", { textContent: item.title }), make("p", { textContent: item.email + " · " + count(item.public, "episode") + (item.blocked ? " · Taken down" : "") }), ...(item.blocked ? [] : [publicLink(item.slug)])), change);
  }));
  if (!shows.length) byId("all-shows").append(make("li", { textContent: "Nobody has published a podcast yet." }));
}

// ---- One podcast ----

// Covers are private until the podcast is published, so they load through the signed-in session.
async function coverOf({ id, cover }) {
  if (!cover) return "";
  if (!covers.has(cover)) covers.set(cover, URL.createObjectURL(new Blob([Uint8Array.from(atob((await api("cover-get", { id })).data), character => character.charCodeAt(0))], { type: "image/jpeg" })));
  return covers.get(cover);
}
function drawCover(box, address, title, color) {
  box.style.background = COLORS[color].tone;
  box.replaceChildren(address ? make("img", { src: address, alt: "" }) : [...title.trim()][0]?.toUpperCase() || "?");
}
async function openShow(id, more = true) {
  status.textContent = "Opening…";
  try {
    await use(await api("get", { id }));
    status.textContent = "";
    if (more && location.search !== "?show=" + id) history.pushState(null, "", "?show=" + id);
    if (waiting) editEpisode();
  } catch (error) { status.textContent = error.message; }
}
async function use(next) {
  const fresh = show?.id !== next.id;
  show = next;
  byId("library").hidden = true;
  byId("show").hidden = false;
  if (fresh) scrollTo(0, 0);
  const { about, live, blocked, slug } = show;
  byId("show-title").textContent = about.title;
  byId("show-state").textContent = blocked ? "The owner of CM Apps took this podcast down." : live ? "Published. Anyone with the link can listen." : "Not published. Only you can see it.";
  byId("show-link").hidden = !live || blocked;
  if (slug) byId("show-link").querySelector("a").replaceWith(publicLink(slug));
  byId("publish").hidden = blocked;
  byId("publish").textContent = live ? "Change address" : "Publish podcast";
  byId("publish").classList.toggle("primary", !live);
  byId("unpublish").hidden = !live;
  byId("new-episode").disabled = show.list.length >= LIMITS.episodes;
  showUsed(show.used);
  drawEpisodes();
  cover = "";
  drawCover(byId("cover"), "", about.title, about.color);
  const address = await coverOf(show).catch(() => "");
  if (show === next) drawCover(byId("cover"), cover = address, about.title, about.color);
}
function drawEpisodes() {
  byId("episodes").replaceChildren(...show.list.map(episode => {
    const facts = [episode.published && day(episode.published), length(episode.seconds), episode.size && megabytes(episode.size), episode.published && count(episode.plays, "play") + (episode.plays > episode.month ? ", " + episode.month + " in the past 30 days" : "")];
    const change = episode.live ? button("Unpublish", () => busy(change, status, async () => use(await api("episode-publish", { id: episode.id, live: false }))))
      : button("Publish", () => busy(change, status, () => publishEpisode(episode.id)), { disabled: !episode.sound });
    const remove = confirmFirst(button("Delete"), "Click again to delete", () => busy(remove, status, async () => use(await api("episode-delete", { id: episode.id }))));
    const edit = button("Edit", () => editEpisode(episode));
    for (const control of [change, remove, edit]) control.title = control.textContent + " “" + episode.title + "”";
    const on = episode.live && show.live && !show.blocked;
    return make("li", {}, make("div", {}, make("strong", { textContent: episode.title }), make("p", {}, make("span", { className: "podcast-tag" + (on ? " on" : ""), textContent: on ? "Public" : episode.live ? "Public once the podcast is published" : "Draft" }),
      episode.sound ? facts.filter(Boolean).join(" · ") : "No sound yet")), make("div", { className: "podcast-row" }, change, edit, remove));
  }));
  if (!show.list.length) byId("episodes").append(make("li", { textContent: "There are no episodes yet." }));
}
// The first episode to go public also needs the podcast's address.
async function publishEpisode(id) {
  await use(await api("episode-publish", { id, live: true }));
  if (!show.live && !show.blocked) askToPublish();
  else if (!show.blocked) { status.textContent = "Published. It’s on your podcast’s page now."; window.cmConfetti?.rain(); }
}

function leave() {
  show = null;
  byId("show").hidden = true;
  byId("library").hidden = false;
  return refresh();
}
byId("back").onclick = event => busy(event.currentTarget, status, async () => { await leave(); history.pushState(null, "", location.pathname); });
addEventListener("popstate", () => {
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  const id = new URLSearchParams(location.search).get("show");
  if (id) openShow(id, false); else if (show) leave().catch(error => { status.textContent = error.message; });
});
async function copy(control, text) {
  const label = control.textContent;
  try { await navigator.clipboard.writeText(text); control.textContent = "Copied"; setTimeout(() => { control.textContent = label; }, 2000); }
  catch { status.textContent = "Copy this: " + text; }
}
byId("copy-link").onclick = event => copy(event.currentTarget, PUBLIC + "/" + show.slug);
byId("copy-feed").onclick = event => copy(event.currentTarget, PUBLIC + "/" + show.slug + "/feed.xml");
confirmFirst(byId("unpublish"), "Click again to take down", () => busy(byId("unpublish"), status, async () => use(await api("unpublish", { id: show.id }))));
confirmFirst(byId("delete"), "Click again to delete the podcast and every episode", () => busy(byId("delete"), status, async () => {
  await api("delete", { id: show.id });
  await leave();
  history.replaceState(null, "", location.pathname);
}));
byId("see").onclick = () => {
  byId("preview").showModal();
  const page = byId("preview").querySelector("iframe").contentDocument;
  page.documentElement.lang = "en";
  page.head.replaceChildren(make("style", { textContent: drawStyles(show.about) }));
  page.body.innerHTML = drawShow(show.about, show.list.filter(({ live }) => live), { cover });
};

// ---- Publishing ----

const slugFor = title => title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 50).replace(/-+$/, "");
function askToPublish() {
  byId("publishing-heading").textContent = show.live ? "Change the address" : "Publish this podcast";
  publishingForm.elements.slug.value = show.slug || slugFor(show.about.title);
  byId("publishing-status").textContent = "";
  byId("publishing").showModal();
}
byId("publish").onclick = askToPublish;
publishingForm.onsubmit = event => {
  event.preventDefault();
  busy(event.submitter, byId("publishing-status"), async () => {
    const slug = publishingForm.elements.slug.value = slugFor(publishingForm.elements.slug.value);
    await use(await api("publish", { id: show.id, slug }));
    byId("publishing").close();
    status.textContent = show.list.some(({ live }) => live) ? "Published. Copy the link to share it." : "Published. Now publish an episode so there’s something to hear.";
    window.cmConfetti?.rain();
  });
};

// ---- A podcast's details ----

for (const [name, options] of [["category", CATEGORIES.map(name => [name, name])], ["language", Object.entries(LANGUAGES)], ["color", Object.entries(COLORS).map(([id, { title }]) => [id, title])]]) {
  detailsForm.elements[name].append(...options.map(([value, textContent]) => make("option", { value, textContent })));
}
// A picture that was just chosen, null for one that was removed, and undefined to keep what is there.
let picture, editing;
const drawChosen = () => {
  const address = picture ? picture.address : picture === null || !editing ? "" : cover;
  drawCover(byId("cover-preview"), address, detailsForm.elements.title.value, detailsForm.elements.color.value);
  byId("cover-remove").hidden = !address;
};
function editDetails(edited) {
  editing = edited;
  const about = edited?.about || { title: "", author: "", description: "", email: "", category: "Education", language: "en", color: cmLayout.setting("color"), explicit: false, listed: false };
  for (const [name, value] of Object.entries(about)) detailsForm.elements[name][typeof value === "boolean" ? "checked" : "value"] = value;
  byId("details-heading").textContent = edited ? "Podcast details" : "New podcast";
  byId("details-status").textContent = "";
  picture = undefined;
  drawChosen();
  byId("details").showModal();
}
byId("new").onclick = () => editDetails();
byId("edit").onclick = () => editDetails(show);
detailsForm.elements.title.oninput = detailsForm.elements.color.onchange = drawChosen;
byId("cover-remove").onclick = () => { picture = null; drawChosen(); };
byId("cover-file").onchange = event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) busy(event.target, byId("details-status"), async () => { picture = await square(file); drawChosen(); });
};
// Podcast apps want a square JPEG, 1400 to 3000 pixels wide. Drawing it again also removes where and when it was taken.
async function square(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("This picture can’t be opened. Try a JPEG or PNG."); }
  const side = Math.min(bitmap.width, bitmap.height), canvas = make("canvas", { width: 1400, height: 1400 }), context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 1400, 1400);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 1400, 1400);
  bitmap.close();
  let blob;
  for (const quality of [.88, .75, .6, .4]) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob?.size <= 950000) break;
  }
  if (!blob || blob.size > 1e6) throw new Error("This picture is too detailed to save. Try another one.");
  return { blob, address: URL.createObjectURL(blob) };
}
const base64 = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(",")[1]); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
detailsForm.onsubmit = event => {
  event.preventDefault();
  busy(event.submitter, byId("details-status"), async () => {
    const about = Object.fromEntries([...detailsForm.elements].filter(field => field.name).map(field => [field.name, field.type === "checkbox" ? field.checked : field.value]));
    const made = !editing;
    // Kept, so trying again after the cover fails doesn't make a second podcast.
    let saved = editing = await api("save", { id: editing?.id, about });
    if (picture !== undefined) {
      saved = await api("cover-save", { id: saved.id, data: picture && await base64(picture.blob) });
      if (picture) covers.set(saved.cover, picture.address);
      picture = undefined;
    }
    await use(saved);
    byId("details").close();
    if (made) {
      history.pushState(null, "", "?show=" + saved.id);
      if (waiting) editEpisode();
    } else status.textContent = "Saved.";
  });
};

// ---- An episode ----

const player = byId("sound-player"), soundName = byId("sound-name");
let chosen = null, current = null, sending = null, waiting = null;
function setPlayer(source) {
  if (player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
  player.hidden = !source;
  if (source) player.src = source; else { player.removeAttribute("src"); player.load(); }
}
function choose(file) {
  chosen = file;
  soundName.textContent = file.name + ", " + megabytes(file.size);
  setPlayer(URL.createObjectURL(file));
  if (!episodeForm.elements.title.value.trim()) episodeForm.elements.title.value = bare(file.name);
}
function editEpisode(episode) {
  current = episode;
  chosen = null;
  episodeForm.reset();
  byId("episode-heading").textContent = episode ? "Edit episode" : "New episode";
  byId("episode-status").textContent = "";
  byId("episode-publish").hidden = Boolean(episode?.live);
  byId("episode-save").textContent = episode?.live ? "Save" : "Save as draft";
  soundName.textContent = "";
  setPlayer();
  if (episode) {
    episodeForm.elements.title.value = episode.title;
    episodeForm.elements.notes.value = episode.notes;
    if (episode.sound) {
      soundName.textContent = [length(episode.seconds), megabytes(episode.size)].filter(Boolean).join(", ");
      api("sound-link", { sound: episode.sound }).then(({ path }) => { if (current === episode && !chosen) setPlayer(PUBLIC + path); }).catch(() => {});
    }
  } else if (waiting) choose(waiting);
  byId("episode").showModal();
}
byId("new-episode").onclick = () => editEpisode();
const wrong = file => !/\.(mp3|m4a)$/i.test(file.name) && !["audio/mpeg", "audio/mp4", "audio/x-m4a"].includes(file.type) ? "Use an MP3 or M4A sound. Audio studio can save other sounds as MP3."
  : file.size > LIMITS.sound ? "This sound is " + megabytes(file.size) + ". It can be up to " + megabytes(LIMITS.sound) + "." : "";
byId("sound-file").onchange = event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  byId("episode-status").textContent = wrong(file);
  if (!wrong(file)) choose(file);
};
byId("episode").onclose = () => { sending?.abort(); setPlayer(); };
byId("episode").oncancel = event => { if (sending) event.preventDefault(); };
addEventListener("beforeunload", event => { if (sending || waiting) event.preventDefault(); });

const lengthOf = file => new Promise(resolve => {
  const sound = new Audio(), done = seconds => { clearTimeout(timer); URL.revokeObjectURL(sound.src); resolve(Number.isFinite(seconds) ? Math.round(seconds) : 0); }, timer = setTimeout(done, 8000);
  sound.preload = "metadata";
  sound.onloadedmetadata = () => done(sound.duration);
  sound.onerror = () => done();
  sound.src = URL.createObjectURL(file);
});
// Sends the sound in parts, so a short break in the connection doesn't start it over.
async function send(episode, file) {
  const { signal } = sending = new AbortController(), bar = byId("sending").querySelector("progress");
  bar.value = 0;
  byId("sending").hidden = false;
  try {
    const { sound, part } = await api("sound-start", { episode, size: file.size, seconds: await lengthOf(file) });
    for (let at = 0, tries = 0; at < file.size;) {
      signal.throwIfAborted();
      try {
        await signedIn(token => post("/upload/" + sound + "/" + at / part, { "Content-Type": "application/octet-stream", Authorization: token }, file.slice(at, at + part), signal));
        at += part;
        tries = 0;
        bar.value = Math.min(1, at / file.size);
      } catch (error) {
        if (signal.aborted || ++tries > 3) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * tries));
      }
    }
    return await api("sound-finish", { sound });
  } catch (error) { throw signal.aborted ? new Error("The sound wasn’t sent.") : error; }
  finally { sending = null; byId("sending").hidden = true; }
}
episodeForm.onsubmit = event => {
  event.preventDefault();
  const publish = event.submitter?.value === "publish", { title, notes } = episodeForm.elements;
  busy([byId("episode-publish"), byId("episode-save"), byId("sound-file")], byId("episode-status"), async () => {
    if (publish && !chosen && !current?.sound) throw new Error("Choose a sound to publish this episode.");
    let saved = await api("episode-save", { id: current?.id, show: show.id, title: title.value, notes: notes.value });
    const { episode } = saved;
    // Kept, so trying again after a sound fails doesn't make a second episode.
    current = saved.list.find(({ id }) => id === episode);
    if (chosen) {
      const file = chosen;
      try { saved = await send(episode, file); }
      catch (error) { await use(saved); throw error; }
      chosen = null;
      if (file === waiting) gone();
    }
    await use(saved);
    byId("episode").close();
    if (publish) await publishEpisode(episode); else status.textContent = "Saved.";
  });
};

// ---- Sounds sent from Audio studio ----

function gone() { waiting = null; byId("waiting").hidden = true; }
function arrived(file) {
  if (wrong(file)) return wrong(file);
  waiting = file;
  byId("waiting").replaceChildren("“" + bare(file.name) + "” from Audio studio is ready. Open the podcast it belongs to, or make a new one. ", button("Discard", gone));
  byId("waiting").hidden = false;
  if (show && !document.querySelector("dialog[open]")) editEpisode();
  return "";
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { waiting = null; cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Podcast is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  byId("sign-out").hidden = false;
  meetStudio(arrived, problem => { status.textContent = problem; });
  const id = new URLSearchParams(location.search).get("show");
  if (id) return openShow(id, false);
  byId("library").hidden = false;
  await refresh();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = sessionStorage.getItem("cm-apps.session") !== null;
});
