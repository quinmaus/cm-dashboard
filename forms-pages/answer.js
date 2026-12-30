"use strict";

// Shared by both pages: calls the Forms service and draws a form to fill in.
// At the end, opens the page for people answering a form, which needs no account.
window.cmForms = (() => {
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

  async function post(action, value, token) {
    let response;
    try {
      response = await fetch(window.CM_FORMS_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }) });
    } catch { throw new Error("Could not reach Forms. Check your connection and try again."); }
    if (!response.ok) throw new Error("Could not reach Forms. Try again.");
    const body = await response.json();
    if (body.error) throw Object.assign(new Error(body.error), body);
    return body;
  }

  const when = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  // Draws one question. read() returns the answer in the shape the service expects.
  function field(question, answer, marks) {
    const { id, type, title, help, required } = question;
    const name = "q-" + id;
    const problem = el("p", { className: "form-problem", id: name + "-problem", hidden: true });
    const notes = [help && el("p", { className: "form-help", id: name + "-help", textContent: help })];
    const describe = (help ? name + "-help " : "") + name + "-problem";
    const label = [title, required && el("span", { className: "form-required", textContent: " (required)" })];
    const grouped = ["choice", "checks", "rating"].includes(type);
    let read, control;
    if (type === "rating") {
      const options = Array.from({ length: question.scale }, (_, index) => index + 1);
      const scale = el("div", { className: "form-rating" }, ...options.map(value => el("label", {},
        el("input", { type: "radio", name, value, checked: answer === value }), el("span", { textContent: value }))));
      control = el("div", {}, scale, (question.low || question.high) && el("p", { className: "form-ends" },
        el("span", { textContent: question.low }), el("span", { textContent: question.high })));
      read = () => Number(scale.querySelector(":checked")?.value) || undefined;
    } else if (grouped) {
      const picked = [answer ?? []].flat();
      control = el("div", { className: "form-choices" }, ...question.options.map(option => {
        const full = option.left === 0;
        return el("label", { className: full ? "form-full" : "" },
          el("input", { type: type === "checks" ? "checkbox" : "radio", name, value: option.id, checked: picked.includes(option.id) && !full, disabled: full }),
          el("span", { textContent: option.text }),
          option.left !== undefined && el("small", { textContent: full ? "Full" : option.left + (option.left === 1 ? " spot left" : " spots left") }));
      }));
      read = () => {
        const list = [...control.querySelectorAll(":checked")].map(input => input.value);
        return type === "checks" ? list : list[0];
      };
      if (type === "choice" && !required) control.append(button("Clear choice", () => {
        for (const input of control.querySelectorAll(":checked")) input.checked = false;
      }, "form-clear"));
    } else if (type === "dropdown") {
      control = el("select", { id: name }, new Option("Choose one", ""), ...question.options.map(option => {
        const item = new Option(option.text + (option.left === undefined ? "" : option.left ? " (" + option.left + " left)" : " (full)"), option.id);
        item.disabled = option.left === 0;
        return item;
      }));
      control.value = answer ?? "";
      if (control.selectedIndex < 0 || control.selectedOptions[0].disabled) control.value = "";
      read = () => control.value;
    } else if (type === "long") {
      control = el("textarea", { id: name, rows: 4, maxLength: 2000, value: answer ?? "" });
      read = () => control.value;
    } else {
      control = el("input", { id: name, type: { number: "number", date: "date", email: "email" }[type] || "text", value: answer ?? "" });
      if (type === "short") control.maxLength = 300;
      if (type === "number") control.step = "any";
      if (type === "email") control.autocomplete = "email";
      // The browser clears a number or date it can't read, so say so instead of leaving it out.
      read = () => control.validity.badInput ? "?" : type === "number" ? (control.value === "" ? undefined : Number(control.value)) : control.value;
    }
    const mark = marks && Object.hasOwn(marks.marks, id) && el("p", { className: marks.marks[id] ? "form-right" : "form-wrong",
      textContent: marks.marks[id] ? "✓ Correct" : "✗ Not right. Correct answer: " + marks.key[id].join(question.type === "checks" ? ", " : " or ") });
    const node = grouped ? el("fieldset", { className: "form-question", "aria-describedby": describe }, el("legend", {}, ...label), ...notes, control, mark, problem)
      : el("div", { className: "form-question" }, el("label", { htmlFor: name }, ...label), ...notes, control, mark, problem);
    const inputs = () => node.querySelectorAll("input, select, textarea");
    if (!grouped) control.setAttribute("aria-describedby", describe);
    if (marks) for (const input of inputs()) input.disabled = true;
    node.addEventListener("input", () => show(""));
    function show(message) {
      problem.textContent = message;
      problem.hidden = !message;
      for (const input of inputs()) input.toggleAttribute("aria-invalid", Boolean(message));
    }
    return { id, node, read, show, focus: () => [...inputs()].find(input => !input.disabled)?.focus() };
  }

  const intro = form => [el("h1", { textContent: form.title }),
    form.description && el("p", { className: "form-text", textContent: form.description })];

  function draw(form, { answers = {}, send, marks, label = "Send answers" } = {}) {
    const fields = form.questions.map(question => field(question, answers[question.id], marks));
    const status = el("p", { className: "form-status", role: "status" });
    const node = el("form", { className: "answer-form", noValidate: true }, ...fields.map(item => item.node), status);
    if (marks) return node;
    const submit = el("button", { textContent: label, className: "primary" });
    node.addEventListener("input", () => { if (!submit.disabled) status.textContent = ""; });
    status.after(submit);
    node.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = "Sending…";
      for (const item of fields) item.show("");
      try {
        await send(Object.fromEntries(fields.map(item => [item.id, item.read()])));
        status.textContent = "";
      } catch (error) {
        status.textContent = error.message;
        const wrong = fields.filter(item => error.fields?.[item.id]);
        for (const item of wrong) item.show(error.fields[item.id]);
        wrong[0]?.focus();
      } finally { submit.disabled = false; }
    };
    return node;
  }

  return { el, button, post, draw, intro, when };
})();

(() => {
  const id = new URLSearchParams(location.search).get("form");
  if (id === null) return;
  const { el, button, post, draw, intro, when } = cmForms;
  const host = document.getElementById("answer");
  const storageKey = "cm-forms.answer." + id;
  // On a kiosk (kiosk-pages/device.js) each visitor starts with an empty form, and nothing is remembered.
  const kiosk = new URLSearchParams(location.search).has("kiosk");
  const tell = message => { if (kiosk && parent !== window) parent.postMessage(message, "https://kiosk.charlesmaus.com"); };
  let key;
  let dirty = false;
  document.getElementById("home").hidden = true;
  host.hidden = false;
  if (!kiosk) try { key = localStorage.getItem(storageKey); } catch { /* This browser won't remember the answer. */ }
  key ||= crypto.randomUUID();
  addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });
  if (kiosk) for (const name of ["pointerdown", "input", "keydown", "touchmove", "wheel"]) addEventListener(name, () => tell("cm-kiosk.active"), { capture: true, passive: true });

  // The design and announcements that every app shows.
  cmSession.request("layout-get").then(({ layout, banners }) => {
    cmLayout.update(layout);
    cmLayout.showBanners(banners);
  }).catch(() => {});

  function show(title, ...nodes) {
    dirty = false;
    document.title = title;
    host.replaceChildren(el("div", { className: "card answer-card" }, ...nodes),
      el("p", { className: "answer-note" }, "Never send passwords or card numbers in a form. Made with ", el("a", { href: "https://login.charlesmaus.com/", textContent: "CM Apps" }), "."));
  }

  function showForm(form, answers, change) {
    const node = draw(form, { answers, label: change ? "Save changes" : "Send answers", async send(values) {
      if (!kiosk) try { localStorage.setItem(storageKey, key); } catch { /* It is still sent. */ }
      let receipt;
      try { receipt = await post("submit", { id, key, answers: values }); }
      catch (error) {
        // Show who took the last spot, or that the form closed, without losing what was typed.
        if (error.closed) load();
        else if (Object.values(error.fields || {}).some(text => text.includes("filled up"))) {
          const fresh = await post("read", { id, key }).catch(() => null);
          if (fresh?.form.questions) {
            const typing = dirty;
            const notice = showForm(fresh.form, values, change);
            dirty = typing;
            notice.querySelector(".form-status").textContent = Object.values(error.fields).find(text => text.includes("filled up"));
            notice.scrollIntoView();
            return;
          }
        }
        throw error;
      }
      showReceipt(form, receipt);
      scrollTo(0, 0);
      tell("cm-kiosk.done");
    } });
    node.addEventListener("input", () => { dirty = true; });
    show(form.title, ...intro(form), form.closes && el("p", { className: "form-help", textContent: "Open until " + when(form.closes) + "." }), node);
    return node;
  }

  function showReceipt(form, receipt, closed) {
    const { score } = receipt;
    const heading = el("h2", { textContent: score ? "You scored " + score.points + " out of " + score.total : "Your answers were sent", tabIndex: -1 });
    show(form.title, ...intro({ title: form.title }), heading,
      el("p", { className: "form-text", textContent: receipt.thanks || "Thank you." }),
      el("div", { className: "forms-actions" },
        receipt.answers && form.edit && !closed && button("Change your answers", () => load(true), "primary"),
        !receipt.once && !closed && !kiosk && button(form.kind === "quiz" ? "Take it again" : "Send another answer", () => {
          key = crypto.randomUUID();
          try { localStorage.removeItem(storageKey); } catch { /* Nothing was remembered. */ }
          load();
        })),
      score?.key && form.questions && draw(form, { answers: receipt.answers, marks: score }));
    heading.focus({ preventScroll: true });
  }

  async function load(change) {
    if (!host.firstChild || !change) host.replaceChildren(el("p", { role: "status", textContent: "Opening the form…" }));
    try {
      const { form, closed, receipt } = await post("read", { id, key });
      if (receipt && !change) return showReceipt(form, receipt, closed);
      if (closed) {
        return show(form.title, ...intro({ title: form.title }), el("p", { className: "form-text", textContent: closed === "time"
          ? "This form closed on " + when(form.closes) + "." : closed === "full" ? "This form has all the answers it can take." : "This form isn’t open for answers right now." }));
      }
      showForm(form, receipt?.answers, Boolean(receipt));
    } catch (error) {
      show("Forms", el("h1", { textContent: "This form can’t open" }), el("p", { textContent: error.message }), button("Try again", () => load(change)));
    }
  }
  load();
})();
