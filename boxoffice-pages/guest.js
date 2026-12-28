"use strict";

// Shared by every page here: calls the Box office service, writes dates and draws tickets.
// At the end, opens the page where guests get their tickets, which needs no account.
window.cmBox = (() => {
  // Dark enough for white text. Tickets look the same in light and dark mode.
  const colors = { green: "#19594a", blue: "#1f4f8f", purple: "#5b3a94", pink: "#9c2c66", red: "#9a2b24", orange: "#8f4a0e", gray: "#434c49" };

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (name in node) node[name] = value;
      else node.setAttribute(name, value);
    }
    node.append(...children.filter(child => child !== undefined && child !== null && child !== false));
    return node;
  }
  const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });
  const plural = (count, word) => count.toLocaleString("en-US") + " " + word + (count === 1 ? "" : "s");

  // An error with `offline` means that the service never answered.
  async function post(action, value, token, wait = 20000) {
    let response;
    try {
      response = await fetch(window.CM_BOXOFFICE_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }),
        signal: AbortSignal.timeout(wait) });
      if (!response.ok) throw new Error();
      response = await response.json();
    } catch { throw Object.assign(new Error("Could not reach Box office. Check your connection and try again."), { offline: true }); }
    if (response.error) throw Object.assign(new Error(response.error), response);
    return response;
  }

  // ---- Dates. An event keeps the time that the clock there shows, so it reads the same everywhere. ----

  const wall = value => new Date(value + "Z");
  const say = (value, options) => new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(wall(value));
  // Names the time zone only for people whose own clock shows something else.
  function zoneName({ starts, zone, at }) {
    const local = new Date(at.starts - new Date(at.starts).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    if (local === starts) return "";
    return " " + (new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: "short" }).formatToParts(at.starts).find(part => part.type === "timeZoneName")?.value || zone);
  }
  const day = value => say(value, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = value => say(value, { hour: "numeric", minute: "2-digit" });
  function when(event) {
    const { starts, ends } = event, zone = zoneName(event);
    if (!ends) return day(starts) + ", " + time(starts) + zone;
    // A party that ends after midnight is still one evening.
    if (wall(ends) - wall(starts) < 86400000) return day(starts) + ", " + time(starts) + " to " + time(ends) + zone;
    return day(starts) + ", " + time(starts) + " to " + day(ends) + ", " + time(ends) + zone;
  }
  const moment = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const clock = value => new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  // ---- QR codes ----

  const BORDER = 4;
  let library;
  async function cells(text) {
    const { default: qrcode } = await (library ||= import("./qrcode.js"));
    const code = qrcode(0, "M");
    // Codes in capitals and digits make a coarser picture, which scans quicker from a dim screen.
    code.addData(text, /^[0-9A-Z]+$/.test(text) ? "Alphanumeric" : "Byte");
    code.make();
    const count = code.getModuleCount(), dark = [];
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) dark.push([x + BORDER, y + BORDER]);
    return { size: count + 2 * BORDER, dark };
  }
  // Always black on white, because many scanners can't read it the other way around.
  async function paint(context, text, x, y, width) {
    const { size, dark } = await cells(text), step = width / size;
    context.fillStyle = "#fff";
    context.fillRect(x, y, width, width);
    context.fillStyle = "#000";
    for (const [column, row] of dark) context.fillRect(Math.floor(x + column * step), Math.floor(y + row * step), Math.ceil(step), Math.ceil(step));
  }
  function qr(text, label) {
    const node = el("div", { className: "box-qr", role: "img", "aria-label": label });
    cells(text).then(({ size, dark }) => {
      node.innerHTML = `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${dark.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}"/></svg>`;
    }).catch(() => { node.textContent = "The code picture couldn’t load. Reload the page."; });
    return node;
  }
  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: name.replace(/[\\/:*?"<>|]+/g, " ").trim() }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  async function saveQr(text, name) {
    const canvas = el("canvas", { width: 1200, height: 1200 });
    await paint(canvas.getContext("2d"), text, 0, 0, 1200);
    save(await new Promise(resolve => canvas.toBlob(resolve, "image/png")), name + ".png");
  }

  // ---- Tickets ----

  const spaced = code => code.slice(0, 5) + " " + code.slice(5);

  function ticket(event, { code, type, used }, name, number, of) {
    const node = el("article", { className: "ticket" + (used ? " ticket-used" : ""), "aria-label": "Ticket " + number + " of " + of },
      el("div", { className: "ticket-main" }, el("p", { className: "ticket-kind", textContent: type + (of > 1 ? " · " + number + " of " + of : "") }),
        el("h3", { textContent: event.title }), el("p", { textContent: when(event) }), event.place && el("p", { textContent: event.place }),
        el("p", { className: "ticket-name", textContent: name })),
      el("div", { className: "ticket-stub" }, qr(code, "Ticket code " + code), el("p", { className: "ticket-code", textContent: spaced(code) }),
        used && el("p", { className: "ticket-state", textContent: "✓ Used " + moment(used) })));
    node.style.setProperty("--ticket", colors[event.color] || colors.green);
    return node;
  }

  // The same ticket as a picture, for people who want it without a connection.
  async function saveTicket(event, { code, type }, name, number, of) {
    const width = 1080, edge = 80, canvas = el("canvas", { width, height: 1800 });
    let paper = canvas.getContext("2d");
    const font = (size, bold) => { paper.font = (bold ? "700 " : "400 ") + size + "px system-ui, -apple-system, 'Segoe UI', sans-serif"; };
    let y = 70;
    const write = (text, size, bold, limit) => {
      font(size, bold);
      const lines = [];
      for (const word of text.split(/\s+/)) {
        const longer = lines.length ? lines.at(-1) + " " + word : word;
        if (lines.length && paper.measureText(longer).width <= width - 2 * edge) lines[lines.length - 1] = longer;
        else lines.push(word);
      }
      if (lines.length > limit) lines[limit - 1] += "…";
      for (const line of lines.slice(0, limit)) {
        y += size;
        paper.fillText(line, edge, y, width - 2 * edge);
        y += size * .25;
      }
      y += 18;
    };
    const top = () => {
      y = 70;
      paper.fillStyle = "#fff";
      write(type + (of > 1 ? " · " + number + " of " + of : ""), 38, true, 1);
      write(event.title, 72, true, 3);
      write(when(event), 40, false, 3);
      if (event.place) write(event.place, 40, false, 3);
      write(name, 44, true, 2);
    };
    // Written once to measure it, then again on the finished size.
    top();
    const band = Math.round(y + 50), square = 720;
    canvas.height = band + square + 230;
    paper = canvas.getContext("2d");
    paper.fillStyle = "#fff";
    paper.fillRect(0, 0, width, canvas.height);
    paper.fillStyle = colors[event.color] || colors.green;
    paper.fillRect(0, 0, width, band);
    top();
    await paint(paper, code, (width - square) / 2, band + 40, square);
    paper.fillStyle = "#000";
    paper.textAlign = "center";
    paper.font = "700 64px ui-monospace, Menlo, Consolas, monospace";
    paper.fillText(spaced(code), width / 2, band + square + 120);
    save(await new Promise(resolve => canvas.toBlob(resolve, "image/png")), event.title + " ticket" + (of > 1 ? " " + number : "") + ".png");
  }

  // A calendar file that every calendar app opens.
  function saveCalendar(id, event, link) {
    const stamp = value => new Date(value).toISOString().replace(/[-:]|\.\d+/g, "");
    const escaped = value => value.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
    // Lines longer than 75 bytes have to be folded.
    const fold = line => {
      const parts = [""];
      let size = 0;
      for (const letter of line) {
        const bytes = new TextEncoder().encode(letter).length;
        if (size + bytes > 73) { parts.push(""); size = 0; }
        parts[parts.length - 1] += letter;
        size += bytes;
      }
      return parts.join("\r\n ");
    };
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CM Apps//Box office//EN", "BEGIN:VEVENT", "UID:" + id + "@boxoffice.charlesmaus.com",
      "DTSTAMP:" + stamp(Date.now()), "DTSTART:" + stamp(event.at.starts), "DTEND:" + stamp(event.at.ends || event.at.starts + 7200000),
      "SUMMARY:" + escaped(event.title), event.place && "LOCATION:" + escaped(event.place), "DESCRIPTION:" + escaped("Your tickets: " + link),
      "END:VEVENT", "END:VCALENDAR"].filter(Boolean);
    save(new Blob([lines.map(fold).join("\r\n") + "\r\n"], { type: "text/calendar" }), event.title + ".ics");
  }

  // Runs something from a button, with its progress or problem in `feedback`.
  async function work(control, busy, run, feedback) {
    if (control.disabled) return;
    control.disabled = true;
    feedback.textContent = busy;
    try { feedback.textContent = await run() || ""; }
    catch (error) { feedback.textContent = error.message; }
    finally { control.disabled = false; }
  }
  async function copy(text, feedback, done) {
    try {
      await navigator.clipboard.writeText(text);
      feedback.textContent = done;
    } catch { feedback.textContent = "Copy this: " + text; }
  }

  // The design and announcements that every app shows, on the pages without an account.
  const dress = () => cmSession.request("layout-get").then(({ layout, banners }) => {
    cmLayout.update(layout);
    cmLayout.showBanners(banners);
  }).catch(() => {});
  function openPublic() {
    const host = document.getElementById("public");
    document.getElementById("home").hidden = true;
    host.hidden = false;
    dress();
    return host;
  }

  return { colors, el, button, plural, post, when, day, time, moment, clock, qr, saveQr, save, ticket, saveTicket, saveCalendar, spaced, work, copy, openPublic };
})();

(() => {
  const id = new URLSearchParams(location.search).get("event");
  if (id === null) return;
  const { colors, el, button, plural, post, when, ticket, saveTicket, saveCalendar, work, copy, openPublic } = cmBox;
  const host = openPublic();
  const storageKey = "cm-boxoffice.tickets." + id;
  const isKey = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value || "");
  // A ticket link ends in the key of those tickets. Otherwise this browser remembers its own.
  let key = location.hash.slice(1), remembered;
  if (!isKey(key)) {
    try { remembered = localStorage.getItem(storageKey); } catch { /* This browser won't remember the tickets. */ }
    key = isKey(remembered) ? remembered : crypto.randomUUID();
  }
  const ticketLink = () => location.origin + location.pathname + "?event=" + id + "#" + key;
  let latest;

  function show(title, ...nodes) {
    document.title = title;
    host.replaceChildren(...nodes.filter(Boolean), el("p", { className: "box-note" }, "Tickets are free. Never pay for one or send a card number. Made with ",
      el("a", { href: "https://login.charlesmaus.com/", textContent: "CM Apps" }), "."));
  }
  function about(event, brief) {
    const node = el("header", { className: "card event-card" }, el("div", { className: "event-band" }, el("h1", { textContent: event.title }),
      event.starts && el("p", { textContent: when(event) }), event.place && el("p", { textContent: event.place })),
    !brief && event.description && el("p", { className: "event-text", textContent: event.description }));
    node.style.setProperty("--ticket", colors[event.color] || colors.green);
    return node;
  }
  const notice = event => event.notice && el("p", { className: "card event-notice" }, el("strong", { textContent: "From the organizer: " }), event.notice);

  // `typed` keeps what someone filled in when the tickets that are left change.
  function form(view, typed = {}, message = "") {
    const { event, order } = view, have = order?.tickets.length || 0, most = event.each - have;
    const status = el("p", { role: "status", className: "box-status", textContent: message });
    const single = event.types.length === 1;
    const picks = event.types.map(type => {
      const count = Math.min(most, type.left);
      const select = el("select", { id: "pick-" + type.id, disabled: !count }, ...Array.from({ length: count + 1 }, (_, value) => value)
        .filter(value => value || !single || !count).map(value => new Option(value, value)));
      const wanted = Math.min(typed.picks?.[type.id] ?? (single ? 1 : 0), count);
      if (count) select.value = wanted;
      return { type, select, row: el("div", { className: "pick" + (count ? "" : " pick-out") }, el("label", { htmlFor: select.id }, el("strong", { textContent: single ? "How many tickets?" : type.name }),
        el("small", { textContent: type.left ? type.left.toLocaleString("en-US") + " left" : "None left" })), select) };
    });
    const name = el("input", { id: "guest-name", autocomplete: "name", maxLength: 80, required: true, value: typed.name ?? order?.name ?? "" });
    const email = el("input", { id: "guest-email", type: "email", autocomplete: "email", maxLength: 254, required: true, value: typed.email ?? order?.email ?? "" });
    const submit = el("button", { className: "primary", textContent: have ? "Get more tickets" : "Get tickets" });
    // One request keeps its number until it succeeds, so trying again never gives twice as many tickets.
    let request = crypto.randomUUID(), sent = "";
    const node = el("form", { className: "card guest-form", "aria-labelledby": "get-heading" },
      el("h2", { id: "get-heading", textContent: have ? "Need more tickets?" : "Get your tickets" }),
      el("p", { textContent: have ? "You can take " + most + " more." : "They’re free. Each person can take up to " + event.each + "." }),
      el("div", { className: "picks" }, ...picks.map(pick => pick.row)),
      !have && el("label", { className: "box-field" }, "Your name", name),
      !have && event.askEmail && el("label", { className: "box-field" }, "Your email address", email, el("small", { textContent: "Only the organizer sees this." })),
      status, submit);
    node.onsubmit = submitted => {
      submitted.preventDefault();
      const values = { name: name.value, email: email.value, picks: Object.fromEntries(picks.map(({ type, select }) => [type.id, Number(select.value) || 0])) };
      if (JSON.stringify(values) !== sent) request = crypto.randomUUID();
      sent = JSON.stringify(values);
      if (key !== location.hash.slice(1)) {
        try { localStorage.setItem(storageKey, key); } catch { history.replaceState(null, "", ticketLink()); }
      }
      work(submit, "Getting your tickets…", async () => {
        try { draw(await post("reserve", { id, key, request, ...values })); }
        catch (error) {
          // Someone else was quicker. Show what's left without losing what was typed.
          const fresh = error.changed && await post("read", { id, key }).catch(() => null);
          if (!fresh) throw error;
          if (fresh.closed) draw(fresh);
          else {
            const next = form(fresh, values, error.message);
            node.replaceWith(next);
            next.querySelector("select:not(:disabled)")?.focus();
          }
          return;
        }
        window.cmConfetti?.rain();
        scrollTo(0, 0);
        document.getElementById("tickets-heading")?.focus({ preventScroll: true });
      }, status);
    };
    return node;
  }

  function mine({ event, order }) {
    const { tickets, name, email } = order, link = ticketLink(), status = el("p", { role: "status", className: "box-status" });
    const letter = "mailto:" + encodeURIComponent(email || "") + "?subject=" + encodeURIComponent("Tickets: " + event.title) +
      "&body=" + encodeURIComponent(event.title + "\n" + when(event) + (event.place ? "\n" + event.place : "") + "\n\nYour tickets: " + link);
    return el("section", { className: "guest-tickets", "aria-labelledby": "tickets-heading" },
      el("h2", { id: "tickets-heading", tabIndex: -1, textContent: tickets.length === 1 ? "Your ticket" : "Your " + tickets.length + " tickets" }),
      el("p", { textContent: "Show the code at the door. Each one lets in one person, once." }),
      ...tickets.map((item, index) => {
        const place = [index + 1, tickets.length], feedback = el("p", { role: "status", className: "box-status" });
        const picture = button("Save as a picture", () => work(picture, "Saving…", async () => { await saveTicket(event, item, name, ...place); return "Saved. Look in your downloads."; }, feedback));
        const back = button("Give back", () => {
          if (!confirm("Give back this ticket? Its code stops working, and someone else can take it.")) return;
          work(back, "Giving it back…", async () => { draw(await post("return", { id, key, ticket: item.id })); }, feedback);
        });
        return el("div", { className: "guest-ticket" }, ticket(event, item, name, ...place),
          el("div", { className: "box-actions" }, picture, !item.used && back), feedback);
      }),
      el("div", { className: "card guest-keep" }, el("h3", { textContent: "Keep your tickets" }),
        el("p", { textContent: "This browser remembers them. To open them on another device, or to send them to someone, use your ticket link. Anyone with it can use your tickets." }),
        el("div", { className: "box-actions" }, button("Copy ticket link", () => copy(link, status, "Link copied.")), el("a", { className: "box-button", href: letter, textContent: "Email it to yourself" }),
          button("Add to your calendar", () => { saveCalendar(id, event, link); status.textContent = "Open the file that was saved to add the event."; })), status));
  }

  function draw(view) {
    latest = view;
    const { event, closed, order } = view, have = order?.tickets.length;
    const reason = { off: "Tickets for this event aren’t available right now.", time: "This event has stopped giving out tickets.", full: "Every ticket is taken. Check back later, in case someone gives one back." }[closed];
    show(event.title, about(event, have), notice(event), have ? mine(view) : null,
      closed ? !have && el("section", { className: "card" }, el("h2", { textContent: closed === "full" ? "No tickets left" : "Tickets are closed" }), el("p", { textContent: reason }))
        : (!have || have < event.each) && form(view));
  }

  async function load(quiet) {
    if (!quiet) host.replaceChildren(el("p", { role: "status", textContent: "Opening the event…" }));
    try { draw(await post("read", { id, key })); }
    catch (error) {
      // Tickets already on the screen stay there without a connection.
      if (quiet) return;
      show("Box office", el("section", { className: "card" }, el("h1", { textContent: "This event can’t open" }), el("p", { textContent: error.message }), button("Try again", () => load())));
    }
  }
  // Coming back to the page shows changes from the organizer, unless someone is filling in the form.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && latest?.order?.tickets.length && !host.contains(document.activeElement)) load(true); });
  addEventListener("hashchange", () => location.reload());
  load();
})();
