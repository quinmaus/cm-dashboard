"use strict";

// The pages for people who run shops. People ordering from one use only buy.js.
if (!new URLSearchParams(location.search).has("shop")) (() => {
  const { el, button, draw, intro, when, money, plural, photoUrl, lineName } = cmShop;
  const byId = id => document.getElementById(id);
  const status = byId("status");
  const editorStatus = byId("editor-status");
  const dialog = byId("dialog");
  const panel = byId("panel");
  const states = { "": "Open", off: "Not open", time: "Closed", full: "Full" };
  const tabs = ["items", "settings", "orders"];
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
  const link = id => location.origin + location.pathname + "?shop=" + id;

  // The open shop: { id, revision, open, shop, count, waiting, closed, taken }.
  let current;
  let tab = "items";
  let dirty = false;
  let results;
  let view;

  async function api(action, value) {
    try { return await cmShop.post(action, value, sessionStorage.getItem("cm-apps.session")); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await cmSession.request("account");
      return cmShop.post(action, value, sessionStorage.getItem("cm-apps.session"));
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
      el("div", { className: "shop-actions" }, confirm, button("Go back", () => dialog.close())));
    dialog.showModal();
  }

  // ---- The list of shops ----

  const item = (name, price, more) => ({ id: newId(), name, about: "", price, photo: "", ...more });
  const starts = {
    sale: ["Bake sale", "Food or small things, with how many you have.", () => ({ title: "Bake sale",
      items: [item("Chocolate chip cookies", 200, { stock: 24 }), item("Brownie", 250, { stock: 12 })] })],
    merch: ["Club merch", "Shirts and other things that come in sizes.", () => ({ title: "Club merch",
      items: [item("T-shirt", 1500, { choices: ["Small", "Medium", "Large"].map(text => ({ id: newId(), text })) })] })],
    blank: ["Empty shop", "Add everything yourself.", () => ({ title: "My shop", items: [] })]
  };

  byId("kinds").append(...Object.values(starts).map(([title, about, make]) => {
    const control = button("", () => work(control, "Creating…", async () => {
      current = await api("save", { id: crypto.randomUUID(), revision: null, open: false,
        shop: { about: "", pickup: "", pay: "", contact: cmLayout.setting("contact"), times: [], ...make() } });
      go(current.id, "items");
    }, status));
    control.append(el("strong", { textContent: title }), el("span", { textContent: about }));
    return control;
  }));

  let shops = [];
  function drawList() {
    const byName = cmLayout.setting("order") === "name";
    const sorted = [...shops].sort((a, b) => byName ? a.title.localeCompare(b.title) : b.updated - a.updated);
    byId("shop-list").replaceChildren(...sorted.map(shop => el("li", {},
      el("div", {}, el("a", { href: "?open=" + shop.id, textContent: shop.title, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(shop.id, "items");
      } }),
      el("p", { textContent: [plural(shop.items, "item"), plural(shop.count, "order"), shop.waiting && shop.waiting + " to pick up",
        shop.closes && !shop.closed && "Open until " + when(shop.closes)].filter(Boolean).join(" · ") })),
      badge(shop.closed),
      el("div", { className: "shop-actions" }, button("Orders", () => go(shop.id, "orders")),
        !shop.closed && copyButton(shop.id, status)))),
    ...(shops.length ? [] : [el("li", { textContent: "You have no shops yet. Start one above." })]));
  }
  cmLayout.follow("order", drawList);

  const badge = closed => el("span", { className: "shop-badge" + (closed ? "" : " on"), textContent: states[closed] });
  const copyButton = (id, feedback) => button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(link(id));
      feedback.textContent = "Link copied. Anyone with it can order.";
    } catch { feedback.textContent = "Copy this link: " + link(id); }
  });

  // ---- Moving between pages ----

  function go(id, next = "items") {
    if (!leave(id)) return;
    history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "items" && { tab: next }) }) : location.pathname);
    route();
  }
  const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");

  async function route() {
    const query = new URLSearchParams(location.search);
    const id = query.get("open");
    tab = tabs.includes(query.get("tab")) ? query.get("tab") : "items";
    const here = view = {};
    byId("home").hidden = Boolean(id);
    byId("editor").hidden = !id;
    document.title = "Shop | CM Apps";
    if (!id) {
      current = undefined;
      setDirty(false);
      status.textContent = "Loading your shops…";
      try {
        const list = (await api("list")).shops;
        if (here !== view) return;
        shops = list;
        drawList();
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
    results = undefined;
    editorStatus.textContent = "";
    drawEditor();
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

  // ---- Editing ----

  function setDirty(value) {
    dirty = value;
    const save = byId("save");
    if (save) save.textContent = value ? "Save changes" : "Saved";
    save?.classList.toggle("primary", value);
  }
  const changed = () => { if (!dirty) setDirty(true); };

  // Leaves out choices and pick-up times with no text, so an extra empty line never stops a save.
  function tidy(shop) {
    const filled = list => (list || []).filter(part => part.text.trim());
    return { ...shop, times: filled(shop.times), items: shop.items.map(part => ({ ...part, choices: part.choices && filled(part.choices) })) };
  }

  let saving = false;
  async function save(open = current.open) {
    // Typing while a save is on its way stays unsaved, so it isn't lost.
    if (saving) throw new Error("Still saving. Try again in a moment.");
    if (panel.querySelector(":invalid")) {
      const wrong = panel.querySelector(":invalid");
      wrong.focus();
      throw new Error("Check the number in the marked box.");
    }
    saving = true;
    const { id, revision, shop } = current;
    const sent = JSON.stringify(shop);
    try {
      const saved = await api("save", { id, revision, open, shop: tidy(shop) });
      if (current?.id !== id) return;
      const same = JSON.stringify(current.shop) === sent;
      // Someone in the middle of a box keeps the shop that the boxes on the page belong to.
      const typing = panel.contains(document.activeElement);
      const acting = byId("editor-actions").contains(document.activeElement);
      current = { ...saved, shop: same && !typing ? saved.shop : current.shop };
      setDirty(!same);
      drawHead();
      if (same && !typing && tab !== "orders") drawPanel();
      if (acting) byId("save").focus();
    } finally { saving = false; }
  }

  function drawHead() {
    const { id, shop, open, closed, count } = current;
    byId("editor-title").textContent = shop.title || "Untitled";
    document.title = (shop.title || "Untitled") + " | Shop";
    const state = byId("editor-state");
    state.hidden = false;
    state.textContent = states[closed];
    state.classList.toggle("on", !closed);
    byId("tab-orders").textContent = "Orders" + (count ? " (" + count + ")" : "");
    const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved."; }));
    saveButton.id = "save";
    const openButton = open
      ? button("Stop orders", () => work(openButton, "Closing…", async () => { await save(false); return "Closed. People with the link can’t order now, and your orders are kept."; }))
      : button("Open for orders", () => work(openButton, "Opening…", async () => { await save(true); share(); }), "primary");
    byId("editor-actions").replaceChildren(saveButton, openButton, ...(open ? [copyButton(id, editorStatus)] : []),
      button("Preview", preview), button("Make a copy", () => ask("Make a copy?", "The copy has the same items, photos and details, and no orders. It starts closed.",
        "Make a copy", async () => {
          if (dirty) await save();
          current = await api("copy", { id, to: crypto.randomUUID() });
          go(current.id);
        })),
      button("Delete", () => ask("Delete this shop?", count ? "This also deletes " + plural(count, "order") + ", and people can’t see their orders any more. You can’t undo it." : "You can’t undo it.",
        "Delete", async () => {
          await api("delete", { id });
          setDirty(false);
          go();
        }), "shop-delete"));
    setDirty(dirty);
  }

  function share() {
    const { id, closed, shop } = current;
    const field = el("input", { value: link(id), readOnly: true, onfocus: () => field.select() });
    const feedback = el("p", { role: "status" });
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: closed ? "Your shop isn’t taking orders yet" : "Your shop is open" }),
      el("p", { textContent: closed === "time" ? "Its closing time, " + when(shop.closes) + ", has passed. Change it in Details."
        : closed === "full" ? "It has as many orders as a shop can take. Delete old ones in Orders." : "Anyone with this link can order. They don’t need an account, and they pay you in person." }),
      el("label", { className: "shop-field" }, "Link", field), feedback,
      el("div", { className: "shop-actions" }, Object.assign(copyButton(id, feedback), { className: "primary" }),
        el("a", { href: link(id), target: "_blank", rel: "noopener", textContent: "Open the shop" }), button("Done", () => dialog.close())));
    dialog.showModal();
  }

  // What buyers see, with the counts from the last time this page heard from the service.
  function preview() {
    const shop = tidy(current.shop), left = (id, limit) => limit === undefined ? undefined : Math.max(0, limit - (current.taken[id] || 0));
    const sample = { ...shop, times: shop.times.map(time => ({ ...time, left: left(time.id, time.limit) })),
      items: shop.items.filter(part => !part.hidden).map(part => ({ ...part, most: part.most || 100, left: left(part.id, part.stock),
        choices: part.choices?.length ? part.choices.map(choice => ({ ...choice, left: left(choice.id, choice.stock) })) : undefined })) };
    const { node } = draw(current.id, sample, { send: async () => { throw new Error("This is a preview, so nothing was ordered."); } });
    dialog.replaceChildren(el("div", { className: "shop-heading" }, el("strong", { id: "dialog-heading", textContent: "Preview" }), button("Close", () => dialog.close())),
      ...intro(sample).filter(Boolean), node);
    dialog.showModal();
  }

  function drawEditor() {
    drawHead();
    for (const node of document.querySelectorAll("[data-tab]")) {
      const selected = node.dataset.tab === tab;
      node.setAttribute("aria-selected", String(selected));
      node.tabIndex = selected ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", "tab-" + tab);
    drawPanel();
  }
  const drawPanel = () => ({ items: drawItems, settings: drawSettings, orders: drawOrders })[tab]();

  // An input kept in step with one value of the shop. Prices are typed in dollars and kept in cents.
  function input(target, name, props = {}, tag = "input") {
    const { dollars, ...rest } = props;
    const node = el(tag, { ...rest, value: dollars ? (target[name] === undefined ? "" : (target[name] / 100).toFixed(2)) : target[name] ?? "" });
    node.addEventListener("input", () => {
      target[name] = props.type !== "number" ? node.value : node.value === "" ? undefined : dollars ? Math.round(Number(node.value) * 100) : Number(node.value);
      changed();
    });
    return node;
  }
  function check(target, name, text) {
    const node = el("input", { type: "checkbox", checked: Boolean(target[name]) });
    node.addEventListener("change", () => { target[name] = node.checked; changed(); });
    return el("label", { className: "shop-check" }, node, text);
  }
  const labeled = (text, node, className = "shop-field") => el("label", { className }, text, node);
  const removeButton = (label, run) => Object.assign(button("×", run), { ariaLabel: label, title: "Remove" });

  // Redraws after adding, moving or removing something, then puts the cursor where it belongs.
  function redraw(focus) {
    changed();
    drawPanel();
    if (focus) panel.querySelector(focus)?.focus();
  }

  // ---- Items ----

  function drawItems() {
    const { shop } = current;
    const add = button("Add an item", () => {
      const added = item("");
      shop.items.push(added);
      redraw("#name-" + added.id);
    }, shop.items.length ? "" : "primary");
    add.id = "add-item";
    panel.replaceChildren(...(shop.items.length ? [] : [el("section", { className: "card" }, el("p", { textContent: "Nothing is for sale yet." }))]),
      ...shop.items.map((part, index) => itemCard(shop, part, index)), el("div", { className: "shop-add" }, add));
  }

  function itemCard(shop, part, index) {
    const { items } = shop;
    const number = "Item " + (index + 1);
    const move = step => {
      items.splice(index, 1);
      items.splice(index + step, 0, part);
      redraw("#" + (step < 0 ? "up-" : "down-") + part.id + ":not(:disabled), #name-" + part.id);
    };
    const control = (text, label, run, props = {}) => Object.assign(button(text, run), { title: label, ariaLabel: label + ": " + number, ...props });
    const ordered = id => current.taken[id] ? el("small", { textContent: current.taken[id] + " ordered" }) : "";
    const stock = (target, label) => input(target, "stock", { type: "number", min: 0, max: 100000, step: 1, placeholder: "No limit", "aria-label": label });
    const choices = part.choices || [];
    const addChoice = after => {
      const added = { id: newId(), text: "" };
      part.choices = choices;
      choices.splice(after, 0, added);
      redraw("#choice-" + added.id);
    };
    return el("section", { className: "card shop-item", "aria-label": number },
      photoBox(part, number),
      el("div", { className: "shop-item-main" },
        el("div", { className: "shop-row" },
          labeled(number, input(part, "name", { id: "name-" + part.id, maxLength: 120, placeholder: "Name of the item" }), "shop-field shop-wide"),
          labeled("Price ($)", input(part, "price", { type: "number", dollars: true, min: 0, max: 10000, step: .01, inputMode: "decimal", placeholder: "0.00" })),
          !choices.length && el("label", { className: "shop-field" }, el("span", {}, "How many you have ", ordered(part.id)), stock(part))),
        labeled("Description (optional)", input(part, "about", { maxLength: 500 })),
        choices.length ? el("div", { className: "shop-choices" }, el("strong", { textContent: "Choices, such as sizes" }), el("ul", {}, ...choices.map((choice, place) => {
          const name = "Choice " + (place + 1);
          const text = input(choice, "text", { id: "choice-" + choice.id, maxLength: 80, placeholder: name, "aria-label": name + " of " + number });
          text.onkeydown = event => {
            if (event.key !== "Enter" || event.isComposing) return;
            event.preventDefault();
            addChoice(place + 1);
          };
          return el("li", {}, text, labeled("You have", stock(choice, "How many you have of " + name.toLowerCase() + " of " + number), "shop-small"), ordered(choice.id),
            removeButton("Remove " + name.toLowerCase() + " of " + number, () => {
              choices.splice(place, 1);
              redraw(choices.length ? "#choice-" + choices[Math.max(0, place - 1)].id : "#name-" + part.id);
            }));
        })), button("Add a choice", () => addChoice(choices.length))) : "",
        el("div", { className: "shop-actions" },
          !choices.length && button("Add sizes or other choices", () => addChoice(0)),
          labeled("Most per order", input(part, "most", { type: "number", min: 1, max: 100, step: 1, placeholder: "Any" }), "shop-small"),
          check(part, "hidden", "Hide from buyers"),
          el("span", { className: "shop-gap" }),
          el("div", { className: "shop-actions" }, control("↑", "Move up", () => move(-1), { id: "up-" + part.id, disabled: !index }),
          control("↓", "Move down", () => move(1), { id: "down-" + part.id, disabled: index === items.length - 1 }),
          control("Remove", "Remove", () => {
            items.splice(index, 1);
            redraw(items.length ? "#name-" + items[Math.max(0, index - 1)].id : "#add-item");
            editorStatus.replaceChildren("Item removed. ", button("Undo", () => {
              editorStatus.textContent = "";
              if (current?.shop.items !== items) return;
              items.splice(index, 0, part);
              redraw("#name-" + part.id);
            }));
          }, { className: "shop-delete" })))));
  }

  // Makes a photo small enough to send, and leaves out details such as where it was taken.
  async function shrink(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch { throw new Error("This file couldn’t be opened as a photo. Choose a JPG or PNG."); }
    for (const [size, quality] of [[1000, .82], [800, .75], [600, .65]]) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const canvas = el("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
      const paint = canvas.getContext("2d");
      paint.fillStyle = "#fff";
      paint.fillRect(0, 0, canvas.width, canvas.height);
      paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (data.length < 300000) return data;
    }
    throw new Error("This photo is too large. Choose another.");
  }

  function photoBox(part, number) {
    const picker = el("input", { type: "file", accept: "image/*", hidden: true });
    const choose = button(part.photo ? "Change photo" : "Add a photo", () => picker.click());
    choose.setAttribute("aria-label", choose.textContent + ": " + number);
    picker.onchange = () => picker.files[0] && work(choose, "Adding the photo…", async () => {
      const { id, shop } = current;
      const { photo } = await api("photo", { id, data: await shrink(picker.files[0]) });
      if (current?.id !== id || !shop.items.includes(part)) return;
      part.photo = photo;
      // Only this box is drawn again, so nothing being typed elsewhere is interrupted.
      changed();
      box.replaceWith(photoBox(part, number));
      return "Photo added. Save to keep it.";
    });
    const box = el("div", { className: "shop-photo" }, part.photo ? el("img", { src: photoUrl(current.id, part.photo), alt: "Photo of " + (part.name || number.toLowerCase()) })
      : el("div", { className: "shop-no-photo", "aria-hidden": "true", textContent: "No photo" }), choose, picker,
    part.photo && Object.assign(button("Remove photo", () => {
      part.photo = "";
      changed();
      const next = photoBox(part, number);
      box.replaceWith(next);
      next.querySelector("button").focus();
    }), { ariaLabel: "Remove photo: " + number }));
    return box;
  }

  // ---- Details ----

  function drawSettings() {
    const { shop } = current;
    const title = input(shop, "title", { maxLength: 120, required: true });
    title.addEventListener("input", () => { byId("editor-title").textContent = title.value || "Untitled"; });
    // The time box shows this device's time, and the shop keeps the exact moment.
    const local = shop.closes ? new Date(Date.parse(shop.closes) - new Date(shop.closes).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
    const closes = el("input", { type: "datetime-local", value: local });
    closes.oninput = () => { shop.closes = closes.value ? new Date(closes.value).toISOString() : ""; changed(); };
    const contact = el("select", {}, new Option("They have to leave one", "required"), new Option("They can leave one", "optional"), new Option("Don’t ask", "none"));
    contact.value = shop.contact;
    contact.onchange = () => { shop.contact = contact.value; changed(); };
    const times = shop.times ||= [];
    const addTime = after => {
      const added = { id: newId(), text: "" };
      times.splice(after, 0, added);
      redraw("#time-" + added.id);
    };
    panel.replaceChildren(el("section", { className: "card shop-settings" },
      labeled("Name of the shop", title),
      labeled("Description (optional)", input(shop, "about", { maxLength: 2000, rows: 3, placeholder: "What it’s for, and who it helps" }, "textarea")),
      labeled("Where and when to pick up (optional)", input(shop, "pickup", { maxLength: 500, rows: 2, placeholder: "Front hall, Friday after school" }, "textarea")),
      labeled("How people pay (optional)", input(shop, "pay", { maxLength: 300, placeholder: "Pay in person when you pick up." })),
      labeled("Stop taking orders at (optional)", closes)),
    el("section", { className: "card shop-settings" }, el("h3", { textContent: "Pick-up times" }),
      el("p", { textContent: "Add times if buyers should choose one. You can limit how many orders each time takes." }),
      times.length > 0 && el("ul", { className: "shop-times" }, ...times.map((time, place) => {
        const name = "Time " + (place + 1);
        const text = input(time, "text", { id: "time-" + time.id, maxLength: 120, placeholder: "Friday, 3:00 to 3:30 PM", "aria-label": name });
        text.onkeydown = event => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          addTime(place + 1);
        };
        return el("li", {}, text, labeled("Orders", input(time, "limit", { type: "number", min: 1, max: 3000, step: 1, placeholder: "Any", "aria-label": "Most orders at " + name.toLowerCase() }), "shop-small"),
          removeButton("Remove " + name.toLowerCase(), () => {
            times.splice(place, 1);
            redraw(times.length ? "#time-" + times[Math.max(0, place - 1)].id : "#add-time");
          }));
      })), Object.assign(button("Add a time", () => addTime(times.length)), { id: "add-time" })),
    el("section", { className: "card shop-settings" }, el("h3", { textContent: "What buyers fill in" }),
      labeled("Phone number or email", contact),
      check(shop, "notes", "Let them add a note, such as an allergy"),
      labeled("Message after ordering (optional)", input(shop, "thanks", { maxLength: 500, rows: 2, placeholder: "Thank you. Show or say your order number when you pick up." }, "textarea"))));
  }

  // ---- Orders ----

  const filters = { todo: "To pick up", unpaid: "Not paid", picked: "Picked up", canceled: "Canceled", every: "All orders" };
  const matches = { todo: order => !order.canceled && !order.picked, unpaid: order => !order.canceled && !order.paid,
    picked: order => !order.canceled && order.picked, canceled: order => order.canceled, every: () => true };
  let filter;
  let search = "";
  let time = "";
  let shown = 50;

  async function loadOrders() {
    const here = view = {}, { id } = current;
    const loaded = await api("orders", { id });
    if (here !== view || current?.id !== id) return false;
    results = loaded.orders;
    for (const name of ["count", "waiting", "closed", "taken"]) current[name] = loaded[name];
    drawHead();
    return true;
  }

  async function drawOrders() {
    filter ??= cmLayout.setting("show");
    if (!results) {
      search = time = "";
      panel.replaceChildren(el("p", { role: "status", textContent: "Loading orders…" }));
      try { if (!await loadOrders()) return; }
      catch (error) {
        if (tab === "orders") panel.replaceChildren(el("p", { textContent: error.message }), button("Try again", drawOrders));
        return;
      }
    }
    const refresh = button("Refresh", () => work(refresh, "Loading orders…", async () => { if (await loadOrders()) drawOrders(); }));
    if (!results.length) {
      panel.replaceChildren(el("section", { className: "card" }, el("p", { textContent: current.open
        ? "No orders yet. Copy the link and send it to people." : "No orders yet. Open the shop, then send people the link." }), refresh));
      return;
    }
    const totals = el("div"), list = el("ul", { className: "shop-orders" }), more = button("Show more", () => { shown += 50; fill(); });
    const find = el("input", { type: "search", value: search, placeholder: "Name, number or item" });
    find.oninput = () => { search = find.value; shown = 50; fill(); };
    const pick = el("select", {}, ...Object.entries(filters).map(([value, text]) => new Option(text, value)));
    pick.value = filter;
    pick.onchange = () => { filter = pick.value; shown = 50; fill(); };
    const names = [...new Set(results.map(order => order.time).filter(Boolean))];
    if (!names.includes(time)) time = "";
    const at = names.length > 0 && el("select", {}, new Option("All times", ""), ...names.map(name => new Option(name, name)));
    if (at) {
      at.value = time;
      at.onchange = () => { time = at.value; shown = 50; fill(); };
    }

    function fill() {
      totals.replaceChildren(...summary());
      const words = search.trim().toLowerCase().replace(/^#/, "");
      const found = results.filter(order => matches[filter](order) && (!time || order.time === time) && (!words || String(order.id) === words ||
        [order.name, order.contact, ...order.lines.map(lineName)].some(text => text.toLowerCase().includes(words)))).reverse();
      list.replaceChildren(...found.slice(0, shown).map(order => orderRow(order, fill)),
        ...(found.length ? [] : [el("li", { textContent: "No orders here." })]));
      more.hidden = found.length <= shown;
    }
    fill();
    panel.replaceChildren(el("div", { className: "shop-actions shop-order-actions" }, refresh, button("Download list", download),
      button("Delete all orders", () => ask("Delete all orders?", "This deletes " + plural(results.length, "order") + " and keeps the shop. Everything counts as available again. You can’t undo it.", "Delete all", async () => {
        await api("clear", { id: current.id });
        results = undefined;
        drawOrders();
      }), "shop-delete")), totals,
    el("section", { className: "card" }, el("div", { className: "shop-row" }, labeled("Find an order", find, "shop-field shop-wide"), labeled("Show", pick), at && labeled("Pick-up time", at)), list, more));
  }

  function summary() {
    const live = results.filter(order => !order.canceled);
    const sum = orders => money(orders.reduce((total, order) => total + order.total, 0));
    const figures = [["Orders", live.length], ["To pick up", live.filter(order => !order.picked).length],
      ["Collected", sum(live.filter(order => order.paid))], ["Still owed", sum(live.filter(order => !order.paid))]];
    const products = new Map();
    for (const order of live) for (const line of order.lines) {
      const product = products.get(line.id) || { name: lineName(line), all: 0, picked: 0 };
      product.name = lineName(line);
      product.all += line.count;
      if (order.picked) product.picked += line.count;
      products.set(line.id, product);
    }
    const table = el("table", { className: "shop-table" }, el("thead", {}, el("tr", {}, ...["Item", "Ordered", "Picked up", "Still to give"].map(text => el("th", { scope: "col", textContent: text })))),
      el("tbody", {}, ...[...products.values()].sort((a, b) => a.name.localeCompare(b.name)).map(({ name, all, picked }) => el("tr", {},
        el("th", { scope: "row", textContent: name }), el("td", { textContent: all }), el("td", { textContent: picked }), el("td", {}, el("strong", { textContent: all - picked }))))));
    return [el("dl", { className: "shop-figures" }, ...figures.map(([name, value]) => el("div", {}, el("dt", { textContent: name }), el("dd", { textContent: value })))),
      products.size > 0 && el("details", { className: "card shop-make", open: makeOpen, ontoggle: event => { makeOpen = event.currentTarget.open; } }, el("summary", { textContent: "What to make and hand out" }), table)].filter(Boolean);
  }
  let makeOpen = true;

  function orderRow(order, refill) {
    const { id } = current;
    const feedback = el("p", { role: "status" });
    const set = (control, name, on) => work(control, "Saving…", async () => {
      await api("mark", { id, order: order.id, name, on });
      if (current?.id !== id) return;
      order[name] = on;
      const again = "#mark-" + name + "-" + order.id;
      if (name === "canceled") {
        // What is left for sale changed too.
        if (await loadOrders()) drawOrders();
        return;
      }
      refill();
      (panel.querySelector(again) || panel.querySelector(".shop-orders button"))?.focus();
    }, feedback);
    const toggle = (name, text) => {
      const control = button((order[name] ? "✓ " : "") + text, () => set(control, name, !order[name]), "shop-mark");
      control.ariaPressed = String(order[name]);
      control.id = "mark-" + name + "-" + order.id;
      control.setAttribute("aria-label", text + ": order " + order.id);
      return control;
    };
    const cancel = button(order.canceled ? "Restore" : "Cancel", () => order.canceled ? set(cancel, "canceled", false)
      : ask("Cancel order " + order.id + "?", "What " + order.name + " ordered can be sold to someone else. You can restore the order while there is enough left." +
        (order.paid ? " It is marked paid, so give the money back yourself." : ""), "Cancel the order", async () => {
        await api("mark", { id, order: order.id, name: "canceled", on: true });
        if (await loadOrders()) drawOrders();
      }));
    cancel.setAttribute("aria-label", cancel.textContent + ": order " + order.id);
    return el("li", { className: order.canceled ? "shop-canceled" : "" },
      el("div", { className: "shop-order-top" }, el("strong", {}, "#" + order.id + " " + order.name), el("strong", { textContent: money(order.total) })),
      el("p", { className: "shop-lines", textContent: order.lines.map(line => line.count + " × " + lineName(line)).join(", ") }),
      order.note && el("p", { className: "shop-note", textContent: "Note: " + order.note }),
      el("p", { textContent: [order.time, order.contact, "Ordered " + when(order.at), order.canceled && (order.paid ? "Canceled, was paid" : "Canceled")].filter(Boolean).join(" · ") }),
      el("div", { className: "shop-actions" }, ...(order.canceled ? [] : [toggle("paid", "Paid"), toggle("picked", "Picked up")]), cancel,
        order.canceled && button("Delete", () => ask("Delete order " + order.id + "?", "You can’t undo it.", "Delete", async () => {
          await api("remove", { id, order: order.id });
          if (await loadOrders()) drawOrders();
        }), "shop-delete")), feedback);
  }

  // New orders show when someone comes back to the page.
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden || tab !== "orders" || !results || dialog.open || panel.contains(document.activeElement) && document.activeElement.matches("input, select")) return;
    if (await loadOrders().catch(() => false)) drawOrders();
  });

  function download() {
    const stamp = at => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");
    const yes = value => value ? "Yes" : "";
    const rows = [["Order", "Ordered at", "Name", "Phone or email", "Pick-up time", "Items", "Total", "Paid", "Picked up", "Canceled", "Note"],
      ...results.map(order => [order.id, stamp(order.at), order.name, order.contact, order.time || "", order.lines.map(line => line.count + " x " + lineName(line)).join("; "),
        order.total / 100, yes(order.paid), yes(order.picked), yes(order.canceled), order.note])];
    const csv = rows.map(row => row.map(value => {
      const cell = String(value);
      // Anyone can order, so text that a spreadsheet would run as a formula stays text.
      const literal = typeof value === "string" && /^[\s\uFEFF]*[=+\-@]/.test(cell) ? "'" + cell : cell;
      return '"' + literal.replaceAll('"', '""') + '"';
    }).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
    el("a", { href: url, download: (current.shop.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Shop") + " orders.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---- Start ----

  byId("sign-in").onclick = event => {
    event.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async event => {
    event.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };

  (async () => {
    status.textContent = "Opening Shop…";
    let session;
    try { session = await cmSession.load(); }
    catch (error) {
      status.textContent = error.message;
      byId("sign-in").hidden = false;
      return;
    }
    status.textContent = "";
    byId("sign-in").hidden = Boolean(session);
    if (!session) {
      status.append("Shop is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
      return;
    }
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    route();
  })();
})();
