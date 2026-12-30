"use strict";

// The homepage's launcher: a tile for every app this person can open, a search box, and the choice of what
// is on their own side bar. The apps come from the menu, so their names, order and sections follow the
// design from Layout manager. Apps the design leaves out of the menu are here too.
window.cmLauncher = (() => {
  const byId = id => document.getElementById(id);
  const launcher = byId("launcher");
  const apps = byId("launcher-apps");
  const results = byId("launcher-results");
  const more = byId("launcher-more");
  const count = byId("launcher-count");
  const search = byId("launcher-search");
  const query = search.elements.query;
  const cacheKey = "cm-apps.launcher";
  const about = id => window.cmLauncherApps[id] || {};
  let email;
  let remembered = [];
  let drawn;

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }

  function fill(link, { id, title, restricted }) {
    const icon = el("span", "launcher-icon");
    icon.setAttribute("aria-hidden", "true");
    const drawing = about(id).icon;
    if (drawing) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", drawing);
      svg.append(path);
      icon.append(svg);
    } else icon.textContent = title.trim()[0];
    link.classList.add("launcher-tile");
    link.replaceChildren(icon, el("span", "launcher-name", title));
    const note = restricted ? "Temporarily restricted" : about(id).about;
    if (note) link.append(" ", el("small", restricted ? "launcher-restricted" : "", note));
    return link;
  }

  const tile = item => fill(Object.assign(el("a"), { href: item.href }), item);

  const tools = [...document.querySelectorAll("[data-tool]")].map(link => {
    const tool = { id: link.dataset.tool, title: link.textContent, href: link.getAttribute("href"), link };
    fill(link, tool);
    return tool;
  });
  const shownTools = () => tools.filter(({ link }) =>
    !link.hidden && link.style.display !== "none" && !link.hasAttribute("data-layout-hidden"));

  // The menu has a link for each app once this person's access has loaded. Until then, show what they had last time.
  function available() {
    if (!window.cmAppAccess) return remembered;
    return [...document.querySelectorAll(".site-links [data-app-link]")].filter(link => link.dataset.appLink !== "today")
      .map(link => ({ id: link.dataset.appLink, href: link.href, restricted: Boolean(link.title) }));
  }

  // The apps outside any section come first, then each section of the menu.
  function groups() {
    const open = new Map(available().map(item => [item.id, item]));
    const pick = list => list.filter(({ id }) => open.has(id)).map(entry => ({ ...open.get(entry.id), title: entry.title, hidden: entry.hidden }));
    const { entries } = cmLayout.menu();
    return [{ items: pick(entries.filter(entry => !entry.items)) },
      ...entries.filter(entry => entry.items).map(({ title, items }) => ({ title, items: pick(items) }))]
      .filter(group => group.items.length);
  }

  const plain = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  // Lower is better. Every word has to be in the name, the description or the extra words.
  function rank(item, words) {
    const name = plain(item.title);
    const all = plain([item.title, cmLayout.links[item.id] || "", about(item.id).about || "", about(item.id).words || ""].join(" "));
    if (!words.every(word => all.includes(word))) return -1;
    // One-word names go first, so "fil" still opens Files and not File converter.
    if (name.startsWith(words[0])) return name.includes(" ") ? .5 : 0;
    if (name.split(/\W+/).some(part => part.startsWith(words[0]))) return 1;
    if (name.includes(words[0])) return 2;
    return all.split(/\W+/).some(part => part.startsWith(words[0])) ? 3 : 4;
  }

  function drawResults(words) {
    const text = query.value.trim();
    const inside = shownTools().find(tool => tool.id === "search");
    const found = [...groups().flatMap(group => group.items), ...shownTools()]
      .map(item => ({ item, place: rank(item, words) })).filter(({ place }) => place >= 0)
      .sort((a, b) => a.place - b.place).map(({ item }) => tile(item));
    results.replaceChildren();
    if (found.length) results.append(el("div", "launcher-tiles", ...found));
    if (inside && !inside.link.title) {
      const deeper = el("button", "launcher-deeper", "Search inside your apps for “" + text + "”");
      deeper.type = "button";
      deeper.onclick = () => {
        location.hash = "search";
        cmWindows.open("search");
        const form = byId("search-form");
        form.elements.query.value = text;
        form.requestSubmit(form.querySelector("button"));
      };
      results.append(deeper);
    }
    count.textContent = found.length ? found.length + (found.length === 1 ? " app found" : " apps found") : "No app matches “" + text + "”.";
  }

  function render() {
    if (!email) return;
    if (window.cmAppAccess) {
      for (const { link } of tools) if (link.dataset.requiresApp) link.hidden = false;
      try { localStorage.setItem(cacheKey, JSON.stringify({ email, apps: available() })); } catch { /* The next visit waits for the menu. */ }
    }
    const words = plain(query.value).split(/\s+/).filter(Boolean);
    const list = groups();
    const state = JSON.stringify([list, words, shownTools().map(({ id, link }) => [id, link.title])]);
    // Drawing again would drop keyboard focus, so only do it for a change.
    if (state === drawn) return;
    drawn = state;
    for (const tool of tools) fill(tool.link, { ...tool, restricted: Boolean(tool.link.title) });
    byId("edit-sidebar").hidden = !list.length;
    byId("edit-sidebar").textContent = byId("sidebar-heading").textContent = menuName();
    apps.hidden = words.length > 0;
    results.hidden = !words.length;
    more.hidden = words.length > 0 || !shownTools().length;
    if (words.length) return drawResults(words);
    count.textContent = "";
    byId("launcher-more-heading").hidden = !list.length;
    apps.replaceChildren(...list.map(({ title, items }) => {
      const group = el("section", "", ...(title ? [el("h2", "", title)] : []), el("div", "launcher-tiles", ...items.map(tile)));
      if (title) group.setAttribute("aria-label", title);
      return group;
    }));
  }

  const menuName = () => cmLayout.phone.matches || cmLayout.position() === "top" ? "Edit menu" : "Edit side bar";

  query.oninput = render;
  search.onsubmit = event => {
    event.preventDefault();
    if (query.value.trim()) results.querySelector("a, button")?.click();
  };
  query.onkeydown = event => {
    if (event.key !== "Escape" || !query.value) return;
    event.preventDefault();
    query.value = "";
    render();
  };

  // Each person's own side bar.
  const sidebarForm = byId("sidebar-form");
  const sidebarStatus = byId("sidebar-status");
  const boxes = () => [...sidebarForm.querySelectorAll("input")];
  byId("edit-sidebar").onclick = () => {
    const chosen = cmLayout.sidebar();
    sidebarStatus.textContent = "";
    byId("sidebar-standard").hidden = !chosen;
    byId("sidebar-apps").replaceChildren(...groups().map(({ title, items }) => {
      const group = el("fieldset", "", el("legend", "", title || "Apps"));
      for (const { id, title: name, hidden } of items) {
        const box = Object.assign(el("input"), { type: "checkbox", value: id, checked: chosen ? chosen.includes(id) : !hidden });
        group.append(el("label", "", box, " " + name));
      }
      return group;
    }));
    cmWindows.open("sidebar");
  };
  byId("sidebar-all").onclick = () => { for (const box of boxes()) box.checked = true; };
  byId("sidebar-none").onclick = () => { for (const box of boxes()) box.checked = false; };

  async function save(sidebar) {
    const controls = [...sidebarForm.elements];
    for (const control of controls) control.disabled = true;
    sidebarStatus.textContent = "Saving…";
    try {
      const result = await cmSession.request("theme-save", { sidebar });
      cmLayout.sidebar(result.sidebar);
      byId("sidebar-window").close();
    } catch (error) {
      sidebarStatus.textContent = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
    }
  }
  sidebarForm.onsubmit = event => {
    event.preventDefault();
    const listed = boxes().map(box => box.value);
    // Keep the choice for an app that's switched off for now.
    const away = (cmLayout.sidebar() || []).filter(id => !listed.includes(id));
    save([...boxes().filter(box => box.checked).map(box => box.value), ...away]);
  };
  byId("sidebar-standard").onclick = () => save(null);

  function open(session) {
    email = session.email;
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey));
      if (saved?.email === email) remembered = saved.apps;
    } catch { /* The menu brings them. */ }
    launcher.hidden = false;
    render();
    cmLayout.phone.addEventListener("change", render);
    // On a phone this would open the keyboard over the apps.
    if (!cmLayout.phone.matches && !matchMedia("(pointer: coarse)").matches && !document.querySelector("dialog[open]")) query.focus();
  }

  byId("open-today").onclick = () => { location.hash = "today"; };
  return { open, render };
})();

window.openHome = session => {
  window.openToday();
  cmWindows.first(["today", "spaces", "search"], window.openSpaces);
  cmWindows.first(["today"], () => {
    window.openPlanning();
    window.openSchool();
    window.openEveryday();
    window.openCountdowns();
    window.openMemories();
  });
  cmWindows.first(["files"], window.openFiles);
  cmWindows.start();
  cmLauncher.open(session);
  setInterval(() => cmSession.request("ping").catch(() => {}), 60000);
};
