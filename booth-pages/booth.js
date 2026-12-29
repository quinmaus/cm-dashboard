// The pages for people who make booths.
import { button, download, el, fileName, link, photo, picture, plural, post, qrCode } from "./common.js";
import { packs } from "./dares.js";
import { samplePhotos } from "./sample.js";
import { applyFilter, drawStrip, filters, layouts, themes } from "./strip.js";
import { zip } from "./zip.js";

const byId = id => document.getElementById(id);
const status = byId("status"), editorStatus = byId("editor-status"), dialog = byId("dialog"), panel = byId("panel");
const tabs = ["design", "setup", "strips"];

// The open booth: { id, revision, open, booth, kiosk, wall, count, bytes }.
let current, tab = "design", dirty = false, strips, view, saving = false;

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
    el("div", { className: "booth-actions" }, confirm, button("Cancel", () => dialog.close())));
  dialog.showModal();
}
const copyButton = (text, name, feedback = editorStatus) => button("Copy link", async () => {
  try {
    await navigator.clipboard.writeText(text);
    feedback.textContent = name + " copied.";
  } catch { feedback.textContent = "Copy this link: " + text; }
});

// ---- The list of booths ----

function drawList({ booths, bytes, room }) {
  byId("booth-list").replaceChildren(...booths.sort((a, b) => b.updated - a.updated).map(booth => {
    const theme = themes[booth.theme];
    const cover = el("div", { className: "booth-cover" }, booth.last ? photo(booth.last, "") : el("span", { textContent: "No strips yet" }));
    cover.style.background = theme.stage.back;
    cover.style.color = theme.stage.ink;
    return el("li", { className: "card" }, cover, el("div", {},
      el("a", { href: "?open=" + booth.id, textContent: booth.title, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(booth.id, booth.count ? "strips" : "design");
      } }),
      el("p", { textContent: plural(booth.count, "strip") }), badge(booth.open)));
  }), ...(booths.length ? [] : [el("li", { className: "card booth-none", textContent: "You have no booths yet. Make one for your next party." })]));
  byId("room").textContent = bytes ? "Your strips use " + Math.max(1, Math.round(bytes / 1e6)) + " MB of " + Math.round(room / 1e6) + " MB." : "";
}
const badge = open => el("span", { className: "booth-badge" + (open ? " on" : ""), textContent: open ? "Open" : "Closed" });

byId("new-booth").onclick = event => work(event.currentTarget, "Creating…", async () => {
  current = await api("create", { booth: { title: "My party", caption: new Date().toLocaleDateString(undefined, { dateStyle: "long" }),
    theme: cmLayout.setting("theme"), layout: "four", countdown: 3, filters: ["none", "mono", "vintage", "candy"], packs: ["silly", "party"], own: [],
    surprise: true, stickers: true, sound: true, wall: false } });
  strips = undefined;
  go(current.id);
}, status);

// ---- Moving between pages ----

const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");
function go(id, next = "design") {
  if (!leave(id)) return;
  history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "design" && { tab: next }) }) : location.pathname);
  route();
}
async function route() {
  const query = new URLSearchParams(location.search), id = query.get("open"), here = view = {};
  tab = tabs.includes(query.get("tab")) ? query.get("tab") : "design";
  byId("home").hidden = Boolean(id);
  byId("editor").hidden = !id;
  document.title = "Photo booth | CM Apps";
  if (!id) {
    current = strips = undefined;
    setDirty(false);
    status.textContent = "Loading your booths…";
    try {
      const list = await api("list");
      if (here !== view) return;
      drawList(list);
      status.textContent = "";
    } catch (error) { if (here === view) status.textContent = error.message; }
    return;
  }
  if (current?.id !== id) {
    current = strips = undefined;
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
  ({ design: drawDesign, setup: drawSetup, strips: drawStrips })[tab]();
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

// ---- The top of a booth's page ----

function setDirty(value) {
  dirty = value;
  const save = byId("save");
  if (save) save.textContent = value ? "Save changes" : "Saved";
  save?.classList.toggle("primary", value);
}
async function save() {
  // Typing while a save is on its way stays unsaved, so it isn't lost.
  if (saving) throw new Error("Still saving. Try again in a moment.");
  saving = true;
  const { id, revision, booth } = current, before = JSON.stringify(booth);
  try {
    const saved = await api("save", { id, revision, booth });
    if (current?.id !== id) return;
    const same = JSON.stringify(current.booth) === before;
    current = { ...saved, booth: current.booth };
    drawHead();
    setDirty(!same);
  } finally { saving = false; }
}
function drawHead() {
  const { id, booth, open, count } = current;
  byId("editor-title").textContent = document.title = booth.title || "Untitled";
  const state = byId("editor-state");
  state.replaceWith(Object.assign(badge(open), { id: "editor-state" }));
  byId("tab-strips").textContent = "Strips" + (count ? " (" + count + ")" : "");
  const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved. A booth that is already running picks this up between groups."; }));
  saveButton.id = "save";
  const openButton = button(open ? "Close booth" : "Open booth", () => work(openButton, open ? "Closing…" : "Opening…", async () => {
    const { booth: editing } = current;
    current = { ...await api("open", { id, open: !open }), booth: editing };
    drawHead();
    return open ? "Closed. Guests keep the strips they have, and can’t take new ones." : "Open. Guests can take photos.";
  }));
  byId("editor-actions").replaceChildren(saveButton, openButton,
    button("Delete", () => ask("Delete this booth?", (count ? "This also deletes " + plural(count, "strip") + " for you and your guests. " : "") + "You can’t undo it.",
      "Delete", async () => {
        await api("delete", { id });
        setDirty(false);
        go();
      }), "booth-delete"));
  setDirty(dirty);
}

// ---- Design ----

function drawDesign() {
  const { booth } = current;
  const strip = el("canvas", { className: "booth-preview", role: "img", "aria-label": "Preview of a strip with drawn people" });
  // Drawing the preview waits a moment, so typing stays quick.
  let timer;
  const preview = () => {
    clearTimeout(timer);
    timer = setTimeout(() => drawStrip(strip, { ...booth, title: booth.title || "Your party" }, samplePhotos(layouts[booth.layout].cells.length,
      canvas => applyFilter(canvas, booth.filters[0] || "none"))), 60);
  };
  const changed = () => { setDirty(true); preview(); };
  const field = (title, node, help) => el("label", { className: "booth-field" }, title, node, help && el("small", { textContent: help }));
  const text = (name, maxLength) => el("input", { value: booth[name], maxLength, oninput: event => {
    booth[name] = event.target.value;
    if (name === "title") byId("editor-title").textContent = booth.title || "Untitled";
    changed();
  } });
  const check = (title, name, help) => el("label", { className: "booth-check" },
    el("input", { type: "checkbox", checked: booth[name], onchange: event => { booth[name] = event.target.checked; changed(); } }),
    el("span", {}, title, help && el("small", { textContent: help })));
  const several = (title, name, choices, help) => el("fieldset", {}, el("legend", { textContent: title }), help && el("p", { textContent: help }),
    el("div", { className: "booth-choices" }, ...Object.entries(choices).map(([value, choice]) => el("label", { className: "booth-check" },
      el("input", { type: "checkbox", checked: booth[name].includes(value), onchange: event => {
        booth[name] = Object.keys(choices).filter(other => other === value ? event.target.checked : booth[name].includes(other));
        changed();
      } }), choice.title))));

  const pictured = (name, choices, draw) => el("div", { className: "booth-tiles " + name }, ...Object.entries(choices).map(([value, choice]) =>
    el("label", {}, el("input", { type: "radio", name, value, checked: booth[name] === value, onchange: () => { booth[name] = value; changed(); } }),
      draw(value, choice), el("span", { textContent: choice.title }), choice.about && el("small", { textContent: choice.about }))));
  const people = samplePhotos(3);
  const themeTile = (value, theme) => {
    // The bottom of a real strip shows the theme's paper, art and lettering.
    const strip = el("canvas"), node = el("canvas", { width: 400, height: 260 });
    drawStrip(strip, { theme: value, layout: "three", title: theme.title, caption: "" }, people);
    node.getContext("2d").drawImage(strip, 0, 1880, 800, 520, 0, 0, 400, 260);
    return node;
  };
  const layoutTile = (value, layout) => {
    const canvas = el("canvas", { width: layout.width / 20, height: layout.height / 20 }), paper = canvas.getContext("2d");
    paper.scale(.05, .05);
    paper.fillStyle = "#fff";
    paper.fillRect(0, 0, layout.width, layout.height);
    paper.fillStyle = "#7fa79a";
    for (const cell of layout.cells) paper.fillRect(cell.x, cell.y, cell.width, cell.height);
    return canvas;
  };
  const countdown = el("select", { onchange: () => { booth.countdown = Number(countdown.value); changed(); } },
    ...[3, 5, 10].map(value => new Option(value + " seconds", value, false, booth.countdown === value)));
  const own = el("textarea", { rows: 4, value: booth.own.join("\n"), placeholder: "Do Uncle Ray’s dance\nEveryone point at the birthday kid", oninput: () => {
    booth.own = own.value.split("\n").filter(dare => dare.trim());
    changed();
  } });
  const card = (title, ...children) => el("section", { className: "card" }, el("h3", { textContent: title }), ...children);
  panel.replaceChildren(el("div", { className: "booth-design" }, el("div", {},
    card("On the strip", field("Name", text("title", 40)), field("Second line (optional)", text("caption", 60))),
    card("Theme", pictured("theme", themes, themeTile)),
    card("Strip", pictured("layout", layouts, layoutTile)),
    card("Pose dares", el("p", { textContent: "A dare shows before each photo. Leave everything empty for a plain booth." }),
      several("Sets", "packs", packs), field("Your own, one per line", own),
      check("Surprise snap", "surprise", "One photo goes off before the countdown ends.")),
    card("In the booth", several("Looks guests can pick", "filters", filters, "The first one is used at the start."),
      field("Countdown", countdown), check("Stickers and drawing", "stickers"), check("Sounds", "sound"),
      check("Party wall", "wall", "New strips can show on a TV or projector. The link is under Set up."))),
    el("aside", {}, strip)));
  preview();
}

// ---- Set up ----

function drawSetup() {
  const { id, kiosk, wall, booth } = current;
  const place = (title, about, kind, code, open) => {
    const url = link(kind, code);
    const field = el("input", { value: url, readOnly: true, "aria-label": title + " link", onfocus: () => field.select() });
    return el("section", { className: "card booth-link" }, qrCode(url, "QR code for: " + title), el("div", {}, el("h3", { textContent: title }),
      ...about.map(textContent => el("p", { textContent })), field,
      el("div", { className: "booth-actions" }, Object.assign(copyButton(url, title + " link"), { className: "primary" }),
        el("a", { href: url, target: "_blank", rel: "noopener", textContent: open }))));
  };
  panel.replaceChildren(
    place("The booth", ["Scan this with the iPad or tablet that will be the booth, or send yourself the link. Then tap “Turn on the camera” and “Start the booth”.",
      "Try it at the party’s spot first, with the lights as they will be."], "booth", kiosk, "Open it here"),
    booth.wall ? place("Party wall", ["Open this on a TV, projector or laptop. New strips pop up by themselves. Anyone with this link can see the newest 24 strips."], "wall", wall, "Open the wall")
      : el("section", { className: "card" }, el("h3", { textContent: "Party wall" }), el("p", { textContent: "Show new strips on a TV or projector. Turn on Party wall under Design to get its link." })),
    el("section", { className: "card" }, el("h3", { textContent: "Before the party" }), el("ul", {},
      el("li", { textContent: "Plug the iPad in. The booth keeps its screen on." }),
      el("li", { textContent: "On an iPad, turn on Guided Access in Settings, Accessibility, so guests can’t leave the booth." }),
      el("li", { textContent: "If the Wi-Fi drops, the booth keeps working. Strips wait on the iPad and send later, so leave the page open until the note at the bottom is gone." }),
      el("li", { textContent: "Guests don’t need an account. Each code opens only that group’s strip." }))),
    el("section", { className: "card" }, el("h3", { textContent: "New links" }), el("p", { textContent: "If someone has the booth’s link who shouldn’t, make new ones. The old booth and wall links stop working. Strips keep theirs." }),
      button("Make new links", () => ask("Make new links?", "The device that is running the booth now has to open the new link. Strips still waiting on it won’t be sent.", "Make new links", async () => {
        const { booth: editing } = current;
        current = { ...await api("links", { id }), booth: editing };
        drawSetup();
      }))));
}

// ---- Strips ----

const when = at => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const stamp = ({ at }, index) => {
  const date = new Date(at), two = value => String(value).padStart(2, "0");
  return fileName(current.booth.title) + " " + date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) + " " + two(index + 1) + ".jpg";
};

async function drawStrips() {
  const here = view, { id } = current;
  const list = el("ul", { className: "booth-strips" }), actions = el("div", { className: "booth-actions" });
  panel.replaceChildren(actions, list);
  const load = async () => {
    const [result, details] = await Promise.all([api("strips", { id }), api("get", { id })]);
    if (here !== view) return;
    strips = result.strips;
    current = { ...current, count: details.count, bytes: details.bytes };
    byId("tab-strips").textContent = "Strips" + (strips.length ? " (" + strips.length + ")" : "");
    draw();
  };
  const refresh = button("Refresh", () => work(refresh, "Loading strips…", load));
  const draw = () => {
    const all = strips.length > 0 && button("Download all", () => work(all, "Getting " + plural(strips.length, "strip") + "…", async () => {
      const files = [];
      // Oldest first, so the numbers follow the party.
      for (const [index, strip] of strips.toReversed().entries()) {
        editorStatus.textContent = "Getting strip " + (index + 1) + " of " + strips.length + "…";
        files.push({ name: stamp(strip, index), blob: await picture(strip.code), date: new Date(strip.at) });
      }
      download(await zip(files), fileName(current.booth.title) + ".zip");
      return "Downloaded " + plural(files.length, "strip") + ".";
    }), "primary");
    actions.replaceChildren(...[all, refresh].filter(Boolean));
    list.replaceChildren(...strips.map((strip, index) => {
      const open = el("button", { type: "button", "aria-label": "Open strip from " + when(strip.at), onclick: () => look(index) }, photo(strip.code, ""));
      open.style.setProperty("--ratio", layouts[strip.layout].width / layouts[strip.layout].height);
      return el("li", {}, open, el("small", { textContent: new Date(strip.at).toLocaleTimeString(undefined, { timeStyle: "short" }) }));
    }));
    if (!strips.length) list.append(el("li", { className: "card booth-none", textContent: "No strips yet. They show up here as soon as guests finish them." }));
  };
  function look(index) {
    const strip = strips[index], feedback = el("p", { role: "status" });
    const save = button("Download", () => work(save, "Downloading…", async () => {
      download(await picture(strip.code), stamp(strip, strips.length - 1 - index));
    }, feedback), "primary");
    const move = (text, to) => Object.assign(button(text, () => look(to)), { disabled: !strips[to] });
    const image = photo(strip.code, "Photo strip from " + when(strip.at), false);
    image.style.setProperty("--ratio", layouts[strip.layout].width / layouts[strip.layout].height);
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: when(strip.at) }), el("div", { className: "booth-look" }, image, el("div", {},
      el("p", { textContent: "Send this strip to a guest again:" }), qrCode(link("strip", strip.code), "QR code that opens this strip"),
      el("div", { className: "booth-actions" }, copyButton(link("strip", strip.code), "Link", feedback), save), feedback,
      el("div", { className: "booth-actions" }, move("Newer", index - 1), move("Older", index + 1)),
      el("div", { className: "booth-actions" }, button("Delete", () => ask("Delete this strip?", "Your guests’ link to it stops working too. You can’t undo it.", "Delete", async () => {
        await api("remove", { id, strips: [strip.code] });
        await load();
      }), "booth-delete"), button("Close", () => dialog.close())))));
    if (!dialog.open) dialog.showModal();
  }
  if (strips) draw();
  editorStatus.textContent = strips ? "" : "Loading strips…";
  try { await load(); if (here === view) editorStatus.textContent = ""; }
  catch (error) { if (here === view) editorStatus.textContent = error.message; }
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
status.textContent = "Opening Photo booth…";
try {
  const session = await cmSession.load();
  if (!session) {
    status.replaceChildren("Photo booth is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    byId("sign-in").hidden = false;
  } else {
    byId("sign-out").hidden = byId("library").hidden = false;
    route();
  }
} catch (error) {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
}
