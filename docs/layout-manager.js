"use strict";

// The Layout manager in Administration. It edits a copy of the design, shows it in the preview,
// and changes the apps only when the owner publishes.
window.openLayoutManager = (() => {
  const byId = id => document.getElementById(id);
  const status = byId("layout-status");
  const frame = byId("layout-frame");
  const controls = byId("layout-controls");
  const everyApp = "";
  const pageNames = { login: "Today", ...cmLayout.links };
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
  let opened = false;
  let busy = false;
  let tab = "menu";
  let scope = everyApp;
  let page = "login";
  let theme = "light";
  let device = "computer";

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

  function setHidden(path, id, hidden) {
    const list = (get(path) || []).filter(item => item !== id);
    if (hidden) list.push(id);
    set(path, list.length ? list.sort() : undefined);
  }

  const dirty = () => ["computer", "phone"].some(id => !same(tidy(draft[id]), tidy(published[id])));
  const lookPath = () => scope ? ["apps", scope, "look"] : ["look"];

  function changed() {
    const unpublished = dirty();
    byId("layout-publish").disabled = byId("layout-discard").disabled = busy || !unpublished;
    byId("layout-undo").disabled = busy || !canUndo;
    byId("layout-original").disabled = busy || same(tidy(design()), {});
    byId("layout-copy").disabled = busy || same(tidy(draft.computer), tidy(draft.phone));
    byId("layout-unpublished").textContent = unpublished ? "You have changes that aren’t published." : "Everyone sees this design.";
    showPreview();
  }

  function showPreview() {
    // A phone's menu is behind a button, so open it while it's being designed.
    frame.contentWindow?.showPreview?.(tidy(design()), page, theme, device === "phone" && tab === "menu");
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
      setHidden(path, item.id, !input.checked);
      row?.classList.toggle("is-hidden", !input.checked);
    };
    return el("label", { className: "layout-show" }, input, "Show");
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
    const { items, add } = cmLayout.menuFor(design());
    const defaults = Object.keys(cmLayout.links);
    const list = sortable(items, {
      name: "menu",
      content: (item, row) => [
        nameField("Name for " + cmLayout.links[item.id], ["menu", "names", item.id], cmLayout.links[item.id], 30),
        item.id === "today" ? el("small", { textContent: "Always shown" }) : showSwitch(item, ["menu", "hidden"], row)],
      move: (from, to) => {
        const order = moved(items.map(item => item.id), from, to);
        set(["menu", "order"], same(order, defaults) ? undefined : order);
        draw();
      }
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
      el("h3", { textContent: "Menu items" }),
      el("p", { textContent: "People only see apps they have access to. Hiding an app here doesn’t remove anyone’s access." }),
      list,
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
    const nodes = [target];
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

  function sectionControls() {
    const nodes = [choiceField("Page", Object.fromEntries(Object.entries(pageNames).filter(([id]) => id !== "login")),
      page === "login" ? "" : page, "Today", value => { selectPage(value || "login"); draw(); })];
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
    const tabs = { menu: ["Menu bar", menuControls], look: ["Look", lookControls], sections: ["Page sections", sectionControls] };
    byId("layout-device").replaceChildren(choiceButtons("Design for", deviceNames, device, value => {
      device = value;
      draw();
      fitPreview();
      changed();
    }));
    byId("layout-copy").textContent = "Copy the " + otherDevice() + " design here";
    byId("layout-original").textContent = "Use the original " + device + " design";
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

  async function send(action, value, message) {
    if (busy) return;
    busy = true;
    changed();
    byId("layout-workspace").inert = true;
    status.textContent = "Saving…";
    try {
      const result = await cmSession.request("platform-admin-layout" + action, value);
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

  byId("layout-publish").onclick = () => send("-save", { layout: { ...tidy(draft.computer), phone: tidy(draft.phone) } },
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
    draft[device] = {};
    draw();
    changed();
    status.textContent = "This is the original " + device + " design. Publish it to use it for everyone.";
  };
  byId("layout-copy").onclick = () => {
    draft[device] = structuredClone(draft[otherDevice()]);
    draw();
    changed();
    status.textContent = "The " + device + " design now matches the " + otherDevice() + " design. Publish it to use it for everyone.";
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

  return async () => {
    if (opened) return;
    opened = true;
    status.textContent = "Loading the design…";
    try {
      receive(await cmSession.request("platform-admin-layout"));
      byId("layout-workspace").hidden = false;
      frame.src = "layout-preview.html?v=phone-home";
      status.textContent = "";
    } catch (error) {
      opened = false;
      status.textContent = error.message;
    }
  };
})();
