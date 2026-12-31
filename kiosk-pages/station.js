"use strict";

// The inventory station: people enter their user number and PIN, then add, move, remove, check out or check in things.
// device.js draws the screens and says when someone walked away. Everything about the items comes from the kiosk
// owner's Home Inventory, through the Kiosk service, and is forgotten here when the person is signed out.
window.cmStation = ({ draw, home, call, check, touch, refresh, keypad, tile }) => {
  const { el, button } = cmKiosk;
  const LOOSE = "Not in a slot";
  const SHOWN = 60;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const byName = (a, b) => collator.compare(a.name, b.name);
  const number = value => value.toLocaleString("en-US");
  const day = value => new Date(value + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // Who is signed in and what the inventory looked like after their last change, and what they are doing now.
  let me, flow, onScan;
  const camera = document.getElementById("camera");

  const actions = {
    out: { title: "Check out", needs: ["item", "who", "from"], button: "Check out", asks: { who: "Who is taking it?", from: "Where did they get it from?" } },
    in: { title: "Check in", needs: ["item", "loan", "to"], button: "Check in", asks: { loan: "Who is bringing it back?", to: "Where does it go?" } },
    move: { title: "Move an item", needs: ["item", "from", "to"], button: "Move", asks: { from: "Where is it now?", to: "Where is it going?" } },
    remove: { title: "Remove an item", needs: ["item", "from"], button: "Remove", asks: { from: "Where is it now?" } },
    add: { title: "Add an item", needs: ["item", "to"], button: "Add", asks: { to: "Where does it go?" } }
  };

  // ---- What is where ----

  const findItem = id => me.items.find(item => item.id === id);
  const allSlots = () => [...me.places.rooms].sort(byName).flatMap(room => [...room.shelves].sort(byName).flatMap(shelf => [...shelf.slots].sort(byName)
    .map(slot => ({ id: slot.id, code: slot.code, room, name: shelf.name + " › " + slot.name, path: room.name + " › " + shelf.name + " › " + slot.name }))));
  const pathOf = id => id === "" ? LOOSE : allSlots().find(slot => slot.id === id)?.path;
  const countIn = (item, id) => (id ? item.slots[id] : item.loose) || 0;
  const total = item => item.loose + Object.values(item.slots).reduce((sum, count) => sum + count, 0);
  const placesOf = item => [...allSlots().filter(slot => item.slots[slot.id]).map(({ id, path }) => ({ id, path, count: item.slots[id] })),
    ...(item.loose ? [{ id: "", path: LOOSE, count: item.loose }] : [])];
  const loansOf = item => me.loans.filter(loan => loan.item === item.id);
  const numberOf = id => me.people.find(person => person.id === id)?.number;
  // Keep these the same as in inventory-pages/inventory.js.
  const readCode = value => { const code = value.trim(); return /^0\d{12}$/.test(code) ? code.slice(1) : code; };
  const sameCode = (a, b) => a.toUpperCase() === b.toUpperCase();

  // Why this item can't be used for what the person is doing, or "".
  function problemWith(item) {
    if (flow.action === "add") return "";
    if (flow.action === "out" && item.kept) return item.title + " can’t be checked out.";
    if (flow.known.from !== undefined) return countIn(item, flow.known.from) ? "" : "There’s no " + item.title + " in " + pathOf(flow.known.from) + ".";
    if (flow.action === "in") return loansOf(item).length ? "" : item.title + " isn’t checked out.";
    if (total(item)) return "";
    return loansOf(item).length ? "Every " + item.title + " is checked out." : "There’s no " + item.title + " left in the inventory.";
  }

  // ---- Screens ----

  function bar(title, back, label) {
    return el("header", { className: "device-bar" }, back && button("← " + label, back, "device-back"), el("h1", { textContent: title, tabIndex: -1, "data-focus": "" }),
      me && button("Sign out", home, "device-back station-out"));
  }
  const note = (text = "") => el("p", { className: "device-status", role: "alert", textContent: text });
  function screen(title, back, label, ...nodes) {
    onScan = undefined;
    if (camera.open) camera.close();
    draw("station", bar(title, back, label), ...nodes);
  }
  const step = (question, ...nodes) => screen(actions[flow.action].title, menu, "Menu", el("div", { className: "device-sheet station-sheet" }, el("h2", { textContent: question }), ...nodes));

  // Going home, or walking away, signs the person out.
  function end() {
    const session = me?.session;
    me = flow = onScan = undefined;
    if (camera.open) camera.close();
    if (session) call("station-end", { session }).catch(() => { /* It ends by itself. */ });
  }

  function failed(error, status) {
    if (error.shut || error.turnedOff) return check(error);
    if (error.changed) refresh();
    if (error.ended) {
      me = flow = undefined;
      return signIn(error.message);
    }
    status.textContent = error.message;
  }

  function signIn(problem = "") {
    me = flow = undefined;
    screen("Inventory", home, "Start over", keypad({ prompt: "Enter your user number.", action: "Next", max: 10, problem, async enter(typed) { askPin(typed); } }));
  }
  function askPin(typed) {
    screen("Inventory", () => signIn(), "Back", keypad({ prompt: "Enter your PIN.", action: "Sign in", max: 8, secret: true, async enter(pin, status, here) {
      status.textContent = "Checking…";
      try {
        const reply = await call("station-in", { number: typed, pin }, 40000);
        if (!here()) return void call("station-end", { session: reply.session }).catch(() => {});
        me = reply;
        menu();
      } catch (error) {
        if (!here()) return;
        // Either one can be wrong, so both are asked again.
        if (error.wrong) signIn(error.message);
        else failed(error, status);
      }
    } }));
  }

  const big = (...tiles) => el("div", { className: "device-tiles station-tiles", role: "group", "aria-label": "Choose one" }, ...tiles);
  function menu() {
    flow = undefined;
    if (me.person.view) return manage.own();
    screen("Hi, " + me.person.name, undefined, undefined, big(...(me.person.control ? [tile("box", "Inventory Control", control)] : []), tile("out", "Check Out", () => begin("out")), tile("in", "Check In", () => begin("in")),
      ...(me.person.control ? [] : [tile("person", "My number and PIN", manage.mine)])));
  }
  function control() {
    flow = undefined;
    screen("Inventory Control", menu, "Menu", big(tile("move", "Move an item", () => begin("move")), tile("minus", "Remove an item", () => begin("remove")), tile("plus", "Add an item", () => begin("add")),
      tile("box", "Items", manage.items), tile("shelf", "Rooms, shelves and slots", manage.rooms), tile("count", "Count a slot", manage.count), tile("clock", "History", manage.history), tile("person", "People", manage.people)));
  }
  // `known` is what was already chosen on another screen: { item, from, to }.
  function begin(action, known = {}) {
    flow = { action, id: crypto.randomUUID(), known, ...known };
    next();
  }

  // Asks for the first thing that isn't known yet.
  function next() {
    const { needs } = actions[flow.action];
    const item = flow.item && findItem(flow.item);
    if (!item && !flow.fresh) return askItem();
    if (flow.fresh && !flow.fresh.title) return askTitle();
    for (const need of needs) {
      if (need === "item" || flow[need] !== undefined) continue;
      if (need === "who" || need === "loan") return askWho(item);
      if (need === "from") {
        const places = placesOf(item);
        if (places.length > 1) return askFrom(item, places);
        flow.from = places[0]?.id;
        if (flow.from === undefined) return askItem(problemWith(item));
      }
      if (need === "to") return askTo(item);
    }
    confirm(item);
  }

  // ---- Scan or look up ----

  function askItem(problem = "") {
    Object.assign(flow, { item: undefined, fresh: undefined, who: undefined, loan: undefined, from: flow.known.from, to: flow.known.to });
    const status = note(problem), list = el("ul", { className: "station-list" });
    const search = el("input", { type: "search", autocomplete: "off", autocorrect: "off", spellcheck: false, enterKeyHint: "search", placeholder: "Name or barcode number", "aria-label": "Name or barcode number" });
    const more = el("p", { className: "station-more" });
    const look = el("div", { hidden: true }, search, list, more);
    const choose = item => {
      const reason = problemWith(item);
      if (reason) { status.textContent = reason; return false; }
      flow.item = item.id;
      next();
      return true;
    };
    const detail = item => flow.action === "in" ? loansOf(item).map(loan => loan.who).join(", ") : [total(item) ? number(total(item)) + " here" : "None here", item.category].filter(Boolean).join(" · ");
    const fresh = title => { flow.fresh = { title: "", typed: title }; next(); };
    function fill() {
      const words = search.value.trim().toLowerCase();
      const usable = me.items.filter(item => !problemWith(item));
      const found = usable.filter(item => [item.title, item.category, ...item.barcodes].some(text => (text || "").toLowerCase().includes(words)));
      list.replaceChildren(...(flow.action === "add" ? [el("li", {}, button(words ? "Add “" + search.value.trim() + "” as a new item" : "It’s a new item", () => fresh(search.value.trim()), "station-new"))] : []),
        ...found.slice(0, SHOWN).map(item => el("li", {}, el("button", { type: "button", onclick: () => choose(item) }, el("strong", { textContent: item.title }), el("span", { textContent: detail(item) })))));
      more.textContent = found.length > SHOWN ? "Type a name to see the other " + number(found.length - SHOWN) + "." : found.length ? ""
        : usable.length ? "Nothing matches that." : flow.action === "out" && me.items.some(item => item.kept) ? "There’s nothing here to check out." : { in: "Nothing is checked out right now.", add: "" }[flow.action] ?? "The inventory is empty.";
    }
    search.oninput = fill;
    search.onkeydown = pressed => {
      if (pressed.key !== "Enter" || !search.value.trim()) return;
      const code = readCode(search.value);
      if (me.items.some(item => item.barcodes.some(barcode => sameCode(barcode, code)))) onScan(code);
      else search.blur();
    };
    step("Scan the item, or look it up", el("div", { className: "station-ways" },
      tile("scan", "Scan the barcode", () => { status.textContent = ""; cmCamera.open(scanned); }),
      tile("look", "Look it up", () => { look.hidden = false; fill(); search.focus(); })),
    el("p", { className: "station-hint", textContent: "A handheld scanner works too. Just scan." }), status, look);
    onScan = code => {
      const item = me.items.find(other => other.barcodes.some(barcode => sameCode(barcode, code)));
      if (item) return choose(item) ? { good: true, more: false } : { good: false, more: true, text: status.textContent };
      const slot = allSlots().find(other => sameCode(other.code, code));
      if (!slot && flow.action === "add") {
        flow.fresh = { title: "", barcode: code };
        next();
        return { good: true, more: false };
      }
      status.textContent = slot ? "That’s the label of " + slot.path + ". Scan the item instead." : code + " isn’t in the inventory. Look it up by name instead.";
      return { good: false, more: true, text: status.textContent };
    };
  }

  function askTitle() {
    const { barcode, typed = "" } = flow.fresh;
    const name = el("input", { autocomplete: "off", maxLength: 120, required: true, autocapitalize: "sentences", enterKeyHint: "next", value: typed, "data-focus": "" });
    step("What is it?", el("form", { autocomplete: "off", onsubmit: submitted => {
      submitted.preventDefault();
      if (!name.value.trim()) return;
      flow.fresh.title = name.value.trim();
      next();
    } }, el("p", { textContent: barcode ? barcode + " isn’t in the inventory yet. Give it a name to add it." : "Give the new item a name." }),
    el("label", { className: "device-field" }, "Name", name), el("button", { className: "device-large", textContent: "Next" })),
    barcode && me.items.length > 0 && button("It’s an item that’s already on the list", () => manage.attach(barcode, id => { flow.fresh = undefined; flow.item = id; next(); }), "station-scan"));
    name.focus();
  }

  // ---- Who ----

  const tagged = (name, id) => name + (id ? " · " + id : "");
  function askWho(item) {
    const taking = flow.action === "out", loans = taking ? [] : loansOf(item);
    // Someone who only sees their own things needs a person with Inventory Control for both.
    const about = note(), refused = (person, way) => {
      about.textContent = person?.view && !me.person.control ? "Only someone with Inventory Control can check things " + way + " " + person.name + "." : "";
      return Boolean(about.textContent);
    };
    const pick = person => { if (refused(person, "out to")) return; flow.who = person.id; next(); };
    const takeLoan = loan => { if (refused(me.people.find(person => person.id === loan.person), "in for")) return; flow.loan = loan.id; next(); };
    let several;
    const rows = (list = loans) => list.map(loan => el("li", {}, el("button", { type: "button", onclick: () => takeLoan(loan) }, el("strong", { textContent: tagged(loan.who, numberOf(loan.person)) }),
      el("span", { textContent: "Has " + number(loan.count) + " since " + day(loan.day) }))));
    const list = el("ul", { className: "station-list" }, ...(taking
      ? [el("li", {}, el("button", { type: "button", onclick: () => pick(me.person) }, el("strong", { textContent: "Me" }), el("span", { textContent: tagged(me.person.name, me.person.number) })))] : rows()));
    const found = typed => me.people.find(person => person.number === typed);
    const pad = keypad({ prompt: "Enter their ID number.", action: "Choose", max: 10,
      hint: typed => found(typed)?.name || "",
      async enter(typed, status) {
        const person = found(typed);
        if (!person) { status.textContent = "Nobody has the ID number " + typed + "."; return; }
        if (taking) return pick(person);
        several = loans.filter(loan => loan.person === person.id);
        if (several.length === 1) return takeLoan(several[0]);
        status.textContent = several.length ? "They have it more than once. Tap the one that’s coming back." : person.name + " doesn’t have this checked out.";
        if (several.length) list.replaceChildren(...rows(several));
      } });
    step(actions[flow.action].asks[taking ? "who" : "loan"], el("p", { className: "station-item", textContent: item.title }), about, el("div", { className: "station-split" }, list, pad));
  }

  // ---- Where ----

  const placeRow = (path, detail, run) => el("li", {}, el("button", { type: "button", onclick: run }, el("strong", { textContent: path }), detail && el("span", { textContent: detail })));
  function askFrom(item, places) {
    const status = note();
    step(actions[flow.action].asks.from, el("p", { className: "station-item", textContent: item.title }), status,
      el("ul", { className: "station-list" }, ...places.map(({ id, path, count }) => placeRow(path, number(count) + " here", () => { flow.from = id; next(); }))), slotScan());
    onScan = scanSlot(status, id => places.some(place => place.id === id) ? "" : "There’s no " + item.title + " in " + pathOf(id) + ".", id => { flow.from = id; });
  }
  const slotScan = () => button("Scan the shelf label", () => cmCamera.open(scanned), "station-scan");
  const scanSlot = (status, problem, use) => code => {
    const slot = allSlots().find(other => sameCode(other.code, code));
    const reason = slot ? problem(slot.id) : "That isn’t a shelf label.";
    if (reason) { status.textContent = reason; return { good: false, more: true, text: reason }; }
    use(slot.id);
    next();
    return { good: true, more: false };
  };

  function askTo(item, room) {
    const status = note(), slots = allSlots(), use = id => { flow.to = id; next(); };
    const rooms = [...new Set(slots.map(slot => slot.room))];
    // Many slots are easier to choose one room at a time.
    const split = slots.length > 24 && rooms.length > 1 && !room;
    const loan = flow.loan && me.loans.find(other => other.id === flow.loan);
    // Where it came from, or where there are some already.
    const likely = (loan ? [{ id: loan.from ?? "", detail: "Where it came from" }] : item ? placesOf(item).filter(({ id }) => id).map(({ id, count }) => ({ id, detail: number(count) + " already here" })) : [])
      .filter(({ id }) => id !== flow.from && pathOf(id)).slice(0, 4);
    const other = slots.filter(slot => slot.id !== flow.from && (!room || slot.room === room) && (room || !likely.some(({ id }) => id === slot.id)));
    const rows = room ? [] : likely.map(({ id, detail }) => placeRow(pathOf(id), detail, () => use(id)));
    if (split) rows.push(...rooms.map(choice => placeRow(choice.name + "…", "Choose a slot in this room", () => askTo(item, choice))));
    else rows.push(...other.map(slot => placeRow(slot.path, "", () => use(slot.id))));
    if (!room && flow.from !== "" && !likely.some(({ id }) => id === "")) rows.push(placeRow(LOOSE, "", () => use("")));
    step(actions[flow.action].asks.to, el("p", { className: "station-item", textContent: item?.title || flow.fresh.title }), status,
      room && button("← All rooms", () => askTo(item), "station-scan"), slots.length > 0 && slotScan(),
      el("ul", { className: "station-list" }, ...rows), !rows.length && el("p", { textContent: "There’s nowhere else to put it. Add rooms and shelves in Home Inventory first." }));
    onScan = scanSlot(status, id => id === flow.from ? "It’s already there. Scan another shelf label." : "", id => { flow.to = id; });
  }

  // ---- How many, and saving ----

  function confirm(item) {
    const { action, fresh } = flow, loan = flow.loan && me.loans.find(other => other.id === flow.loan);
    const title = item?.title || fresh.title;
    const most = action === "in" ? loan.count : action === "add" ? 1000 : Math.min(1000, countIn(item, flow.from));
    const holder = action === "out" ? me.people.find(person => person.id === flow.who) : undefined;
    const status = note(), count = el("input", { type: "text", inputMode: "numeric", autocomplete: "off", maxLength: 4, value: action === "in" ? loan.count : 1, "aria-label": "How many" });
    const amount = () => /^\d+$/.test(count.value) ? Number(count.value) : NaN;
    const show = value => { count.value = Math.min(most, Math.max(1, value || 1)); status.textContent = ""; };
    const change = need => Object.assign(button("Change", () => {
      flow[need] = undefined;
      if (need === "item") flow.fresh = undefined;
      // Something can't move to where it already is.
      if (need === "from") flow.to = undefined;
      flow.known = {};
      next();
    }, "station-change"), { ariaLabel: "Change " + { item: "the item", who: "who", loan: "who", from: "where from", to: "where to" }[need] });
    const row = (label, value, need) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }), need && change(need));
    const rows = el("dl", { className: "station-facts" }, row("Item", title, "item"),
      holder && row("Checked out to", tagged(holder.name, holder.number), "who"), loan && row("Returned by", tagged(loan.who, numberOf(loan.person)), loansOf(item).length > 1 && "loan"),
      flow.from !== undefined && row("From", pathOf(flow.from), placesOf(item).length > 1 && "from"), flow.to !== undefined && row("To", pathOf(flow.to), "to"));
    const stepper = el("div", { className: "station-count" }, Object.assign(button("−", () => show(amount() - 1)), { ariaLabel: "One less" }), count,
      Object.assign(button("+", () => show((amount() || 0) + 1)), { ariaLabel: "One more" }), action !== "add" && most > 1 && button("All " + number(most), () => show(most)));
    const save = button(actions[action].button, async () => {
      if (save.disabled) return;
      const many = amount();
      if (!(many >= 1 && many <= most)) { status.textContent = "Enter how many, from 1 to " + number(most) + "."; return; }
      const wanted = { op: flow.id, item: item?.id || flow.id, count: many };
      const value = action === "out" ? { do: "out", ...wanted, from: flow.from, to: flow.who } : action === "in" ? { do: "in", ...wanted, loan: flow.loan, to: flow.to }
        : fresh ? { do: "new", ...wanted, title: fresh.title, barcode: fresh.barcode, to: flow.to } : { do: "stock", ...wanted, from: flow.from, to: flow.to };
      const session = me.session;
      sheet.inert = save.disabled = true;
      status.textContent = "Saving…";
      try {
        const reply = await call("station", { session, ...value }, 40000);
        // Someone may have started over while this was on its way.
        if (me?.session !== session || !save.isConnected) return;
        me = { ...reply, session };
        const left = item && findItem(item.id);
        done(many, title, holder, loan, value.to, action === "remove" && left && !total(left));
      } catch (error) {
        if (me?.session !== session || !save.isConnected) return;
        sheet.inert = save.disabled = false;
        // It may have been saved, so only the very same change can be sent again. That one counts once.
        if (error.offline || error.again) {
          rows.inert = stepper.inert = true;
          save.textContent = "Try again";
        }
        failed(error, status);
      }
    }, "device-large");
    const sheet = el("div", { className: "station-confirm" }, rows, el("p", { className: "station-label", textContent: "How many?" }), stepper, status, save);
    step(flow.action === "out" || flow.action === "in" ? actions[action].title + "?" : actions[action].title, sheet);
  }

  function done(many, title, holder, loan, to, empty) {
    const { action, from, fresh, id } = flow, what = (many > 1 ? number(many) + " × " : "") + title;
    const text = action === "out" ? what + " is checked out to " + holder.name + "." : action === "in" ? what + " is back in " + pathOf(to) + "." : action === "move" ? what + " moved to " + pathOf(to) + "."
      : action === "remove" ? what + " was removed from " + pathOf(from) + "." : what + " was added to " + pathOf(to) + ".";
    flow = undefined;
    screen("Done", undefined, undefined, el("div", { className: "device-message", role: "status" }, el("span", { className: "device-check", "aria-hidden": "true", textContent: "✓" }),
      el("h1", { textContent: { out: "Checked out", in: "Checked in", move: "Moved", remove: "Removed", add: "Added" }[action] }), el("p", { textContent: text.replace(" in " + LOOSE, " in the inventory, not in a slot").replace(" to " + LOOSE, " to the inventory, not in a slot").replace(" from " + LOOSE, "") + (empty ? " There are 0 left. Its name and barcode stay on the list, so you can add more later." : "") }),
      el("div", { className: "station-after" }, button({ out: "Check out another", in: "Check in another", move: "Move another", remove: "Remove another", add: "Add another" }[action], () => begin(action), "device-large"),
        action === "add" && fresh && button("Add details", () => manage.edit(id)), button("Menu", menu), button("Sign out", home))));
  }

  // The rest of Home Inventory (manage.js). It can use these, but only this file knows who is signed in.
  const manage = cmManage({
    get me() { return me; }, screen, note, failed, begin, control, menu, keypad, tile, readCode, sameCode, findItem, allSlots, pathOf, countIn, total, placesOf, loansOf, number, byName, day, numberOf,
    scanWith(run) { onScan = run; }, camera: () => cmCamera.open(scanned),
    save: (...change) => send("manage", ...change),
    savePerson: (...change) => send("person", ...change),
    saveMine: (...change) => send("me", undefined, ...change)
  });
  // Saves a change and answers whether it worked. Nothing happens if someone left meanwhile.
  async function send(action, what, value, status, sheet) {
    if (sheet.inert) return false;
    const session = me.session, here = () => me?.session === session && sheet.isConnected;
    sheet.inert = true;
    status.textContent = "Saving…";
    try {
      const reply = await call("station", { session, do: action, what, value }, 40000);
      if (!here()) return false;
      me = { ...reply, session };
      return true;
    } catch (error) {
      if (!here()) return false;
      sheet.inert = false;
      failed(error, status);
      return false;
    }
  }

  // ---- Scanning ----

  function scanned(value) {
    touch();
    const code = readCode(value);
    return onScan && code ? onScan(code) : { good: false, more: false };
  }
  // A handheld scanner types a barcode very fast and then presses Enter. It works wherever the cursor is.
  let burst = { text: "", at: 0 };
  document.addEventListener("keydown", event => {
    if (!onScan || camera.open || event.ctrlKey || event.metaKey || event.altKey) return;
    const now = performance.now(), quick = now - burst.at < 60;
    if (event.key.length === 1) {
      if (!quick) {
        const field = event.target.matches?.("input") ? event.target : null;
        burst = { text: "", field, before: field?.value };
      }
      burst.text += event.key;
      burst.at = now;
    } else if (event.key === "Enter" && quick && burst.text.length >= 4) {
      const { text, field, before } = burst;
      burst = { text: "", at: 0 };
      event.preventDefault();
      event.stopPropagation();
      if (field) {
        field.value = before;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      scanned(text);
    }
  }, true);

  return { open: () => signIn(), end, pause: () => { if (camera.open) camera.close(); } };
};
