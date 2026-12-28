"use strict";

// Shared by both pages: calls the Shop service and draws a shop to order from.
// At the end, opens the page for people ordering, which needs no account.
window.cmShop = (() => {
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (name in node) node[name] = value;
      else node.setAttribute(name, value);
    }
    node.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false && child !== ""));
    return node;
  }
  const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });

  async function post(action, value, token) {
    let response;
    try {
      response = await fetch(window.CM_SHOP_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }) });
    } catch { throw new Error("Could not reach Shop. Check your connection and try again."); }
    if (!response.ok) throw new Error("Could not reach Shop. Try again.");
    const body = await response.json();
    if (body.error) throw Object.assign(new Error(body.error), body);
    return body;
  }

  const when = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const money = cents => dollars.format(cents / 100);
  const price = cents => cents ? money(cents) : "Free";
  const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");
  const photoUrl = (id, photo) => window.CM_SHOP_API + "photo/" + id + "/" + photo;
  const lineName = line => line.name + (line.choice ? " (" + line.choice + ")" : "");

  const fact = (name, value) => value && el("p", { className: "buy-fact" }, el("strong", { textContent: name + " " }), value);
  const facts = shop => [fact("Pick-up:", shop.pickup), fact("Payment:", shop.pay || "Pay in person when you pick up.")];

  // Draws the items and the order form. `send` gets the order in the shape the service expects.
  function draw(id, shop, { typed = {}, send }) {
    const counts = new Map(Object.entries(typed.counts || {}));
    const steppers = [];
    const summary = el("ul", { className: "buy-lines" });
    const total = el("strong");
    const bar = el("div", { className: "buy-bar", hidden: true }, el("span"), el("a", { href: "#buy-form", textContent: "Finish your order", onclick: event => {
      event.preventDefault();
      form.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      form.querySelector("input")?.focus({ preventScroll: true });
    } }));
    const parts = shop.items.flatMap(item => (item.choices || [item]).map(part => ({ item, part, name: lineName({ name: item.name, choice: part.text }) })));
    // Something that sold out while the buyer was choosing leaves their order.
    for (const { part } of parts) if (part.left === 0) counts.delete(part.id);
    const chosen = () => parts.map(({ item, part, name }) => ({ item, id: part.id, name, count: counts.get(part.id) || 0 })).filter(line => line.count);
    const sum = () => chosen().reduce((amount, line) => amount + line.count * line.item.price, 0);

    function stepper(item, part, name) {
      const input = el("input", { type: "number", min: 0, inputMode: "numeric", "aria-label": "How many " + name });
      const others = () => (item.choices || []).reduce((count, choice) => count + (choice.id === part.id ? 0 : counts.get(choice.id) || 0), 0);
      const limit = () => Math.max(0, Math.min(part.left ?? Infinity, item.most - others()));
      const keep = value => {
        const count = Math.min(limit(), Math.max(0, Math.floor(Number(value)) || 0));
        if (count) counts.set(part.id, count);
        else counts.delete(part.id);
      };
      const set = value => { keep(value); update(); };
      const less = Object.assign(button("−", () => set((counts.get(part.id) || 0) - 1)), { ariaLabel: "One less " + name });
      const more = Object.assign(button("+", () => set((counts.get(part.id) || 0) + 1)), { ariaLabel: "One more " + name });
      input.onchange = () => set(input.value);
      input.onfocus = () => input.select();
      keep(counts.get(part.id));
      steppers.push(() => {
        const count = counts.get(part.id) || 0;
        input.value = count;
        less.disabled = !count;
        more.disabled = count >= limit();
      });
      return el("div", { className: "buy-stepper" }, less, input, more);
    }
    const stockText = left => left === 0 ? "Sold out" : left <= 10 ? left + " left" : "";

    const cards = shop.items.map(item => el("li", { className: "buy-item" },
      item.photo && el("img", { src: photoUrl(id, item.photo), alt: "", loading: "lazy", width: 400, height: 300 }),
      el("div", { className: "buy-item-text" },
        el("div", { className: "buy-item-head" }, el("h2", { textContent: item.name }), el("strong", { textContent: price(item.price) })),
        item.about && el("p", { className: "buy-text", textContent: item.about }),
        item.most < 100 && el("p", { className: "buy-small", textContent: "Up to " + item.most + " per order" }),
        (item.choices || [item]).map(part => el("div", { className: "buy-choice" },
          el("span", {}, part.text, el("small", { textContent: stockText(part.left) })),
          part.left === 0 ? "" : stepper(item, part, lineName({ name: item.name, choice: part.text })))))));

    const boxes = {};
    function box(name, label, props = {}, tag = "input") {
      const problem = el("span", { className: "buy-problem", id: name + "-problem", hidden: true });
      const control = el(tag, { ...props, "aria-describedby": name + "-problem", ...(tag !== "fieldset" && { value: typed[name] ?? "" }) });
      boxes[name] = { control, show(message) {
        problem.textContent = message;
        problem.hidden = !message;
        control.toggleAttribute("aria-invalid", Boolean(message));
      } };
      control.addEventListener("input", () => boxes[name].show(""));
      if (tag !== "fieldset") return el("label", { className: "buy-field" }, label, control, problem);
      control.className = "buy-times";
      control.append(el("legend", { textContent: label }), ...shop.times.map(time => el("label", {},
        el("input", { type: "radio", name: "time", value: time.id, disabled: time.left === 0, checked: typed.time === time.id && time.left !== 0 }),
        el("span", { textContent: time.text }), el("small", { textContent: time.left === 0 ? "Full" : stockText(time.left) }))), problem);
      return control;
    }
    const status = el("p", { className: "buy-status", role: "status" });
    const submit = el("button", { textContent: "Place order", className: "primary" });
    const form = el("form", { className: "card buy-form", id: "buy-form", noValidate: true }, el("h2", { textContent: "Your order" }), summary,
      box("name", "Your name", { maxLength: 80, autocomplete: "name" }),
      shop.contact !== "none" && box("contact", "Phone number or email" + (shop.contact === "optional" ? " (optional)" : ""), { maxLength: 200 }),
      shop.times.length ? box("time", "When will you pick up?", {}, "fieldset") : "",
      shop.notes && box("note", "Note (optional)", { maxLength: 500, rows: 2 }, "textarea"),
      status, submit, el("p", { className: "buy-small", textContent: "Nothing is charged here. You pay in person." }));
    const read = () => ({ counts: Object.fromEntries(chosen().map(line => [line.id, line.count])), total: sum(), name: boxes.name.control.value,
      contact: boxes.contact?.control.value, note: boxes.note?.control.value, time: boxes.time?.control.querySelector(":checked")?.value });
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = "Placing your order…";
      for (const { show } of Object.values(boxes)) show("");
      try {
        await send(read());
        status.textContent = "";
      } catch (error) {
        status.textContent = error.message;
        const wrong = Object.entries(boxes).filter(([name]) => error.fields?.[name]);
        for (const [name, { show }] of wrong) show(error.fields[name]);
        if (wrong.length) {
          const { control } = wrong[0][1];
          (control.tagName === "FIELDSET" ? control.querySelector("input:not(:disabled)") : control)?.focus();
        }
      } finally { submit.disabled = false; }
    };

    function update() {
      for (const refresh of steppers) refresh();
      const lines = chosen(), count = lines.reduce((amount, line) => amount + line.count, 0);
      summary.replaceChildren(...lines.map(line => el("li", {}, el("span", { textContent: line.count + " × " + line.name }), el("span", { textContent: price(line.count * line.item.price) }))),
        lines.length ? el("li", { className: "buy-total" }, el("span", { textContent: "Total" }), total) : el("li", { textContent: "Nothing yet. Use the + buttons to add items." }));
      total.textContent = money(sum());
      bar.hidden = !count;
      bar.firstChild.textContent = plural(count, "item") + " · " + money(sum());
      if (status.textContent && !submit.disabled) status.textContent = "";
    }
    update();
    const node = el("div", { className: "buy-shop" }, shop.items.length ? el("ul", { className: "buy-items" }, cards) : el("p", { textContent: "Nothing is for sale yet." }), bar, form);
    return { node, read, say(message) { status.textContent = message; } };
  }

  const intro = shop => [el("h1", { textContent: shop.title }), shop.about && el("p", { className: "buy-text", textContent: shop.about }), ...facts(shop),
    shop.closes && fact("Order by:", when(shop.closes))];

  return { el, button, post, draw, intro, facts, fact, when, money, price, plural, photoUrl, lineName };
})();

(() => {
  const id = new URLSearchParams(location.search).get("shop");
  if (id === null) return;
  const { el, button, post, draw, intro, facts, fact, when, money, price, lineName } = cmShop;
  const host = document.getElementById("buy");
  const storageKey = "cm-shop.orders." + id;
  let keys = [];
  let key = crypto.randomUUID();
  let dirty = false;
  document.getElementById("home").hidden = true;
  host.hidden = false;
  try { keys = JSON.parse(localStorage.getItem(storageKey)) || []; } catch { /* This browser won't remember orders. */ }
  addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });

  // The design and announcements that every app shows.
  cmSession.request("layout-get").then(({ layout, banners }) => {
    cmLayout.update(layout);
    cmLayout.showBanners(banners);
  }).catch(() => {});

  function show(title, ...nodes) {
    dirty = false;
    document.title = title;
    host.replaceChildren(...nodes.filter(Boolean), el("p", { className: "buy-foot" }, "Never send passwords or card numbers in an order. The person running this shop sees what you write. Made with ",
      el("a", { href: "https://login.charlesmaus.com/", textContent: "CM Apps" }), "."));
  }
  const card = (...nodes) => el("div", { className: "card buy-card" }, ...nodes);
  const state = order => order.canceled ? "Canceled" : order.picked ? "Picked up" : order.paid ? "Paid, waiting for pick-up" : "Ordered, not paid yet";

  function receipt(order) {
    const feedback = el("p", { role: "status" });
    const cancel = button("Cancel this order", async () => {
      if (!confirm("Cancel order " + order.number + "?")) return;
      cancel.disabled = true;
      try {
        await post("cancel", { id, key: order.key });
        await load();
      } catch (error) {
        feedback.textContent = error.message;
        cancel.disabled = false;
      }
    });
    return [el("p", { className: "buy-number" }, "Order ", el("strong", { textContent: order.number }), " for " + order.name),
      el("p", {}, el("span", { className: "shop-badge" + (order.canceled ? "" : " on"), textContent: state(order) })),
      el("ul", { className: "buy-lines" }, ...order.lines.map(line => el("li", {}, el("span", { textContent: line.count + " × " + lineName(line) }), el("span", { textContent: price(line.count * line.price) }))),
        el("li", { className: "buy-total" }, el("span", { textContent: "Total" }), el("strong", { textContent: money(order.total) }))),
      ...(order.canceled ? [] : [fact("Pick-up time:", order.time), ...facts(order)]),
      !order.canceled && !order.paid && !order.picked && cancel, feedback];
  }

  function showSent(order) {
    const heading = el("h1", { textContent: "Order placed", tabIndex: -1 });
    show("Order " + order.number, card(heading, el("p", { className: "buy-text", textContent: order.thanks || "Thank you. Show or say your order number when you pick up." }), ...receipt(order),
      el("p", { className: "buy-small", textContent: "Open this page again in the same browser to see your order." }), button("Order something else", () => load())));
    heading.focus({ preventScroll: true });
    scrollTo(0, 0);
    window.cmConfetti?.rain();
  }

  function showShop({ shop, closed, receipts }, typed, message) {
    const mine = receipts.length > 0 && el("details", { className: "card buy-card", open: Boolean(closed) },
      el("summary", { textContent: receipts.length === 1 ? "Your order" : "Your " + receipts.length + " orders" }),
      ...receipts.reverse().map(order => el("section", {}, ...receipt(order))));
    if (closed) {
      return show(shop.title, card(el("h1", { textContent: shop.title }), el("p", { className: "buy-text", textContent: closed === "time"
        ? "Ordering closed on " + when(shop.closes) + "." : closed === "full" ? "This shop has all the orders it can take." : "This shop isn’t taking orders right now." })), mine);
    }
    const view = draw(id, shop, { typed, async send(order) {
      // Remembered first, so an order that arrives while the connection drops can still be found.
      if (!keys.includes(key)) keys = [...keys, key].slice(-20);
      try { localStorage.setItem(storageKey, JSON.stringify(keys)); } catch { /* It is still sent. */ }
      let placed;
      try { placed = await post("order", { id, key, order }); }
      catch (error) {
        // Show what is left now, or that the shop closed, without losing what was typed.
        const stale = error.changed || error.closed || error.fields?.time?.includes("filled up");
        const fresh = stale && await post("read", { id, keys: keys.filter(other => other !== key) }).catch(() => null);
        if (!fresh) throw error;
        showShop(fresh, order, error.fields?.time || error.message);
        return;
      }
      key = crypto.randomUUID();
      showSent(placed);
    } });
    show(shop.title, card(...intro(shop)), mine, view.node);
    const typing = () => { dirty = true; };
    view.node.addEventListener("input", typing);
    view.node.addEventListener("click", event => { if (event.target.closest(".buy-stepper")) typing(); });
    if (message) {
      dirty = true;
      view.say(message);
      view.node.querySelector(".buy-status").scrollIntoView({ block: "center" });
    }
  }

  async function load() {
    if (!host.firstChild) host.replaceChildren(el("p", { role: "status", textContent: "Opening the shop…" }));
    try {
      showShop(await post("read", { id, keys }));
      scrollTo(0, 0);
    } catch (error) {
      show("Shop", card(el("h1", { textContent: "This shop can’t open" }), el("p", { textContent: error.message }), button("Try again", () => load())));
    }
  }
  load();
})();
