"use strict";

// The homepage's pop-ups: Today, Files, Group Spaces and Search. Each opens from its address, such as
// #today or #files, so links from other apps work and the browser's Back button closes it.
window.cmWindows = (() => {
  const windows = [...document.querySelectorAll(".home-window")];
  const waiting = [];

  // Runs once, the first time any of these windows opens, so the homepage only loads what someone looks at.
  function first(names, run) {
    waiting.push({ names, run });
  }

  function open(name) {
    const dialog = document.getElementById(name + "-window");
    if (dialog.open) return;
    for (const other of windows) if (other.open) other.close();
    dialog.showModal();
    for (const entry of waiting.filter(entry => entry.names.includes(name))) {
      waiting.splice(waiting.indexOf(entry), 1);
      entry.run();
    }
  }

  function windowFor(hash) {
    const target = hash.length > 1 && document.getElementById(hash.slice(1));
    return { target, dialog: target && target.closest(".home-window") };
  }

  function follow() {
    const { target, dialog } = windowFor(location.hash);
    if (!dialog) {
      for (const other of windows) if (other.open) other.close();
      return;
    }
    open(dialog.id.replace("-window", ""));
    if (target.parentElement !== dialog) target.scrollIntoView();
  }

  for (const dialog of windows) {
    dialog.querySelector(".home-window-close, .home-window-cancel").onclick = () => dialog.close();
    // A click beside the window closes it, unless the press started inside, such as while selecting text.
    let outside = false;
    dialog.addEventListener("pointerdown", event => { outside = event.target === dialog; });
    dialog.addEventListener("click", event => { if (outside && event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => {
      // Otherwise the same link couldn't open it again.
      if (!dialog.open && windowFor(location.hash).dialog === dialog) history.replaceState(null, "", location.pathname + location.search);
    });
  }

  // Called once someone is signed in.
  function start() {
    const params = new URLSearchParams(location.search);
    window.addEventListener("hashchange", follow);
    if (windowFor(location.hash).dialog) follow();
    else if (params.has("space")) open("spaces");
    else if (params.has("message") || params.has("sharePoll")) location.replace("https://messaging.charlesmaus.com/" + location.search);
  }

  return { first, open, start };
})();
