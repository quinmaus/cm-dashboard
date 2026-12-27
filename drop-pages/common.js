"use strict";

// Shared by both pages.
window.cmDrop = (() => {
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

  async function call(path, body, headers) {
    let response;
    try { response = await fetch(window.CM_DROP_API + path, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers, body }); }
    catch { throw Object.assign(new Error("Could not reach File drop. Check your connection and try again."), { retry: true }); }
    if (!response.ok) throw Object.assign(new Error("Could not reach File drop. Try again."), { retry: true });
    if (response.headers.get("Content-Type") === "application/octet-stream") {
      try { return await response.arrayBuffer(); }
      catch { throw Object.assign(new Error("The connection dropped. Try again."), { retry: true }); }
    }
    const result = await response.json();
    if (result.error) throw Object.assign(new Error(result.error), result);
    return result;
  }
  const post = (action, value, token) => call("", JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }), { "Content-Type": "application/json" });

  // Files travel in pieces of this size, a few at a time. Keep it the same as PART in drop/model.js.
  const PART = 1048576;
  const partsOf = size => Math.ceil(size / PART);
  async function each(list, run) {
    const waiting = [...list];
    let stopped = false;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (waiting.length && !stopped) {
        try { await run(waiting.shift()); }
        catch (error) { stopped = true; throw error; }
      }
    }));
  }
  // Tries again after a short break when the connection drops.
  async function patient(run) {
    for (let attempt = 0; ; attempt++) {
      try { return await run(); }
      catch (error) {
        if (!error.retry || attempt >= 3) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
      }
    }
  }

  const when = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const day = value => new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
  const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");
  function size(bytes) {
    if (bytes < 1024) return plural(bytes, "byte");
    if (bytes < 1048576) return Math.round(bytes / 1024) + " KB";
    return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0).replace(/\.0$/, "") + " MB";
  }
  return { el, button, call, post, PART, partsOf, each, patient, when, day, plural, size };
})();
