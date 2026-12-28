"use strict";

// Layout manager and App manager in Administration. Both edit a copy of the design, show it in the
// preview, and change the apps only when someone publishes. Layout manager covers every app, and App
// manager covers one app, with that app's own settings.
window.cmDesigner = (() => {
  const byId = id => document.getElementById(id);
  const status = byId("layout-status");
  const frame = byId("layout-frame");
  const controls = byId("layout-controls");
  const everyApp = "";
  const pageNames = { login: "Homepage", ...cmLayout.links };
  delete pageNames.today;
  const colorNames = { accent: "Buttons and links", page: "Page background", surface: "Panels and menu", ink: "Text" };
  const choices = {
    font: ["Text font", { system: "Device font", humanist: "Humanist", classic: "Classic", rounded: "Rounded", serif: "Serif", oldstyle: "Old style", slab: "Slab", mono: "Typewriter" }, "system"],
    headings: ["Heading font", { system: "Device font", humanist: "Humanist", classic: "Classic", rounded: "Rounded", serif: "Serif", oldstyle: "Old style", slab: "Slab", mono: "Typewriter" }],
    size: ["Text size", { small: "Small", normal: "Normal", large: "Large", larger: "Extra large" }, "normal"],
    corners: ["Corners", { square: "Square", slight: "Slightly rounded", normal: "Rounded", round: "Very round" }, "normal"],
    shadow: ["Panel shadow", { none: "None", normal: "Soft", strong: "Strong" }, "normal"],
    width: ["Page width", { narrow: "Narrow", normal: "Normal", wide: "Wide", full: "Full screen" }, "normal"]
  };
  const deviceNames = { computer: "Computer", phone: "Phone" };
  // Computers and phones each have a full design, so changing one never changes the other.
  let published = { computer: {}, phone: {} };
  let draft = structuredClone(published);
  let canUndo = false;
  // The app being edited in App manager, or null in Layout manager.
  let single = null;
  let managedApps = [];
  let opening = 0;
  let mode = "";
  let busy = false;
  let tab = "menu";
  let scope = everyApp;
  let page = "login";
  let theme = "light";
  let device = "computer";
  let focusName = false;
  const appPicker = byId("layout-app");
  const nameId = () => single === "login" ? "today" : single;

  function el(tag, properties = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
  }

  function button(text, onclick, properties = {}) {
    return el("button", { type: "button", textContent: text, onclick, ...properties });
  }

  const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);
  // Drops empty settings and sorts the rest, so two equal designs always compare as equal.
  function tidy(value) {
    if (Array.isArray(value) || value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, tidy(value[key])])
      .filter(([, item]) => item !== undefined && item !== "" && !(typeof item === "object" && !Array.isArray(item) && !Object.keys(item).length)));
  }

  const design = () => draft[device];
  const otherDevice = () => device === "phone" ? "computer" : "phone";

  // Everything App manager controls for its app on one kind of device.
  const appPart = id => ({ name: draft[id].menu?.names?.[nameId()], page: draft[id].apps?.[single] });
  function setAppPart(id, { name, page }) {
    draft[id].menu = { ...draft[id].menu, names: { ...draft[id].menu?.names, [nameId()]: name } };
    draft[id].apps = { ...draft[id].apps, [single]: structuredClone(page) };
  }

  // Layout manager doesn't show these App manager settings, so going back to the original design keeps them.
  const appSettings = ["heading", "notice", "options"];
  const pickSettings = (value, wanted) => ({ ...value, apps: Object.fromEntries(Object.entries(value.apps || {}).map(([app, page]) =>
    [app, Object.fromEntries(Object.entries(page).filter(([key]) => appSettings.includes(key) === wanted))])) });
  const withoutSettings = value => pickSettings(value, false);

  function get(path) {
    return path.reduce((value, key) => value?.[key], design());
  }

  function set(path, value) {
    let target = design();
    for (const key of path.slice(0, -1)) target = target[key] ??= {};
    if (value === undefined) delete target[path.at(-1)];
    else target[path.at(-1)] = value;
    changed();
  }

  function setListed(path, id, listed) {
    const list = (get(path) || []).filter(item => item !== id);
    if (listed) list.push(id);
    set(path, list.length ? list.sort() : undefined);
  }

  const dirty = () => ["computer", "phone"].some(id => !same(tidy(draft[id]), tidy(published[id])));
  const lookPath = () => scope ? ["apps", scope, "look"] : ["look"];

  function changed() {
    const unpublished = dirty();
    byId("layout-publish").disabled = byId("layout-discard").disabled = busy || !unpublished;
    byId("layout-undo").disabled = busy || !canUndo;
    byId("layout-original").disabled = busy || same(tidy(single ? appPart(device) : withoutSettings(draft[device])), {});
    byId("layout-copy").disabled = busy || same(tidy(single ? appPart("computer") : draft.computer), tidy(single ? appPart("phone") : draft.phone));
    byId("layout-unpublished").textContent = unpublished ? "You have changes that aren’t published." :
      single ? "Everyone has these settings." : "Everyone sees this design.";
    showPreview();
  }

  function showPreview() {
    // A phone's menu is behind a button, so open it while it's being designed.
    frame.contentWindow?.showPreview?.(tidy(design()), page, theme, device === "phone" && (tab === "menu" || focusName), tab === "menu" || focusName);
  }

  function fitPreview() {
    const width = device === "phone" ? 390 : 1280;
    const box = byId("layout-frame-box");
    const scale = Math.min(1, box.clientWidth / width);
    if (!scale) return;
    frame.style.width = width + "px";
    frame.style.height = box.clientHeight / scale + "px";
    frame.style.transform = "scale(" + scale + ")";
    frame.style.marginInlineStart = Math.max(0, (box.clientWidth - width * scale) / 2) + "px";
  }

  // A list that can be reordered by dragging the handle or with the arrow buttons.
  function sortable(items, { name, content, move }) {
    const list = el("ol", { className: "layout-list" });
    let dragged = null;
    items.forEach((item, index) => {
      const row = el("li");
      row.classList.toggle("is-hidden", Boolean(item.hidden));
      const handle = el("span", { className: "layout-handle", textContent: "⠿", title: "Drag to move" });
      handle.setAttribute("aria-hidden", "true");
      // Only the handle starts a drag, so text in the name boxes can still be selected.
      handle.onmousedown = () => { row.draggable = true; };
      handle.onmouseup = () => { row.draggable = false; };
      row.ondragstart = event => {
        dragged = index;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", item.id);
        row.classList.add("dragging");
      };
      row.ondragend = () => {
        dragged = null;
        row.draggable = false;
        for (const node of list.children) node.classList.remove("dragging", "drop-before", "drop-after");
      };
      row.ondragover = event => {
        if (dragged === null) return;
        event.preventDefault();
        for (const node of list.children) node.classList.remove("drop-before", "drop-after");
        if (index !== dragged) row.classList.add(index < dragged ? "drop-before" : "drop-after");
      };
      row.ondrop = event => {
        if (dragged === null) return;
        event.preventDefault();
        if (index !== dragged) move(dragged, index);
      };
      const arrow = (text, label, step) => {
        const node = button(text, () => {
          move(index, index + step);
          // The list was drawn again, so put focus back on the row that moved.
          const row = controls.querySelector('[data-row="' + name + "-" + item.id + '"]');
          const options = [...row.querySelectorAll(".layout-arrow")];
          (options.find(option => option.textContent === text && !option.disabled) || options.find(option => !option.disabled))?.focus();
        }, { className: "layout-arrow", disabled: index + step < 0 || index + step >= items.length });
        node.setAttribute("aria-label", "Move " + item.title + " " + label);
        return node;
      };
      row.dataset.row = name + "-" + item.id;
      row.append(handle, el("div", { className: "layout-row" }, ...content(item, row)), arrow("↑", "up", -1), arrow("↓", "down", 1));
      list.append(row);
    });
    return list;
  }

  const moved = (ids, from, to) => {
    const next = [...ids];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  };

  function showSwitch(item, path, row) {
    const input = el("input", { type: "checkbox", checked: !item.hidden });
    input.onchange = () => {
      setListed(path, item.id, !input.checked);
      row?.classList.toggle("is-hidden", !input.checked);
    };
    return el("label", { className: "layout-show" }, input, "Show");
  }

  // Saves the main menu and its sections. The order lists each section followed by the apps in it.
  function saveMenu(entries) {
    const menu = { ...get(["menu"]) };
    const plain = value => value.map(({ id, title, items }) => items ? [id, title, items.map(item => item.id)] : id);
    const original = same(plain(entries), plain(cmLayout.menuFor({}).entries));
    menu.order = original ? undefined : entries.flatMap(({ id, items = [] }) => [id, ...items.map(item => item.id)]);
    menu.sections = original ? undefined : entries.filter(({ items }) => items)
      .map(({ id, title, items }) => ({ id, name: title, items: items.map(item => item.id) }));
    // How Suite and More were saved before sections could be added.
    menu.suite = menu.more = undefined;
    menu.names = { ...menu.names, suite: undefined, more: undefined };
    set(["menu"], menu);
  }

  // New arrivals go after the last app in the main menu, so sections at the end stay there.
  const addToMain = (entries, item) => entries.splice(entries.findLastIndex(entry => !entry.items) + 1, 0, item);

  function placeChoice(item, entries, current) {
    const group = el("span", { className: "layout-place" });
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", "Where " + cmLayout.links[item.id] + " goes");
    for (const target of [null, ...entries.filter(({ items }) => items)]) {
      const input = el("input", { type: "radio", name: "layout-place-" + item.id, checked: target === current });
      input.onchange = () => {
        const from = current ? current.items : entries;
        from.splice(from.indexOf(item), 1);
        if (target) target.items.push(item);
        else addToMain(entries, item);
        saveMenu(entries);
        draw();
        // The item is in another list now, so follow it there.
        controls.querySelector('[name="layout-place-' + item.id + '"]:checked').focus();
      };
      const title = el("span", { textContent: target ? target.title : "Main menu" });
      if (target) title.dataset.sectionName = target.id;
      group.append(el("label", { className: "layout-show" }, input, title));
    }
    return group;
  }

  function sectionFields(section, entries) {
    const input = el("input", { type: "text", maxLength: 30, value: section.title });
    input.setAttribute("aria-label", "Name for the section " + section.title);
    input.oninput = () => {
      const name = input.value.trim();
      if (!name) return;
      section.title = name;
      saveMenu(entries);
      for (const node of controls.querySelectorAll('[data-section-name="' + section.id + '"]')) node.textContent = name;
    };
    input.onchange = () => { input.value = section.title; };
    const remove = button("Remove section", () => {
      // Its apps take its place in the main menu.
      entries.splice(entries.indexOf(section), 1, ...section.items);
      saveMenu(entries);
      draw();
      byId("layout-add-section").focus();
    }, { className: "layout-column" });
    remove.setAttribute("aria-label", "Remove the section " + section.title);
    return [input, remove, el("small", { textContent: section.items.length ? "Section" : "Section. It’s empty, so the menu doesn’t show it." })];
  }

  function addSection(entries) {
    const used = entries.map(({ id }) => id);
    let number = 1;
    while (used.includes("s" + number)) number++;
    entries.push({ id: "s" + number, title: "New section", items: [] });
    saveMenu(entries);
    draw();
    controls.querySelector('[data-row="menu-s' + number + '"] input').select();
  }

  function nameField(label, path, original, limit) {
    const input = el("input", { type: "text", maxLength: limit, value: get(path) || original, placeholder: original });
    input.setAttribute("aria-label", label);
    input.oninput = () => {
      const text = input.value.trim();
      set(path, text && text !== original ? text : undefined);
    };
    input.onchange = () => { if (!input.value.trim()) input.value = original; };
    return input;
  }

  function choiceField(title, options, value, original, onchange) {
    const select = el("select", {}, new Option(original, ""), ...Object.entries(options).map(([id, name]) => new Option(name, id)));
    select.value = value || "";
    select.onchange = () => onchange(select.value || undefined);
    return el("label", { className: "layout-field" }, title, select);
  }

  function menuControls() {
    const { entries, add } = cmLayout.menuFor(design());
    const sections = entries.filter(({ items }) => items);
    const appFields = (item, row, section) => [
      nameField("Name for " + cmLayout.links[item.id], ["menu", "names", item.id], cmLayout.links[item.id], 30),
      item.id === "today" ? el("small", { textContent: "Always shown" }) : showSwitch(item, ["menu", "hidden"], row),
      placeChoice(item, entries, section)];
    const list = (items, name, section) => sortable(items, {
      name,
      content: (item, row) => item.items ? sectionFields(item, entries) : appFields(item, row, section),
      move: (from, to) => {
        items.splice(to, 0, ...items.splice(from, 1));
        saveMenu(entries);
        draw();
      }
    });
    const sectionLists = sections.flatMap(section => {
      const heading = el("h3", { textContent: section.title });
      heading.dataset.sectionName = section.id;
      return [heading, section.items.length ? list(section.items, "in-" + section.id, section)
        : el("p", { textContent: "Nothing is in this section yet. Choose it under any app to move the app here." })];
    });
    const quickAdd = el("div", { className: "layout-row layout-single" },
      nameField("Name for Quick Add", ["menu", "names", "add"], "Quick Add", 30), showSwitch({ id: "add", hidden: add.hidden }, ["menu", "hidden"]));
    return [
      // Phones are too narrow for a menu at the side, so it's always across the top there.
      ...(device === "phone" ? [] : [choiceField("Menu position", { right: "Right side", top: "Across the top" }, get(["menu", "position"]), "Left side",
        value => set(["menu", "position"], value))]),
      el("div", { className: "layout-pair" },
        el("label", { className: "layout-field" }, "Site name", nameField("Site name", ["menu", "brand"], "CM Apps", 30)),
        el("label", { className: "layout-field" }, "Badge", nameField("Badge", ["menu", "mark"], "CM", 3))),
      el("h3", { textContent: "Main menu" }),
      el("p", { textContent: "People only see apps they have access to. Hiding an app here doesn’t remove anyone’s access." }),
      el("p", { textContent: "A section is a button that opens a list of apps. Under each app, choose where it goes." }),
      button("Add a section", () => addSection(entries), { id: "layout-add-section", disabled: sections.length >= 12 }),
      list(entries, "menu", null),
      ...sectionLists,
      el("h3", { textContent: "Quick Add button" }), quickAdd];
  }

  function colorField(name) {
    const path = [...lookPath(), theme, name];
    const inherited = () => cmLayout.palette(cmLayout.lookFor(scope ? { look: design().look } : {}, scope), theme)[name];
    const input = el("input", { type: "color", value: get(path) || inherited() });
    const reset = button(scope ? "Match every app" : "Use original", () => {
      set(path, undefined);
      input.value = inherited();
      reset.hidden = true;
      warnings();
    }, { hidden: !get(path) });
    input.oninput = () => {
      set(path, input.value);
      reset.hidden = false;
      warnings();
    };
    return el("div", { className: "layout-color" }, el("label", {}, input, colorNames[name]), reset);
  }

  function warnings() {
    const node = byId("layout-warning");
    if (!node) return;
    const { accent, page, surface, ink } = cmLayout.palette(cmLayout.lookFor(design(), scope), theme);
    const weak = [[ink, surface, "Text on panels"], [ink, page, "Text on the page background"], [accent, surface, "Links on panels"]]
      .filter(([first, second]) => cmLayout.contrast(first, second) < 4.5).map(([, , title]) => title.toLowerCase());
    node.textContent = weak.length ? "Hard to read: " + weak.join(", ") + ". Pick colors that are further apart." : "";
  }

  function lookControls() {
    const isEditor = cmLayout.editors.includes(scope);
    const target = choiceField("Change the look of", pageNames, scope, "Every app", value => {
      scope = value || everyApp;
      if (scope) selectPage(scope);
      draw();
    });
    const nodes = single ? [] : [target];
    if (isEditor) nodes.push(el("p", { textContent: "This changes the menu and colors around the editor. Open files stay as they are." }));
    nodes.push(el("h3", { textContent: "Colors" }),
      choiceButtons("Colors to change", { light: "Light mode", dark: "Dark mode" }, theme, value => { theme = value; draw(); showPreview(); }),
      ...Object.keys(colorNames).map(colorField),
      el("p", { id: "layout-warning", className: "layout-warning" }),
      el("h3", { textContent: "Style" }));
    for (const [key, [title, options, normal]] of Object.entries(choices)) {
      if (isEditor && (key === "size" || key === "width")) continue;
      // Pages always fill a phone's screen.
      if (device === "phone" && key === "width") continue;
      // For every app, the normal option is the original design. One app can still pick it over the shared choice.
      const shown = scope ? options : Object.fromEntries(Object.entries(options).filter(([id]) => id !== normal));
      nodes.push(choiceField(title, shown, get([...lookPath(), key]), scope ? "Match every app" : normal ? options[normal] : "Original (serif titles)",
        value => set([...lookPath(), key], value)));
    }
    if (scope) nodes.push(button("Make " + pageNames[scope] + " match every app", () => { set(lookPath(), undefined); draw(); }));
    return nodes;
  }

  function settingControls() {
    const isEditor = cmLayout.editors.includes(single);
    const path = ["apps", single];
    const text = (label, key, limit, properties) => {
      const input = el(properties.tag || "input", { maxLength: limit, value: get([...path, key]) || "", placeholder: properties.placeholder });
      input.oninput = () => set([...path, key], input.value.trim() || undefined);
      return el("label", { className: "layout-field" }, label, input);
    };
    const original = cmLayout.links[nameId()];
    const name = nameField("Name in the menu", ["menu", "names", nameId()], original, 30);
    // A phone's menu is behind a button, so open it while the name is being changed.
    name.onfocus = () => { focusName = true; showPreview(); };
    name.onblur = () => { focusName = false; showPreview(); };
    const nodes = [el("label", { className: "layout-field" }, "Name in the menu", name)];
    if (!isEditor) nodes.push(
      text("Page title", "heading", 60, { placeholder: "Original title" }),
      text("Message at the top", "notice", 200, { tag: "textarea", placeholder: "Nothing shown" }));
    const options = cmLayout.settings[single];
    if (options.length) nodes.push(el("h3", { textContent: "How " + pageNames[single] + " works" }),
      el("p", { textContent: "The preview doesn’t show these. They start when you publish." }));
    for (const { id, title, normal, choices: values } of options) {
      const select = el("select", {}, ...Object.entries(values).map(([value, label]) => new Option(label, value)));
      select.value = get([...path, "options", id]) || normal;
      select.onchange = () => set([...path, "options", id], select.value === normal ? undefined : select.value);
      nodes.push(el("label", { className: "layout-field" }, title, select));
    }
    if (isEditor) nodes.push(el("p", { textContent: "The editor fills the page, so it has no title or message to set. You can change its colors and style under Look." }));
    return nodes;
  }

  function sectionControls() {
    const nodes = single ? [] : [choiceField("Page", Object.fromEntries(Object.entries(pageNames).filter(([id]) => id !== "login")),
      page === "login" ? "" : page, "Homepage", value => { selectPage(value || "login"); draw(); })];
    const groups = cmLayout.sectionsFor(design(), page);
    if (!groups.length) {
      nodes.push(el("p", { textContent: pageNames[page] + " has one main area, so there are no sections to arrange. You can still change its look and its place in the menu." }));
      return nodes;
    }
    const originals = cmLayout.sectionsFor({}, page);
    const saveOrder = next => {
      const order = {};
      next.forEach((ids, index) => {
        const group = groups[index];
        const peers = groups.map((other, position) => position).filter(position => groups[position].zone && groups[position].zone === group.zone);
        const differs = position => !same(next[position], originals[position].blocks.map(block => block.id));
        // Sections can cross between columns, so save both columns when either one changed.
        if (differs(index) || peers.some(differs)) order[group.id] = ids;
      });
      set(["apps", page, "order"], Object.keys(order).length ? order : undefined);
      draw();
    };
    const ids = groups.map(group => group.blocks.map(block => block.id));
    groups.forEach((group, index) => {
      nodes.push(el("h3", { textContent: group.title }));
      const other = groups.findIndex((peer, position) => position !== index && group.zone && peer.zone === group.zone);
      nodes.push(sortable(group.blocks, {
        name: group.id,
        content: (block, row) => {
          const content = [el("span", { className: "layout-name", textContent: block.title })];
          if (other >= 0) content.push(button("Move to " + groups[other].title.toLowerCase(), () => {
            saveOrder(ids.map((list, position) => position === index ? list.filter(id => id !== block.id) :
              position === other ? [...list, block.id] : list));
            controls.querySelector('[data-row="' + groups[other].id + "-" + block.id + '"] button')?.focus();
          }, { className: "layout-column" }));
          content.push(block.fixed ? el("small", { textContent: "Always shown" }) : showSwitch(block, ["apps", page, "hidden"], row));
          return content;
        },
        move: (from, to) => saveOrder(ids.map((list, position) => position === index ? moved(list, from, to) : list))
      }));
      if (!group.blocks.length) nodes.push(el("p", { textContent: "This column is empty, so the other one fills the page." }));
    });
    nodes.push(button("Reset the sections on this page", () => {
      set(["apps", page, "order"], undefined);
      set(["apps", page, "hidden"], undefined);
      draw();
    }));
    return nodes;
  }

  function choiceButtons(label, options, value, onchange) {
    const group = el("div", { className: "layout-choices" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    for (const [id, title] of Object.entries(options)) {
      const node = button(title, () => {
        onchange(id);
        document.querySelector('[aria-label="' + label + '"] [data-value="' + id + '"]')?.focus();
      });
      node.dataset.value = id;
      node.setAttribute("aria-pressed", String(id === value));
      group.append(node);
    }
    return group;
  }

  function selectPage(value) {
    page = value;
    byId("layout-preview-page").value = value;
    showPreview();
  }

  function drawPreviewBar() {
    byId("layout-preview-options").replaceChildren(
      choiceButtons("Preview mode", { light: "Light", dark: "Dark" }, theme, value => { theme = value; draw(); showPreview(); }));
  }

  function draw() {
    const tabs = single ? { settings: ["App settings", settingControls], look: ["Look", lookControls],
      ...(cmLayout.sectionsFor({}, single).length && { sections: ["Page sections", sectionControls] }) }
      : { menu: ["Menu bar", menuControls], look: ["Look", lookControls], sections: ["Page sections", sectionControls] };
    if (!tabs[tab]) tab = Object.keys(tabs)[0];
    const noun = single ? "settings" : "design";
    byId("layout-device").replaceChildren(choiceButtons("Design for", deviceNames, device, value => {
      device = value;
      draw();
      fitPreview();
      changed();
    }));
    byId("layout-copy").textContent = "Copy the " + otherDevice() + " " + noun + " here";
    byId("layout-original").textContent = "Use the original " + device + " " + noun;
    byId("layout-tabs").replaceChildren(choiceButtons("What to design",
      Object.fromEntries(Object.entries(tabs).map(([id, [title]]) => [id, title])), tab, value => { tab = value; draw(); showPreview(); }));
    controls.replaceChildren(...tabs[tab][1]());
    drawPreviewBar();
    warnings();
  }

  function receive(result) {
    const { phone, ...computer } = result.layout;
    // Designs published before phones had their own apply to both.
    published = { computer, phone: phone || structuredClone(computer) };
    draft = structuredClone(published);
    canUndo = result.canUndo;
    draw();
    changed();
  }

  // In App manager the server changes only that app, so nothing else in the design is sent.
  async function send(action, value, message) {
    if (busy) return;
    busy = true;
    changed();
    byId("layout-workspace").inert = true;
    status.textContent = "Saving…";
    try {
      const result = await cmSession.request("platform-admin-" + (single ? "app-settings" : "layout") + action, value);
      receive(result);
      cmLayout.update(result.layout);
      status.textContent = message;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      byId("layout-workspace").inert = false;
      changed();
    }
  }

  byId("layout-publish").onclick = () => single ? send("-save", { app: single, computer: tidy(appPart("computer")), phone: tidy(appPart("phone")) },
    "Published. People get the new " + pageNames[single] + " settings the next time they open or return to it.") : send("-save", { layout: { ...tidy(draft.computer), phone: tidy(draft.phone) } },
    "Published. People see the new design the next time they open or return to an app.");
  byId("layout-undo").onclick = () => {
    if (window.confirm("Go back to the design that was published before this one, for everyone?" +
      (dirty() ? " Your unpublished changes will be lost." : ""))) send("-undo", {}, "Everyone is back on the previous design.");
  };
  byId("layout-discard").onclick = () => {
    if (!window.confirm("Discard your unpublished changes?")) return;
    draft = structuredClone(published);
    draw();
    changed();
    status.textContent = "Changes discarded.";
  };
  byId("layout-original").onclick = () => {
    if (single) setAppPart(device, {});
    else draft[device] = { apps: pickSettings(draft[device], true).apps };
    draw();
    changed();
    status.textContent = single ? "These are the original " + device + " settings for " + pageNames[single] + ". Publish them to use them for everyone."
      : "This is the original " + device + " design. Publish it to use it for everyone.";
  };
  byId("layout-copy").onclick = () => {
    if (single) setAppPart(device, appPart(otherDevice()));
    else draft[device] = structuredClone(draft[otherDevice()]);
    draw();
    changed();
    const noun = single ? "settings" : "design";
    status.textContent = "The " + device + " " + noun + " now match" + (single ? "" : "es") + " the " + otherDevice() + " " + noun + ". Publish to use " + (single ? "them" : "it") + " for everyone.";
  };
  const previewPage = byId("layout-preview-page");
  previewPage.append(...Object.entries(pageNames).map(([id, title]) => new Option(title, id)));
  previewPage.onchange = () => {
    selectPage(previewPage.value);
    if (tab === "sections") draw();
  };
  frame.addEventListener("load", () => { fitPreview(); showPreview(); });
  new ResizeObserver(fitPreview).observe(byId("layout-frame-box"));
  window.addEventListener("beforeunload", event => { if (dirty()) event.preventDefault(); });

  async function load() {
    const attempt = ++opening;
    byId("layout-workspace").hidden = true;
    status.textContent = "Loading…";
    try {
      const result = await cmSession.request("platform-admin-" + (single ? "app-settings" : "layout"), single ? { app: single } : undefined);
      if (attempt !== opening) return;
      receive(result);
      byId("layout-workspace").hidden = false;
      if (!frame.src) frame.src = "layout-preview.html?v=scoreboard";
      fitPreview();
      status.textContent = "";
    } catch (error) {
      if (attempt !== opening) return;
      mode = "";
      status.textContent = error.message;
    }
  }

  function openApp(app) {
    single = scope = page = app;
    appPicker.value = previewPage.value = app;
    return load();
  }
  appPicker.onchange = () => {
    if (!canLeave()) {
      appPicker.value = single;
      return;
    }
    openApp(appPicker.value);
  };

  function show(name) {
    byId("layout-app-field").hidden = name !== "apps";
    byId("layout-preview-field").hidden = byId("layout-undo").hidden = name === "apps";
    byId("layout-device-note").textContent = name === "apps" ? "Computers and phones each have their own settings. Tablets use the computer ones."
      : "Computers and phones each have their own design. Tablets use the computer one.";
  }

  // Asks before unpublished changes are lost, and forgets them if that's fine.
  function canLeave(next) {
    if (next && next === mode) return true;
    if (busy) return false;
    if (!dirty()) return true;
    if (!window.confirm("Discard your unpublished changes?")) return false;
    draft = structuredClone(published);
    return true;
  }

  return {
    canLeave, pageNames,
    openLayout() {
      if (mode === "layout") return;
      mode = "layout";
      single = null;
      scope = everyApp;
      page = previewPage.value = "login";
      tab = "menu";
      show(mode);
      load();
    },
    openApps(apps) {
      if (mode === "apps" && same(apps, managedApps)) return;
      mode = "apps";
      managedApps = apps;
      appPicker.replaceChildren(...apps.map(app => new Option(pageNames[app], app)));
      tab = "settings";
      show(mode);
      openApp(apps.includes(single) ? single : apps[0]);
    }
  };
})();
