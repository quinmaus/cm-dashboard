"use strict";

// Draws a sample page for the Layout manager, using the same styles and code as the real apps.
window.showPreview = (() => {
  const titles = { login: "Apps", cal: "My calendar", checklist: "My checklist", messaging: "Messaging", walkie: "Walkie-talkie",
    schedule: "Find a time together", kiosk: "Kiosk", forms: "Forms", drop: "File drop", boxoffice: "Box office", email: "Email", motivation: "Motivation", sites: "Sites", signs: "Digital signs", inventory: "Home Inventory", checkout: "Checkout", letters: "Letters to file", shop: "Shop", cars: "Car care", focus: "Focus", countdowns: "Countdowns", guestbook: "Guest book", memories: "Memory jar",
    home: "Home & Errands", recipes: "Recipes & Meals", money: "Money", planning: "Notes & Routines", meetings: "Meeting notes", school: "School", flashcards: "Flashcards", projects: "Projects", albums: "Shared album", resume: "Resume builder", pdf: "PDF tools", convert: "File converter", scanner: "Scanner", compare: "Compare", photo: "Photo editor", palettes: "Color palettes", video: "Video", audio: "Audio studio", podcast: "Podcast", beats: "Beat maker", diagrams: "Diagrams", citations: "Citations", games: "Games", songs: "Song requests", scoreboard: "Scoreboard", serving: "Now serving", booth: "Photo booth" };
  const page = document.getElementById("page");
  const navigation = document.querySelector(".site-links");
  document.addEventListener("submit", event => event.preventDefault());

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }

  function button(text, primary) {
    const node = el("button", primary ? "primary" : "", text);
    node.type = "button";
    return node;
  }

  function card(block, className = "card") {
    const list = el("ul", "", el("li", "", "First example item"), el("li", "", "Second example item"));
    return el("section", className, el("h2", "", block.title), list);
  }

  const visible = group => group.blocks.filter(block => !block.hidden);

  // The homepage's apps, with Today below them. On the real page Today opens over the apps.
  function home(layout, groups) {
    const [tools, cards, extras] = groups;
    const tile = ({ title }) => el("a", "launcher-tile", el("span", "launcher-icon", title[0]), el("span", "launcher-name", title));
    const { entries } = cmLayout.menuFor(layout);
    const list = [{ items: entries.filter(entry => !entry.items && entry.id !== "today") }, ...entries.filter(entry => entry.items?.length),
      { title: "Tools", items: visible(tools) }].filter(({ items }) => items.length);
    const search = Object.assign(el("div", "", Object.assign(el("input"), { type: "search", placeholder: "Search apps", readOnly: true })), { id: "launcher-search" });
    const apps = el("section", "", el("div", "launcher-head", el("h1", "", "Apps"), el("div", "launcher-actions", button("Today", true))), search,
      ...list.map(({ title, items }) => el("section", "", ...(title ? [el("h2", "", title)] : []), el("div", "launcher-tiles", ...items.map(tile)))));
    apps.id = "launcher";
    const head = el("div", "today-head", el("div", "", Object.assign(el("p", "", "Thursday, January 1"), { id: "today-date" }), el("h2", "preview-today", "Today")),
      el("div", "today-actions", Object.assign(button("Quick Add", true), { id: "quick-add" })));
    const panel = el("section", "card today", head);
    if (visible(cards).length) {
      const grid = el("div", "today-grid", ...visible(cards).map(block => card(block, "")));
      if (visible(cards).length < cards.blocks.length) grid.style.gridTemplateColumns = "repeat(auto-fit, minmax(15rem, 1fr))";
      panel.append(grid);
    }
    panel.append(...visible(extras).map(block => el("div", "preview-extra", el("h2", "", block.title), el("p", "", "Example item"))));
    page.replaceChildren(apps, panel);
  }

  function ordinary(app, groups) {
    // A group with the same id as a section sits inside that section.
    const inner = group => groups.find(other => other !== group && group.blocks.some(block => block.id === other.id));
    const outer = groups.filter(group => !groups.some(other => inner(other) === group));
    const draw = (group, nested) => el("div", "preview-grid" + (inner(group) ? " single" : ""), ...visible(group).map(block => {
      const child = !nested && groups.find(other => other !== group && other.id === block.id);
      return child ? draw(child, true) : card(block);
    }));
    const field = Object.assign(document.createElement("input"), { value: "Example text", readOnly: true });
    field.setAttribute("aria-label", "Example field");
    page.replaceChildren(el("h1", "", titles[app]), el("p", "", "This is example content."),
      el("div", "preview-intro", field, button("Main button", true), button("Other button")),
      ...(outer.length ? outer.map(group => draw(group)) : [el("div", "preview-grid", card({ title: titles[app] }))]));
  }

  function editor(app) {
    const text = el("div", "", el("h2", "", "Example file"), el("p", "", "Open files keep their own fonts and colors."));
    const root = Object.assign(el("div", "preview-file", text), { id: "root" });
    const controls = Object.assign(el("div", "", el("span", "", "you@example.com"), button("Sign out")), { id: "account-controls" });
    controls.style.cssText = "display:flex;gap:1rem;align-items:center;padding:.5rem 1rem;border-bottom:1px solid var(--line)";
    page.replaceChildren(Object.assign(el("div", "preview-workspace", controls, root), { id: app + "-workspace" }));
  }

  return (layout, app, theme, menuOpen, dropdownsOpen) => {
    document.documentElement.dataset.app = app;
    document.documentElement.dataset.theme = theme;
    if (navigation.querySelectorAll("[data-app-link]").length < 2) {
      const action = navigation.querySelector(".site-action");
      for (const id of Object.keys(cmLayout.links).slice(1)) {
        const link = el("a");
        link.dataset.appLink = id;
        action.before(link);
      }
    }
    const isEditor = cmLayout.editors.includes(app);
    page.className = app === "login" ? "login" : "";
    page.style.padding = isEditor ? "0" : "";
    page.style.maxWidth = isEditor ? "none" : "";
    const groups = cmLayout.sectionsFor(layout, app);
    if (app === "login") home(layout, groups);
    else if (isEditor) editor(app);
    else ordinary(app, groups);
    cmLayout.apply(layout, app);
    cmLayout.openMenu(menuOpen);
    cmLayout.openDropdowns(dropdownsOpen);
    for (const link of navigation.querySelectorAll("a")) {
      if (link.dataset.appLink === (app === "login" ? "today" : app)) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  };
})();
