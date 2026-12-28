"use strict";

// Today's good moment, on Today. It asks until there is one, and says when a jar opens.
window.openMemories = () => {
  const card = document.getElementById("memories-today");
  const form = document.getElementById("memories-form");
  const note = document.getElementById("memories-note");
  const app = "https://memories.charlesmaus.com/";
  let day, saving = false;

  async function refresh() {
    // Don't take the box away while someone is writing in it.
    if (window.cmAppAccess?.memories === false || saving || form.elements.text.value) return;
    try {
      const { today, added, opened } = await cmSession.request("memories-today");
      if (saving || form.elements.text.value) return;
      day = today;
      form.hidden = added;
      note.textContent = "";
      if (opened) {
        const link = document.createElement("a");
        link.href = app + "?" + new URLSearchParams({ year: opened.year });
        link.textContent = "Your " + opened.year + " jar is open";
        note.append(link, " · " + opened.folded + (opened.folded === 1 ? " moment" : " moments") + " to unfold");
      }
      card.hidden = added && !opened;
    } catch { /* Without access, or without a connection, the card stays as it was. */ }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    saving = true;
    form.inert = true;
    note.textContent = "";
    try {
      const { jars } = await cmSession.request("memories-save", { day, text: form.elements.text.value });
      const { count, year } = jars.find(jar => jar.year === day.slice(0, 4));
      form.reset();
      form.hidden = true;
      note.textContent = "It’s in the jar, with " + count + (count === 1 ? " moment" : " moments") + " from " + year + ".";
    } catch (error) {
      note.textContent = error.message;
    } finally {
      saving = false;
      form.inert = false;
    }
  };

  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  refresh();
};
