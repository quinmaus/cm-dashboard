"use strict";

// The pages for people who make events. Guests use only guest.js, and helpers at the door only door.js.
if (!["event", "door"].some(name => new URLSearchParams(location.search).has(name))) (() => {
  const { colors, el, button, plural, day, time, moment, clock, qr, saveQr, save: saveFile, spaced } = cmBox;
  const byId = id => document.getElementById(id);
  const status = byId("status");
  const editorStatus = byId("editor-status");
  const dialog = byId("dialog");
  const panel = byId("panel");
  const states = { "": "Tickets open", off: "Not open", time: "Tickets closed", full: "All taken" };
  const tabs = ["details", "guests", "door"];
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
  const address = location.origin + location.pathname;
  const link = id => address + "?event=" + id;
  const doorLink = ({ id, door }) => address + "?door=" + id + "#" + door;
  const ended = ({ at }) => (at.ends || at.starts + 10800000) < Date.now();

  // The open event: { id, revision, open, event, door, at, taken, count, closed }.
  let current;
  let tab = "details";
  let dirty = false;
  let view;
  let closeDoor;

  async function api(action, value) {
    try { return await cmBox.post(action, value, sessionStorage.getItem("cm-apps.session")); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await cmSession.request("account");
      return cmBox.post(action, value, sessionStorage.getItem("cm-apps.session"));
    }
  }
  const work = (control, busy, run, feedback = editorStatus) => cmBox.work(control, busy, run, feedback);
  const copyButton = (text, value, feedback, done) => button(text, () => cmBox.copy(value, feedback, done));

  function ask(title, message, action, run) {
    const feedback = el("p", { role: "status", className: "box-status" });
    const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
      el("div", { className: "box-actions" }, confirm, button("Cancel", () => dialog.close())));
    dialog.showModal();
  }

  // ---- The list of events ----

  const pad = value => String(value).padStart(2, "0");
  // Next Saturday at 7 PM, on this device's clock.
  function soon() {
    const date = new Date();
    date.setDate(date.getDate() + (6 - date.getDay() || 7));
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T19:00";
  }
  byId("new-event").onclick = () => work(byId("new-event"), "Creating…", async () => {
    current = await api("save", { id: crypto.randomUUID(), revision: null, open: false, event: { title: "Untitled event", starts: soon(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone, limit: Number(cmLayout.setting("limit")) || 50, each: Number(cmLayout.setting("each")) || 4,
      types: [{ id: newId(), name: "General admission" }] } });
    go(current.id);
    byId("event-title").select();
  }, status);

  function drawList(events) {
    const row = item => el("li", {},
      el("span", { className: "box-date", "aria-hidden": "true" }, el("small", { textContent: new Date(item.starts + "Z").toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }) }),
        el("strong", { textContent: Number(item.starts.slice(8, 10)) })),
      el("div", {}, el("a", { href: "?open=" + item.id, textContent: item.title, onclick: clicked => {
        if (clicked.ctrlKey || clicked.metaKey || clicked.shiftKey) return;
        clicked.preventDefault();
        go(item.id);
      } }), el("p", { textContent: day(item.starts) + ", " + time(item.starts) + (item.place ? " · " + item.place : "") }),
      el("p", { textContent: item.count.toLocaleString("en-US") + " of " + plural(item.limit, "ticket") + " taken" })),
      !ended(item) && el("span", { className: "box-badge" + (item.closed ? "" : " on"), textContent: states[item.closed] }),
      el("div", { className: "box-actions" }, button("Guests", () => go(item.id, "guests")), !ended(item) && button("Door", () => go(item.id, "door"))));
    const coming = events.filter(item => !ended(item)).sort((a, b) => a.at.starts - b.at.starts);
    const past = events.filter(ended).sort((a, b) => b.at.starts - a.at.starts);
    byId("event-list").replaceChildren(...coming.map(row), ...(coming.length ? [] : [el("li", { textContent: "No events coming up. Make one, then share its link or QR code." })]));
    byId("past-list").replaceChildren(...past.map(row));
    byId("past").hidden = !past.length;
  }

  // ---- Moving between pages ----

  function go(id, next = "details") {
    if (!leave(id)) return;
    history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "details" && { tab: next }) }) : location.pathname);
    route();
  }
  const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");

  async function route() {
    const query = new URLSearchParams(location.search);
    const id = query.get("open");
    tab = tabs.includes(query.get("tab")) ? query.get("tab") : "details";
    const here = view = {};
    closeDoor?.();
    closeDoor = undefined;
    byId("home").hidden = Boolean(id);
    byId("editor").hidden = !id;
    document.title = "Box office | CM Apps";
    if (!id) {
      current = undefined;
      setDirty(false);
      status.textContent = "Loading your events…";
      try {
        const { events } = await api("list");
        if (here !== view) return;
        drawList(events);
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
    drawEditor();
  }

  addEventListener("popstate", () => {
    const id = new URLSearchParams(location.search).get("open");
    if (leave(id)) route();
    else history.pushState(null, "", "?" + new URLSearchParams({ open: current.id, tab }));
  });
  addEventListener("beforeunload", leaving => { if (dirty) leaving.preventDefault(); });
  byId("back").onclick = clicked => { clicked.preventDefault(); go(); };

  for (const node of document.querySelectorAll("[data-tab]")) {
    node.onclick = () => current && go(current.id, node.dataset.tab);
    node.onkeydown = pressed => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[pressed.key];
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

  let saving = false;
  async function save(open = current.open) {
    // Typing while a save is on its way stays unsaved, so it isn't lost.
    if (saving) throw new Error("Still saving. Try again in a moment.");
    saving = true;
    const { id, revision, event } = current;
    const sent = JSON.stringify(event);
    try {
      const saved = await api("save", { id, revision, open, event });
      if (current?.id !== id) return;
      // The boxes on the page belong to this copy of the event, so it stays.
      const same = JSON.stringify(event) === sent;
      const acting = byId("editor-actions").contains(document.activeElement);
      current = { ...saved, event };
      setDirty(!same);
      drawHead();
      if (acting) byId("save").focus();
    } finally { saving = false; }
  }

  function drawHead() {
    const { id, event, open, closed, count } = current;
    byId("editor-title").textContent = event.title || "Untitled";
    document.title = (event.title || "Untitled") + " | Box office";
    const state = byId("editor-state");
    state.hidden = false;
    state.textContent = states[closed];
    state.classList.toggle("on", !closed);
    byId("tab-guests").textContent = "Guests" + (count ? " (" + count.toLocaleString("en-US") + ")" : "");
    const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved."; }));
    saveButton.id = "save";
    const openButton = open
      ? button("Stop giving out tickets", () => work(openButton, "Stopping…", async () => { await save(false); return "Stopped. Tickets people already have still work."; }))
      : button("Open tickets", () => work(openButton, "Opening…", async () => { await save(true); share(); }), "primary");
    byId("editor-actions").replaceChildren(saveButton, openButton, ...(open ? [button("Share", share)] : []),
      button("Make a copy", () => ask("Make a copy?", "The copy has the same details and no guests. It starts closed, so you can change the date first.", "Make a copy", async () => {
        if (dirty) await save();
        const copy = await api("save", { id: crypto.randomUUID(), revision: null, open: false, event: { ...current.event, notice: "", title: ("Copy of " + current.event.title).slice(0, 120) } });
        current = copy;
        go(copy.id);
      })),
      button("Delete", () => ask("Delete this event?", count ? plural(count, "ticket") + " will stop working, and the guest list is erased. You can’t undo it." : "You can’t undo it.",
        "Delete", async () => {
          await api("delete", { id });
          setDirty(false);
          go();
        }), "box-delete"));
    setDirty(dirty);
  }

  function share() {
    const { id, closed, event } = current;
    const field = el("input", { value: link(id), readOnly: true, onfocus: () => field.select() });
    const feedback = el("p", { role: "status", className: "box-status" });
    const picture = button("Save the QR code", () => work(picture, "Saving…", async () => { await saveQr(link(id), event.title + " tickets QR code"); return "Saved. Put it on a poster or a slide."; }, feedback));
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: closed ? "People can’t get tickets yet" : "Tickets are open" }),
      el("p", { textContent: closed === "time" ? "The time to stop giving out tickets has passed. Change it in Details."
        : closed === "full" ? "Every ticket is taken. Raise the number of tickets in Details." : "Anyone with this link or code can get free tickets. They don’t need an account." }),
      qr(link(id), "QR code for this event’s ticket page"), el("label", { className: "box-field" }, "Link", field), feedback,
      el("div", { className: "box-actions" }, Object.assign(copyButton("Copy link", link(id), feedback, "Link copied."), { className: "primary" }), picture,
        el("a", { className: "box-button", href: link(id), target: "_blank", rel: "noopener", textContent: "Open the page" }), button("Done", () => dialog.close())));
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
    ({ details: drawDetails, guests: drawGuests, door: drawDoor })[tab]();
  }

  // An input kept in step with one value of the event.
  function input(target, name, props = {}, tag = "input") {
    const node = el(tag, { ...props, value: target[name] ?? "" });
    node.addEventListener("input", () => {
      target[name] = props.type === "number" ? (node.value === "" ? undefined : Number(node.value)) : node.value;
      changed();
    });
    return node;
  }
  const labeled = (text, node, help) => el("label", { className: "box-field" }, text, node, help && el("small", { textContent: help }));

  function drawDetails(focus) {
    const { event, taken } = current;
    const title = input(event, "title", { id: "event-title", maxLength: 120, required: true, className: "box-title" });
    title.addEventListener("input", () => { byId("editor-title").textContent = title.value || "Untitled"; });
    const starts = input(event, "starts", { type: "datetime-local", required: true }), ends = input(event, "ends", { type: "datetime-local" });
    let before = event.starts;
    // Moving the start moves the end with it.
    starts.addEventListener("change", () => {
      if (event.ends && event.starts && before) {
        event.ends = new Date(Date.parse(event.ends + "Z") + Date.parse(event.starts + "Z") - Date.parse(before + "Z")).toISOString().slice(0, 16);
        ends.value = event.ends;
      }
      before = event.starts || before;
    });
    const elsewhere = event.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone;
    const askEmail = el("input", { type: "checkbox", checked: Boolean(event.askEmail), onchange: () => { event.askEmail = askEmail.checked; changed(); } });
    const color = el("div", { className: "box-colors", role: "radiogroup", "aria-label": "Ticket color" }, ...Object.entries(colors).map(([id, value]) => {
      const choice = el("input", { type: "radio", name: "color", value: id, checked: id === event.color, "aria-label": id[0].toUpperCase() + id.slice(1), title: id[0].toUpperCase() + id.slice(1),
        onchange: () => { event.color = id; changed(); } });
      choice.style.setProperty("--swatch", value);
      return choice;
    }));
    const several = event.types.length > 1;
    panel.replaceChildren(
      el("section", { className: "card" }, el("h3", { textContent: "The event" }), labeled("Name", title),
        el("div", { className: "box-row" }, labeled("Starts", starts), labeled("Ends (optional)", ends)),
        elsewhere && el("p", { textContent: "Times are for the clock in " + event.zone.replaceAll("_", " ") + "." }),
        labeled("Place (optional)", input(event, "place", { maxLength: 200, placeholder: "Building, room or address" })),
        labeled("Description (optional)", input(event, "description", { maxLength: 2000, rows: 3 }, "textarea")),
        el("div", { className: "box-field" }, "Ticket color", color)),
      el("section", { className: "card" }, el("h3", { textContent: "Tickets" }),
        el("div", { className: "box-row" }, labeled("Tickets in all", input(event, "limit", { type: "number", min: 1, max: 2000 }), current.count ? current.count.toLocaleString("en-US") + " taken so far" : undefined),
          labeled("Most for each person", input(event, "each", { type: "number", min: 1, max: 20 }), "This goes by browser."),
          labeled("Stop giving them out (optional)", input(event, "closes", { type: "datetime-local" }), "Otherwise they stop when the event starts.")),
        el("p", { className: "box-label", textContent: "Kinds of tickets" }),
        el("ul", { className: "box-types" }, ...event.types.map((type, index) => el("li", {},
          input(type, "name", { id: "type-" + type.id, maxLength: 60, "aria-label": "Kind of ticket " + (index + 1), placeholder: "Such as Adult, Child or Balcony" }),
          several && el("label", { className: "box-most" }, "At most", input(type, "limit", { type: "number", min: 1, max: 2000, placeholder: "Any" })),
          several && Object.assign(button("×", () => {
            if (taken[type.id]) { editorStatus.textContent = "People already have “" + type.name + "” tickets, so that kind can’t be removed."; return; }
            event.types.splice(index, 1);
            changed();
            drawDetails("#type-" + event.types[Math.max(0, index - 1)].id);
          }), { ariaLabel: "Remove kind of ticket " + (index + 1), title: "Remove" })))),
        event.types.length < 10 && button("Add a kind of ticket", () => {
          const type = { id: newId(), name: "" };
          event.types.push(type);
          changed();
          drawDetails("#type-" + type.id);
        }),
        el("label", { className: "box-check" }, askEmail, "Ask guests for their email address")),
      el("section", { className: "card" }, el("h3", { textContent: "Message for guests" }),
        labeled("Shown above everyone’s tickets (optional)", input(event, "notice", { maxLength: 500, rows: 2, placeholder: "Such as: We moved indoors, to the gym." }, "textarea"),
          "Guests see changes here, and to the time or place, when they open their tickets. Nothing is emailed to them.")));
    if (focus) panel.querySelector(focus)?.focus();
  }

  // ---- Guests ----

  async function drawGuests() {
    const here = view = {};
    const { id } = current;
    if (!panel.querySelector("#guest-list")) panel.replaceChildren(el("p", { role: "status", textContent: "Loading guests…" }));
    let loaded;
    try { loaded = await api("guests", { id }); }
    catch (error) {
      if (here === view) panel.replaceChildren(el("p", { textContent: error.message }), button("Try again", drawGuests));
      return;
    }
    if (here !== view) return;
    // Unsaved changes in Details stay, so only the numbers are taken from here.
    Object.assign(current, { count: loaded.count, closed: loaded.closed, taken: loaded.taken });
    drawHead();
    const { event, guests } = loaded;
    const names = new Map(event.types.map(type => [type.id, type.name]));
    const tickets = guests.flatMap(guest => guest.tickets).filter(ticket => !ticket.returned);
    const arrived = tickets.filter(ticket => ticket.used).length;
    const figure = (value, label) => el("div", {}, el("strong", { textContent: value.toLocaleString("en-US") }), el("span", { textContent: label }));
    const search = el("input", { type: "search", placeholder: "Name, email or code", "aria-label": "Find a guest", value: panel.querySelector("#guest-search")?.value || "", id: "guest-search" });
    const list = el("ul", { id: "guest-list", className: "box-guests" }), more = button("Show more", () => add());
    const emails = [...new Set(guests.filter(guest => guest.email && guest.tickets.some(ticket => !ticket.returned)).map(guest => guest.email))];

    const row = guest => {
      const active = guest.tickets.filter(ticket => !ticket.returned), present = active.filter(ticket => ticket.used).length;
      return el("li", {}, el("details", {}, el("summary", {}, el("strong", { textContent: guest.name }), " ",
        el("span", { textContent: active.length ? plural(active.length, "ticket") + (present ? " · " + (present === active.length ? "here" : present + " here") : "") : "gave back their tickets" })),
      el("div", { className: "box-guest" },
        el("p", { textContent: [guest.email, (guest.added ? "Added by you " : "Got tickets ") + moment(guest.at)].filter(Boolean).join(" · ") }),
        el("ul", {}, ...guest.tickets.map(ticket => el("li", {}, el("code", { textContent: spaced(ticket.code) }), el("span", { textContent: [names.get(ticket.type), ticket.returned ? "canceled or given back" : ticket.used ? "in at " + clock(ticket.used) : ""].filter(Boolean).join(" · ") }),
          !ticket.returned && button("Cancel", () => ask("Cancel this ticket?", "Its code stops working at the door, and someone else can take the spot. " + guest.name + " isn’t told.", "Cancel ticket", async () => {
            await api("cancel", { id, ticket: ticket.id });
            drawGuests();
          }), "box-delete")))),
        active.length > 0 && copyButton("Copy their ticket link", link(id) + "#" + guest.key, editorStatus, "Link copied. Send it only to " + guest.name + ", because anyone with it can use the tickets."))));
    };
    let matches = [];
    function add() {
      list.append(...matches.slice(list.children.length, list.children.length + 50).map(row));
      more.hidden = list.children.length >= matches.length;
    }
    function find() {
      const words = search.value.toLowerCase().trim(), code = words.replace(/\s/g, "").toUpperCase();
      matches = guests.filter(guest => !words || (guest.name + " " + guest.email).toLowerCase().includes(words) || guest.tickets.some(ticket => ticket.code.startsWith(code)))
        .sort((a, b) => a.name.localeCompare(b.name));
      list.replaceChildren();
      add();
      if (!matches.length) list.append(el("li", { textContent: guests.length ? "Nobody matches that." : current.open ? "No guests yet. Share the link to give out tickets." : "No guests yet. Open tickets, then share the link." }));
    }
    search.oninput = find;
    panel.replaceChildren(el("div", { className: "box-figures" }, figure(tickets.length, "tickets taken"), figure(Math.max(0, event.limit - tickets.length), "left"), figure(arrived, "here")),
      el("div", { className: "box-actions" }, button("Add guests", () => addGuests(event), "primary"), button("Refresh", drawGuests),
        guests.length > 0 && button("Download list", () => download(event, guests, names)),
        emails.length > 0 && copyButton("Copy email addresses", emails.join(", "), editorStatus, (emails.length === 1 ? "1 address" : emails.length.toLocaleString("en-US") + " addresses") + " copied. Paste them into Bcc, so guests don’t see each other’s.")),
      el("section", { className: "card" }, guests.length > 0 && search, list, more));
    find();
  }

  function addGuests(event) {
    const feedback = el("p", { role: "status", className: "box-status" });
    const name = el("input", { maxLength: 80, required: true });
    const picks = event.types.map((type, index) => [type.id, el("input", { type: "number", min: 0, max: 100, value: index ? 0 : 1 }), type.name]);
    const arrived = el("input", { type: "checkbox" });
    const submit = el("button", { className: "primary", textContent: "Add" });
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: "Add guests" }), el("form", { onsubmit: submitted => {
      submitted.preventDefault();
      work(submit, "Adding…", async () => {
        await api("add", { id: current.id, name: name.value, picks: Object.fromEntries(picks.map(([type, count]) => [type, Number(count.value) || 0])), arrived: arrived.checked });
        dialog.close();
        editorStatus.textContent = "Added " + name.value.trim() + ".";
        drawGuests();
      }, feedback);
    } }, labeled("Name", name), el("div", { className: "box-row" }, ...picks.map(([, count, kind]) => labeled(event.types.length > 1 ? kind : "Tickets", count))),
    el("label", { className: "box-check" }, arrived, "They’re here now"), feedback,
    el("div", { className: "box-actions" }, submit, button("Cancel", () => dialog.close()))));
    dialog.showModal();
    name.focus();
  }

  function download(event, guests, names) {
    const stamp = at => at ? new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ") : "";
    const rows = [["Name", "Email", "Kind of ticket", "Code", "Got it", "Arrived"], ...guests.flatMap(guest => guest.tickets.filter(ticket => !ticket.returned)
      .map(ticket => [guest.name, guest.email, names.get(ticket.type) || "", ticket.code, stamp(guest.at), stamp(ticket.used)]))];
    // Anyone can get a ticket, so text that a spreadsheet would run as a formula stays text.
    const cell = value => '"' + (/^[\s\uFEFF]*[=+\-@]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"';
    saveFile(new Blob(["\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv" }), event.title + " guests.csv");
  }

  // ---- The door ----

  function drawDoor() {
    const door = el("div"), feedback = el("p", { role: "status", className: "box-status" });
    panel.replaceChildren(door, el("section", { className: "card" }, el("h3", { textContent: "Helpers at the door" }),
      el("p", { textContent: "Send helpers the door link. They can check tickets on their own phone without an account, and see guests’ names but not their email addresses." }),
      el("div", { className: "box-actions" }, copyButton("Copy door link", doorLink(current), feedback, "Door link copied. Send it only to helpers."),
        button("Show as a QR code", () => {
          dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: "Door link" }), el("p", { textContent: "A helper can point their phone’s camera here." }),
            qr(doorLink(current), "QR code for the door link"), el("div", { className: "box-actions" }, button("Done", () => dialog.close(), "primary")));
          dialog.showModal();
        }),
        button("Make a new link", () => ask("Make a new door link?", "The old link stops working for everyone who has it.", "Make a new link", async () => {
          const { door: key } = await api("door-reset", { id: current.id });
          current.door = key;
          closeDoor?.();
          drawDoor();
          editorStatus.textContent = "Made a new door link. Send it to your helpers again.";
        }))), feedback));
    closeDoor?.();
    closeDoor = cmDoor.mount(door, { id: current.id, key: current.door });
  }

  // ---- Start ----

  byId("sign-in").onclick = clicked => {
    clicked.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async clicked => {
    clicked.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };

  (async () => {
    status.textContent = "Opening Box office…";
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
      status.append("Box office is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
      return;
    }
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    route();
  })();
})();
