// Small helpers that every part of the page uses, and `app`, which holds the open project and what can be done to it.
export const byId = id => document.getElementById(id);
export const uid = () => crypto.randomUUID();
export const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
export const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
export function icon(look, className = "icon") {
  const node = make("span", { className });
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + look + '"/></svg>';
  return node;
}
export const app = { work: null, picked: null, view: null };
