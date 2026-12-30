// The party wall: a screen that shows the booth's newest strips, for a TV or projector.
import { button, dress, el, fullScreen, photo, post, stayAwake, wait } from "./common.js";
import { layouts, themes } from "./strip.js";

export async function wall(code) {
  const page = document.getElementById("show");
  page.className = "wall";
  const line = el("div", { className: "wall-line" }), title = el("h1"), note = el("p", { role: "status", textContent: "Opening the party wall…" });
  const big = button("Full screen", () => { fullScreen(); stayAwake(); }, "wall-full");
  page.replaceChildren(el("header", {}, title, big), line, note);
  const shown = new Map();
  let first = true;

  const hang = strip => {
    const { width, height } = layouts[strip.layout];
    const node = el("figure", { className: "wall-strip" }, photo(strip.code, "Photo strip"));
    node.style.setProperty("--ratio", width / height);
    node.style.setProperty("--lean", (Math.random() * 5 - 2.5).toFixed(1) + "deg");
    node.style.setProperty("--sway", (4 + Math.random() * 3).toFixed(1) + "s");
    return node;
  };
  // A new strip gets the whole screen for a moment, then takes its place on the line.
  async function spotlight(strip) {
    const node = el("div", { className: "wall-new" }, photo(strip.code, "New photo strip", false));
    page.append(node);
    await wait(6500);
    node.remove();
  }

  for (;;) {
    try {
      const result = await post("wall", { code });
      dress(page, themes[result.theme]);
      document.title = title.textContent = result.title;
      note.textContent = result.strips.length ? "" : "Strips show up here as soon as they’re made.";
      const codes = new Set(result.strips.map(strip => strip.code));
      for (const [key, node] of shown) if (!codes.has(key)) { node.remove(); shown.delete(key); }
      for (const strip of result.strips.toReversed()) {
        if (shown.has(strip.code)) continue;
        if (!first) await spotlight(strip);
        const node = hang(strip);
        shown.set(strip.code, node);
        line.prepend(node);
      }
      first = false;
    } catch (error) {
      note.textContent = error.message;
      // Nothing stays up after the wall is turned off.
      if (!error.retry) { line.replaceChildren(); shown.clear(); }
    }
    await wait(8000);
  }
}
