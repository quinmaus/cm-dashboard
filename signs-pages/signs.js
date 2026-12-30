// The app where signs are made and put on screens. The screens themselves use tv.html, and never sign in.
const { size, draw, active } = window.cmSigns;
const byId = id => document.getElementById(id);
const session = window.cmSession;
const status = byId("status"), editor = byId("editor"), dialog = byId("dialog");
const phone = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const FONTS = { plain: "Plain", serif: "Serif", round: "Rounded", poster: "Poster" };
const COLORS = [["Forest", "#12332b", "#ffffff", "#8fd6b4"], ["Paper", "#fffdf5", "#1d2b27", "#b3431f"], ["Night", "#10131c", "#ffffff", "#ffd54a"],
  ["Ocean", "#0b3c5d", "#ffffff", "#7fd1ff"], ["Berry", "#5a1236", "#ffffff", "#ffb3d1"], ["Sunshine", "#ffd23f", "#2a2205", "#a3262a"],
  ["Sky", "#e3f2fd", "#0d2b45", "#1565c0"], ["Chalkboard", "#2b2f2c", "#f6f3e8", "#f2b84b"]];
const look = (index, font = "plain") => ({ back: COLORS[index][1], ink: COLORS[index][2], accent: COLORS[index][3], font });
const base = { title: "", text: "", clock: false, picture: null, place: "back" };
const STARTS = {
  slide: ["Slide", "A title with a few words and a picture", { ...base, name: "Welcome", kind: "slide", title: "Welcome!", text: "We’re glad you’re here.", look: look(0) }],
  menu: ["Menu", "Items with prices, in sections", { ...base, name: "Menu", kind: "menu", title: "Menu", look: look(7, "serif"), sections: [
    { name: "Drinks", items: [{ name: "Lemonade", price: "$2", note: "" }, { name: "Hot chocolate", price: "$3", note: "With marshmallows" }] },
    { name: "Snacks", items: [{ name: "Cookie", price: "$1", note: "" }, { name: "Popcorn", price: "$2", note: "" }] }] }],
  notice: ["Notice", "Big words that are easy to read far away", { ...base, name: "Notice", kind: "notice", title: "Please use the side door", text: "Thank you!", look: look(5) }],
  event: ["Schedule", "What happens and when", { ...base, name: "Today’s schedule", kind: "menu", title: "Today", clock: true, look: look(3), sections: [
    { name: "", items: [{ name: "Doors open", price: "6:00", note: "" }, { name: "Dinner", price: "6:30", note: "" }, { name: "Music", price: "7:30", note: "Main room" }] }] }],
  hours: ["Opening hours", "Days and times", { ...base, name: "Opening hours", kind: "menu", title: "Open", look: look(1), sections: [
    { name: "", items: [{ name: "Monday to Friday", price: "9 to 5", note: "" }, { name: "Saturday", price: "10 to 2", note: "" }, { name: "Sunday", price: "Closed", note: "" }] }] }],
  picture: ["Picture", "One picture that fills the screen", { ...base, name: "Picture", kind: "picture", place: "fill", look: look(2) }]
};
let studio = { signs: [], screens: [] }, dirty = false, leave = null;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return node;
}
const button = (text, onclick, props) => el("button", { type: "button", textContent: text, onclick, ...props });
const field = (label, control, props) => el("label", { className: "signs-field", ...props }, label, control);
const copyOf = value => JSON.parse(JSON.stringify(value));
const pictureUrl = id => window.CM_SIGNS_API + "picture/" + studio.studio + "/" + id;

async function api(action, value) {
  const post = async () => {
    let response;
    try {
      response = await fetch(window.CM_SIGNS_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, value, token: sessionStorage.getItem("cm-apps.session"), phone: phone.matches }) });
    } catch { throw Error("Could not reach Digital signs. Check your connection and try again."); }
    if (!response.ok) throw Error("Digital signs is unavailable. Try again.");
    const result = await response.json();
    if (result.error) throw Error(result.error);
    return studio = result;
  };
  try { return await post(); }
  catch (error) {
    if (error.message !== "Sign in again.") throw error;
    // This renews a session that ran out while the page was open.
    await session.request("account");
    return post();
  }
}
async function work(control, run, feedback, busy = "") {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = busy;
  try { feedback.textContent = await run() || ""; }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}
function openDialog(heading, ...content) {
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: heading }), ...content);
  if (!dialog.open) dialog.showModal();
}
function confirmFirst(heading, text, action, run) {
  const feedback = el("p", { role: "status" });
  const yes = button(action, () => work(yes, async () => {
    await run();
    dialog.close();
  }, feedback, "Working…"), { className: "primary" });
  openDialog(heading, el("p", { textContent: text }), feedback, el("div", { className: "signs-actions" }, yes, button("Cancel", () => dialog.close())));
}

// ---- Small copies of signs ----

// Signs are drawn apart from the page, so that the app's design can't change how they look.
const sheet = new CSSStyleSheet();
const seen = new ResizeObserver(entries => { for (const { target } of entries) target.redraw?.(); });
// Draws again whenever its size changes. set() shows another sign.
function preview(sign, turned) {
  const stage = el("div"), node = el("div", { className: "signs-preview", "aria-hidden": "true" });
  stage.style.cssText = "position:absolute;top:0;left:0;transform-origin:0 0";
  const inside = node.attachShadow({ mode: "open" });
  inside.adoptedStyleSheets = [sheet];
  inside.append(stage);
  let before = "";
  node.redraw = () => {
    const width = node.clientWidth;
    if (!width) return;
    const area = turned ? size(1080, 1920) : size(1920, 1080);
    const now = width + JSON.stringify(sign) + turned;
    if (now === before) return;
    before = now;
    stage.replaceChildren();
    stage.style.transform = "scale(" + width / area.width + ")";
    draw(stage, sign, area.width, area.height, pictureUrl);
  };
  node.set = (next, nextTurned = turned) => {
    sign = next;
    turned = nextTurned;
    node.classList.toggle("turned", turned);
    node.redraw();
  };
  node.classList.toggle("turned", turned);
  seen.observe(node);
  return node;
}

// ---- Home ----

const go = search => {
  history.pushState(null, "", search || "./");
  route();
};
const follow = search => event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  go(search);
};
const ago = at => {
  const minutes = Math.floor((Date.now() - at) / 60000);
  return minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : minutes < 1440 ? Math.floor(minutes / 60) + " hr ago" : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
};
const signOf = id => studio.signs.find(sign => sign.id === id);
const listNames = items => {
  const names = items.slice(0, 3).map(item => signOf(item.sign)?.name).filter(Boolean);
  return names.join(", ") + (items.length > 3 ? " and " + (items.length - 3) + " more" : "");
};

function drawHome() {
  byId("screen-list").replaceChildren(...studio.screens.map(screen => el("li", {},
    el("div", {}, el("a", { href: "?screen=" + screen.id, textContent: screen.name, onclick: follow("?screen=" + screen.id) }),
      el("p", { textContent: screen.items.length ? "Shows " + listNames(screen.items) : "Nothing to show yet. Open it to add signs." })),
    el("span", { className: "signs-badge" + (screen.online ? " on" : ""), textContent: screen.online ? "Online" : "Offline, last seen " + ago(screen.seen) }))));
  if (!studio.screens.length) byId("screen-list").append(el("li", { className: "signs-none", textContent: "A screen can be any TV, tablet or computer with a web browser. Connect one to get started." }));
  byId("sign-list").replaceChildren(...studio.signs.map(sign => {
    const on = studio.screens.filter(screen => screen.items.some(item => item.sign === sign.id)).map(screen => screen.name);
    return el("li", {}, el("a", { href: "?sign=" + sign.id, onclick: follow("?sign=" + sign.id) }, preview(sign, false), el("strong", { textContent: sign.name })),
      el("p", { textContent: on.length ? "On " + on.join(", ") : "Not on a screen" }));
  }));
  if (!studio.signs.length) byId("sign-list").append(el("li", { className: "signs-none", textContent: "Signs you make show up here." }));
  const notice = studio.notice, box = byId("notice-now");
  box.hidden = !notice;
  byId("notice").hidden = Boolean(notice) || !studio.screens.length;
  if (notice) {
    const stop = button("Stop notice", () => work(stop, async () => {
      await api("notice", { text: "" });
      drawHome();
    }, status), { className: "primary" });
    box.replaceChildren(el("div", {}, el("strong", { textContent: "Every screen shows a notice" }), el("p", { textContent: "“" + notice.text + "”" +
      (notice.until ? " It ends at " + new Date(notice.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + "." : "") })), stop);
  }
}
async function loadHome() {
  try {
    await api("open");
    if (byId("home").hidden) return;
    drawHome();
    byId("library").hidden = false;
    status.textContent = "";
  } catch (error) { status.textContent = error.message; }
}
// Shows which screens are online without a reload.
setInterval(() => { if (!document.hidden && !byId("home").hidden && !byId("library").hidden && !dialog.open) loadHome(); }, 60000);

byId("connect").addEventListener("click", () => {
  const feedback = el("p", { role: "status" });
  const code = el("input", { name: "code", required: true, maxLength: 9, autocomplete: "off", autocapitalize: "characters", spellcheck: false, className: "signs-code" });
  const name = el("input", { name: "name", maxLength: 40, required: true, autocomplete: "off", placeholder: "Front desk" });
  const save = el("button", { type: "submit", textContent: "Connect" });
  openDialog("Connect a screen", el("form", { className: "signs-form", onsubmit: event => {
    event.preventDefault();
    work(save, async () => {
      const { id } = await api("screen-connect", { code: code.value, name: name.value });
      dialog.close();
      go("?screen=" + id);
    }, feedback, "Connecting…");
  } }, el("ol", {}, el("li", {}, "On the screen, open its web browser and go to ", el("strong", { textContent: location.host + "/tv" }), "."), el("li", { textContent: "Type the code that it shows here." })),
  field("Code on the screen", code), field("Name for the screen", name), feedback, el("div", { className: "signs-actions" }, save, button("Cancel", () => dialog.close()))));
  code.focus();
});

byId("notice").addEventListener("click", () => {
  const feedback = el("p", { role: "status" });
  const text = el("textarea", { maxLength: 200, rows: 3, required: true, placeholder: "The show starts in 5 minutes" });
  const minutes = el("select", {}, ...[[5, "5 minutes"], [15, "15 minutes"], [60, "1 hour"], [0, "Until I stop it"]].map(([value, label]) => el("option", { value, textContent: label })));
  minutes.value = "15";
  const save = el("button", { type: "submit", textContent: "Show it now" });
  openDialog("Send a notice", el("form", { className: "signs-form", onsubmit: event => {
    event.preventDefault();
    work(save, async () => {
      await api("notice", { text: text.value, minutes: Number(minutes.value) });
      dialog.close();
      drawHome();
    }, feedback, "Sending…");
  } }, el("p", { textContent: "It covers the signs on every connected screen right away, in big white letters on red." }), field("Message", text), field("Show it for", minutes),
  feedback, el("div", { className: "signs-actions" }, save, button("Cancel", () => dialog.close()))));
});

byId("new-sign").addEventListener("click", () => openDialog("Make a sign", el("div", { className: "signs-starts" }, ...Object.entries(STARTS).map(([id, [name, about, sign]]) =>
  el("button", { type: "button", onclick: () => { dialog.close(); go("?sign=new&from=" + id); } }, preview(sign, false), el("strong", { textContent: name }), el("span", { textContent: about })))),
el("div", { className: "signs-actions" }, button("Cancel", () => dialog.close()))));

// ---- Leaving with changes ----

function changed(on = true) {
  dirty = on;
  const note = editor.querySelector(".signs-unsaved");
  if (note) note.hidden = !on;
}
function askToLeave(next) {
  if (!dirty) return next();
  confirmFirst("Leave without saving?", "Your changes to this page will be lost.", "Leave", async () => {
    changed(false);
    next();
  });
}
addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });
addEventListener("popstate", () => {
  if (!dirty) return route();
  const wanted = location.search;
  history.pushState(null, "", leave);
  askToLeave(() => go(wanted));
});
const saveBar = save => el("div", { className: "signs-actions" }, el("span", { className: "signs-unsaved", hidden: true, textContent: "Not saved yet" }), save);
const editorTop = (title, save) => el("header", { className: "signs-top" },
  el("a", { href: "./", textContent: "← All signs", onclick: event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    askToLeave(() => go(""));
  } }), el("div", { className: "signs-heading" }, el("h1", { id: "editor-title", tabIndex: -1, textContent: title }),
    save && saveBar(save)));

// ---- One sign ----

// Makes a picture small enough to store, and keeps see-through parts see-through.
async function shrink(file) {
  let image;
  try { image = await createImageBitmap(file); }
  catch { throw Error("This picture can’t be opened here. Use a JPEG, PNG or WebP picture."); }
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d", { willReadFrequently: true });
  let clear = null;
  for (let side = 1920; side >= 600; side = Math.round(side * .75)) {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (clear === null) {
      clear = false;
      if (file.type !== "image/jpeg") {
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        for (let index = 3; index < data.length && !clear; index += 4) clear = data[index] < 250;
      }
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, clear ? "image/png" : "image/jpeg", .85));
    if (blob && blob.size <= 1000000) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = () => reject(Error("This picture can’t be read."));
        reader.readAsDataURL(blob);
      });
    }
  }
  throw Error("This picture is too detailed to make small enough. Try a different one.");
}

function editSign(id, from) {
  const saved = id === "new" ? null : signOf(id);
  if (id !== "new" && !saved) return missing("This sign was deleted.");
  const sign = copyOf(saved || (STARTS[from] || STARTS.slide)[2]);
  let turned = false;
  const feedback = el("p", { role: "status" });
  const shown = preview(sign, turned);
  const update = () => {
    changed();
    shown.set(sign);
  };
  const typed = (tag, key, props) => el(tag, { value: sign[key], ...props, oninput: event => { sign[key] = event.target.value; update(); } });

  const save = button(saved ? "Save" : "Save sign", () => work(save, async () => {
    if (!sign.name.trim()) {
      name.focus();
      return "Give the sign a name.";
    }
    const { id: made } = await api("sign-save", { id: saved?.id, sign });
    changed(false);
    if (!saved) {
      history.replaceState(null, "", "?sign=" + made);
      route();
      if (studio.screens.length) chooseScreens(made);
      return;
    }
    const on = studio.screens.filter(screen => screen.items.some(item => item.sign === made)).length;
    return on ? "Saved. Your screens change in a few seconds." : "Saved.";
  }, feedback, "Saving…"), { className: "primary" });

  const name = typed("input", "name", { maxLength: 60, autocomplete: "off" });
  const words = el("section", { className: "card signs-form" }, el("h2", { textContent: "Words" }), field("Title", typed("input", "title", { maxLength: 120, autocomplete: "off" })));
  if (sign.kind === "menu") words.append(menuFields(sign, update));
  words.append(field(sign.kind === "menu" ? "Small print" : "Text", typed("textarea", "text", { maxLength: 600, rows: sign.kind === "menu" ? 2 : 4 })),
    el("label", { className: "signs-check" }, el("input", { type: "checkbox", checked: sign.clock, onchange: event => { sign.clock = event.target.checked; update(); } }), "Show the time in the corner"));

  // The picture
  const file = el("input", { type: "file", accept: "image/*", hidden: true, onchange: () => {
    const chosen = file.files[0];
    file.value = "";
    if (chosen) work(add, async () => {
      sign.picture = (await api("picture-add", { data: await shrink(chosen) })).picture;
      drawPicture();
      update();
    }, pictureStatus, "Adding the picture…");
  } });
  const add = button("", () => file.click()), pictureStatus = el("p", { role: "status" });
  const remove = button("Remove picture", () => {
    sign.picture = null;
    drawPicture();
    update();
  });
  const places = sign.kind === "picture" ? [["fill", "Fill the screen"], ["whole", "Show the whole picture"]] : [["back", "Behind the words"], ["side", "Beside the words"]];
  const place = field("Where it goes", el("select", { value: sign.place, onchange: event => { sign.place = event.target.value; update(); } }, ...places.map(([value, label]) => el("option", { value, textContent: label, selected: value === sign.place }))));
  const drawPicture = () => {
    add.textContent = sign.picture ? "Change picture" : "Add a picture";
    remove.hidden = place.hidden = !sign.picture;
  };
  drawPicture();
  const pictures = el("section", { className: "card signs-form" }, el("h2", { textContent: "Picture" }), el("div", { className: "signs-actions" }, add, remove), file, place, pictureStatus);

  // The look
  const pickers = Object.fromEntries([["back", "Background"], ["ink", "Words"], ["accent", "Highlights"]].map(([key, label]) =>
    [key, [label, el("input", { type: "color", value: sign.look[key], oninput: event => { sign.look[key] = event.target.value; swatches(); update(); } })]]));
  const themes = COLORS.map(([label, back, ink, accent]) => {
    const node = button("", () => {
      Object.assign(sign.look, { back, ink, accent });
      for (const [key, [, input]] of Object.entries(pickers)) input.value = sign.look[key];
      swatches();
      update();
    }, { className: "signs-theme", "aria-label": label, title: label });
    node.append(el("span", { textContent: "Aa" }), el("i"));
    node.style.background = back;
    node.style.color = ink;
    node.lastChild.style.background = accent;
    node.matches_ = () => sign.look.back === back && sign.look.ink === ink && sign.look.accent === accent;
    return node;
  });
  const swatches = () => { for (const node of themes) node.setAttribute("aria-pressed", String(node.matches_())); };
  swatches();
  const looks = el("section", { className: "card signs-form" }, el("h2", { textContent: "Look" }), el("div", { className: "signs-themes" }, ...themes),
    el("div", { className: "signs-row" }, ...Object.values(pickers).map(([label, input]) => field(label, input))),
    field("Letters", el("select", { onchange: event => { sign.look.font = event.target.value; update(); } }, ...Object.entries(FONTS).map(([value, label]) => el("option", { value, textContent: label, selected: value === sign.look.font })))));

  const turn = button("Preview upright", () => {
    turned = !turned;
    turn.textContent = turned ? "Preview wide" : "Preview upright";
    shown.set(sign, turned);
  });
  const more = saved && el("div", { className: "signs-actions" }, button("Choose screens", () => chooseScreens(saved.id)), button("Make a copy", () => askToLeave(async () => {
    try {
      const { id: made } = await api("sign-save", { sign: { ...saved, name: [...saved.name].slice(0, 53).join("") + " (copy)" } });
      go("?sign=" + made);
    } catch (error) { feedback.textContent = error.message; }
  })), button("Delete", () => confirmFirst("Delete “" + saved.name + "”?", "It also leaves every screen that shows it. This can’t be undone.", "Delete sign", async () => {
    await api("sign-delete", { id: saved.id });
    changed(false);
    go("");
  })));
  editor.replaceChildren(editorTop(saved ? saved.name : "New sign"), el("div", { className: "signs-edit" },
    el("div", { className: "signs-show" }, shown, el("div", { className: "signs-heading" }, turn, saveBar(save)), feedback),
    el("div", {}, el("section", { className: "card signs-form" }, field("Name, only you see it", name), more), words, pictures, looks)));
}

function menuFields(sign, update) {
  const box = el("div", { className: "signs-sections" });
  const fill = focus => {
    box.replaceChildren(...sign.sections.map((section, index) => el("fieldset", {}, el("legend", { textContent: "Section " + (index + 1) }),
      el("div", { className: "signs-line" }, el("input", { value: section.name, maxLength: 40, placeholder: "Section name (optional)", "aria-label": "Name of section " + (index + 1), oninput: event => { section.name = event.target.value; update(); } }),
        sign.sections.length > 1 && button("Remove section", () => { sign.sections.splice(index, 1); fill(); update(); })),
      ...section.items.map((item, row) => {
        const input = (key, label, maxLength) => el("input", { value: item[key], maxLength, placeholder: label, "aria-label": label + " for item " + (row + 1) + " in section " + (index + 1), autocomplete: "off",
          className: "signs-" + key, oninput: event => { item[key] = event.target.value; update(); } });
        return el("div", { className: "signs-line signs-item" }, input("name", "Item", 60), input("price", "Price or time", 16), input("note", "Details (optional)", 100),
          button("×", () => { section.items.splice(row, 1); fill(); update(); }, { "aria-label": "Remove " + (item.name || "item " + (row + 1)), className: "signs-remove" }));
      }),
      button("Add an item", () => {
        section.items.push({ name: "", price: "", note: "" });
        fill([index, section.items.length - 1]);
        update();
      }, { disabled: sign.sections.reduce((sum, { items }) => sum + items.length, 0) >= 60 }))),
    button("Add a section", () => { sign.sections.push({ name: "", items: [{ name: "", price: "", note: "" }] }); fill([sign.sections.length - 1, 0]); update(); }, { disabled: sign.sections.length >= 8 }));
    if (focus) box.querySelectorAll("fieldset")[focus[0]].querySelectorAll(".signs-item")[focus[1]].querySelector("input").focus();
  };
  if (!sign.sections.length) sign.sections.push({ name: "", items: [] });
  fill();
  return box;
}

const usualSeconds = () => Number(window.cmLayout.setting("seconds")) || 10;
function chooseScreens(id) {
  const feedback = el("p", { role: "status" });
  if (!studio.screens.length) return openDialog("Choose screens", el("p", { textContent: "Connect a screen first, from the main page." }), el("div", { className: "signs-actions" }, button("Close", () => dialog.close())));
  const boxes = studio.screens.map(screen => [screen.id, el("input", { type: "checkbox", checked: screen.items.some(item => item.sign === id) }), screen.name]);
  const save = button("Done", () => work(save, async () => {
    await api("sign-place", { id, seconds: usualSeconds(), screens: boxes.filter(([, input]) => input.checked).map(([screen]) => screen) });
    dialog.close();
  }, feedback, "Saving…"), { className: "primary" });
  openDialog("Show “" + signOf(id).name + "” on", el("div", { className: "signs-form" }, ...boxes.map(([, input, name]) => el("label", { className: "signs-check" }, input, name)), feedback,
    el("div", { className: "signs-actions" }, save, button("Cancel", () => dialog.close()))));
}

// ---- One screen ----

function missing(text) {
  editor.replaceChildren(editorTop(text, null));
}
function editScreen(id) {
  const saved = studio.screens.find(screen => screen.id === id);
  if (!saved) return missing("This screen was removed.");
  const screen = copyOf(saved);
  const feedback = el("p", { role: "status" });
  const save = button("Save", () => work(save, async () => {
    if (!screen.name.trim()) return "Give the screen a name.";
    const result = await api("screen-save", screen);
    byId("editor-title").textContent = screen.name.trim();
    changed(false);
    showOnline();
    return result.screens.find(other => other.id === id)?.online ? "Saved. The screen changes in a few seconds." : "Saved. The screen is offline, and changes when it’s back.";
  }, feedback, "Saving…"), { className: "primary" });
  const badge = el("p");
  const showOnline = () => {
    const now = studio.screens.find(other => other.id === id);
    if (now) Object.assign(badge, { className: "signs-badge" + (now.online ? " on" : ""), textContent: now.online ? "Online" : "Offline, last seen " + ago(now.seen) });
  };
  showOnline();
  // A screen that was just connected takes a moment to come online.
  if (!saved.online) setTimeout(() => { if (badge.isConnected) api("open").then(showOnline, () => {}); }, 3000);
  const rows = el("ol", { className: "signs-playlist" });
  const upright = () => screen.turn !== 0;

  const when = item => [item.days ? item.days.map(day => DAYS[day]).join(", ") : "", item.from ? clock(item.from) + " to " + clock(item.to) : ""].filter(Boolean).join(", ") || "Always";
  const clock = time => new Date(2000, 0, 1, ...time.split(":").map(Number)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const move = (index, by, control) => {
    const [item] = screen.items.splice(index, 1);
    screen.items.splice(index + by, 0, item);
    changed();
    drawRows();
    rows.children[index + by].querySelector('[data-by="' + by + '"]:not(:disabled), [data-by]:not(:disabled)')?.focus();
  };
  function drawRows() {
    const now = new Date();
    rows.replaceChildren(...screen.items.flatMap((item, index) => {
      const sign = signOf(item.sign);
      if (!sign) return [];
      const seconds = el("input", { type: "number", min: 3, max: 3600, value: item.seconds, "aria-label": "Seconds for " + sign.name, onchange: () => {
        item.seconds = Math.min(3600, Math.max(3, Math.round(Number(seconds.value)) || 10));
        seconds.value = item.seconds;
        changed();
      } });
      return [el("li", {}, preview(sign, upright()), el("div", { className: "signs-what" }, el("a", { href: "?sign=" + sign.id, textContent: sign.name, onclick: event => {
        event.preventDefault();
        askToLeave(() => go("?sign=" + sign.id));
      } }), el("p", { textContent: when(item) + (active(item, now) ? "" : " · Not showing now") })),
      el("label", { className: "signs-seconds" }, seconds, "seconds"),
      el("div", { className: "signs-actions" }, button("When", () => chooseTimes(item), { "aria-label": "When to show " + sign.name }),
        button("↑", () => move(index, -1), { "aria-label": "Move " + sign.name + " up", disabled: !index, "data-by": "-1" }),
        button("↓", () => move(index, 1), { "aria-label": "Move " + sign.name + " down", disabled: index === screen.items.length - 1, "data-by": "1" }),
        button("×", () => { screen.items.splice(index, 1); changed(); drawRows(); }, { "aria-label": "Take " + sign.name + " off this screen" })))];
    }));
    if (!screen.items.length) rows.append(el("li", { className: "signs-none", textContent: "Nothing yet. Add the signs this screen should show." }));
  }
  function chooseTimes(item) {
    const days = DAYS.map((label, day) => el("label", { className: "signs-day" }, el("input", { type: "checkbox", checked: !item.days || item.days.includes(day), "aria-label": DAY_NAMES[day] }), el("span", { textContent: label })));
    const from = el("input", { type: "time", value: item.from || "" }), to = el("input", { type: "time", value: item.to || "" }), problem = el("p", { role: "status" });
    openDialog("When to show “" + signOf(item.sign).name + "”", el("form", { className: "signs-form", onsubmit: event => {
      event.preventDefault();
      const chosen = days.flatMap((label, day) => label.firstChild.checked ? [day] : []);
      if (!chosen.length) return void (problem.textContent = "Choose at least one day.");
      if (Boolean(from.value) !== Boolean(to.value)) return void (problem.textContent = "Choose both times, or leave both empty for all day.");
      if (from.value && from.value === to.value) return void (problem.textContent = "The two times are the same.");
      delete item.days; delete item.from; delete item.to;
      if (chosen.length < 7) item.days = chosen;
      if (from.value) Object.assign(item, { from: from.value, to: to.value });
      dialog.close();
      changed();
      drawRows();
    } }, el("div", { className: "signs-days", role: "group", "aria-label": "Days" }, ...days), el("div", { className: "signs-row" }, field("From", from), field("To", to)),
    el("p", { textContent: "Leave the times empty to show it all day. The screen goes by its own clock." }), problem,
    el("div", { className: "signs-actions" }, el("button", { type: "submit", textContent: "Done" }), button("Cancel", () => dialog.close()))));
  }
  const addSign = button("Add signs", () => {
    if (!studio.signs.length) return openDialog("Add signs", el("p", { textContent: "You haven’t made any signs yet." }), el("div", { className: "signs-actions" }, button("Make a sign", () => { dialog.close(); askToLeave(() => { go(""); byId("new-sign").click(); }); }, { className: "primary" }), button("Close", () => dialog.close())));
    openDialog("Add signs", el("div", { className: "signs-starts" }, ...studio.signs.map(sign => button("", () => {
      if (screen.items.length >= 40) return;
      screen.items.push({ sign: sign.id, seconds: usualSeconds() });
      changed();
      drawRows();
      dialog.close();
    }, { "aria-label": "Add " + sign.name })).map((node, index) => {
      node.append(preview(studio.signs[index], upright()), el("strong", { textContent: studio.signs[index].name }));
      return node;
    })), el("div", { className: "signs-actions" }, button("Cancel", () => dialog.close())));
  });
  const name = el("input", { value: screen.name, maxLength: 40, autocomplete: "off", oninput: event => { screen.name = event.target.value; changed(); } });
  const turn = el("select", { onchange: event => { screen.turn = Number(event.target.value); changed(); drawRows(); } },
    ...[[0, "The normal way"], [270, "On its side, turned right"], [90, "On its side, turned left"]].map(([value, label]) => el("option", { value, textContent: label, selected: value === screen.turn })));
  drawRows();
  editor.replaceChildren(editorTop(saved.name, save), badge, feedback,
    el("section", { className: "card" }, el("div", { className: "signs-heading" }, el("h2", { textContent: "What it shows" }), addSign), rows,
      el("p", { textContent: "Signs take turns from the top. When none is planned for the time, the screen stays dark." })),
    el("section", { className: "card signs-form" }, el("h2", { textContent: "This screen" }), field("Name", name), field("How it hangs", turn),
      el("p", { textContent: "If the signs are upside down, choose the other side." }),
      el("div", { className: "signs-actions" }, button("Remove screen", () => confirmFirst("Remove “" + saved.name + "”?", "It stops showing your signs and shows a new code. Your signs stay here.", "Remove screen", async () => {
        await api("screen-delete", { id });
        changed(false);
        go("");
      })))));
}

// ---- Moving around ----

async function route() {
  const params = new URLSearchParams(location.search), sign = params.get("sign"), screen = params.get("screen");
  leave = location.search || "./";
  if (dialog.open) dialog.close();
  changed(false);
  seen.disconnect();
  const home = !sign && !screen;
  byId("home").hidden = !home;
  editor.hidden = home;
  document.title = "Digital signs | CM Apps";
  if (home) {
    editor.replaceChildren();
    if (studio.studio) drawHome();
    return loadHome();
  }
  if (!studio.studio) {
    editor.replaceChildren(el("p", { role: "status", textContent: "Loading…" }));
    try { await api("open"); }
    catch (error) { return void (editor.firstChild.textContent = error.message); }
  }
  if (sign) editSign(sign, params.get("from"));
  else editScreen(screen);
  scrollTo(0, 0);
  byId("editor-title")?.focus({ preventScroll: true });
}
byId("sign-in").addEventListener("click", () => session.start());
byId("sign-out").addEventListener("click", () => {
  session.request("signout").catch(() => {});
  session.clear();
  location.href = "./";
});
(async () => {
  status.textContent = "Loading…";
  try {
    if (!await session.load()) {
      status.textContent = "Sign in to make signs. The screens that show them don’t need an account.";
      byId("sign-in").hidden = false;
      return;
    }
    byId("sign-out").hidden = false;
    const styles = await fetch("sign.css?v=1");
    if (!styles.ok) throw Error("Digital signs didn’t load fully. Reload the page.");
    sheet.replaceSync(await styles.text());
    status.textContent = "";
    route();
  } catch (error) {
    status.textContent = error.message;
    byId("sign-in").hidden = false;
  }
})();
