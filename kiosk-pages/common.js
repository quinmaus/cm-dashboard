"use strict";

// Shared by the setup pages and the kiosk itself: calls the Kiosk service and draws QR codes.
window.cmKiosk = (() => {
  // Dark enough for white text. A kiosk looks the same in light and dark mode.
  const colors = { green: "#19594a", blue: "#1f4f8f", purple: "#5b3a94", pink: "#9c2c66", red: "#9a2b24", orange: "#8f4a0e", gray: "#434c49" };

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (name in node && name !== "autocomplete") node[name] = value;
      else node.setAttribute(name, value);
    }
    node.append(...children.filter(child => child !== undefined && child !== null && child !== false));
    return node;
  }
  const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });

  // An error with `offline` means that the service never answered.
  async function post(action, value, token, wait = 20000) {
    let response;
    try {
      response = await fetch(window.CM_KIOSK_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }),
        signal: AbortSignal.timeout(wait) });
      if (!response.ok) throw new Error();
      response = await response.json();
    } catch { throw Object.assign(new Error("Could not reach Kiosk. Check your connection and try again."), { offline: true }); }
    if (response.error) throw Object.assign(new Error(response.error), response);
    return response;
  }

  const moment = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const clock = value => new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  const BORDER = 4;
  let library;
  // Always black on white, because many cameras can't read it the other way around.
  function qr(text, label) {
    const node = el("div", { className: "desk-qr", role: "img", "aria-label": label });
    (library ||= import("./qrcode.js")).then(({ default: qrcode }) => {
      const code = qrcode(0, "M");
      code.addData(text, "Byte");
      code.make();
      const count = code.getModuleCount(), size = count + 2 * BORDER;
      let path = "";
      for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) path += `M${x + BORDER} ${y + BORDER}h1v1h-1z`;
      node.innerHTML = `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`;
    }).catch(() => { node.textContent = "The code picture couldn’t load. Reload the page."; });
    return node;
  }
  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: name.replace(/[\\/:*?"<>|]+/g, " ").trim() }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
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

  return { colors, el, button, post, moment, clock, qr, save, work, copy };
})();
