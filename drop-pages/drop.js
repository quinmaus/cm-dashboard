"use strict";

// The pages for people who collect files. People sending files use only send.js.
if (!new URLSearchParams(location.search).has("to")) (() => {
  const { el, button, post, partsOf, each, patient, when, day, plural, size } = cmDrop;
  const byId = id => document.getElementById(id);
  const status = byId("status");
  const linkStatus = byId("link-status");
  const dialog = byId("dialog");
  const states = { "": "Open", off: "Stopped", time: "Closed" };
  const address = id => location.origin + location.pathname + "?to=" + id;
  // Files that can run something when they are opened.
  const risky = /\.(exe|msi|msix|bat|cmd|com|scr|pif|ps1|vbs|vbe|js|jse|wsf|hta|jar|lnk|reg|dll|cpl|iso|img|dmg|pkg|app|command|sh|apk|html?|xhtml|svg|docm|xlsm|pptm)$/i;

  let links = [];
  let space;
  // The open link: { link, sent }.
  let current;
  let view;

  async function renewing(run) {
    try { return await run(sessionStorage.getItem("cm-apps.session")); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await cmSession.request("account");
      return run(sessionStorage.getItem("cm-apps.session"));
    }
  }
  const api = (action, value) => renewing(token => post(action, value, token));

  async function work(control, busy, run, feedback = linkStatus) {
    if (control.disabled) return;
    control.disabled = true;
    feedback.textContent = busy;
    try { feedback.textContent = await run() || ""; }
    catch (error) { feedback.textContent = error.message; }
    finally { control.disabled = false; }
  }

  function ask(title, message, action, run) {
    const feedback = el("p", { role: "status" });
    const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
      el("div", { className: "drop-actions" }, confirm, button("Go back", () => dialog.close())));
    dialog.showModal();
  }

  const copyButton = (id, feedback) => button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(address(id));
      feedback.textContent = "Link copied. Anyone with it can send you files.";
    } catch { feedback.textContent = "Copy this link: " + address(id); }
  });

  // ---- Making and changing a link ----

  function edit(link) {
    const box = (id, label, control, hint) => el("label", { className: "drop-field" }, label, Object.assign(control, { id }), hint && el("small", { textContent: hint }));
    const local = value => value ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
    const title = el("input", { maxLength: 120, required: true, value: link?.title || "", placeholder: "Send me your team photos" });
    const about = el("textarea", { maxLength: 1000, rows: 3, value: link?.about || "" });
    const closes = el("input", { type: "datetime-local", value: local(link?.closes) });
    const protect = el("input", { type: "checkbox", checked: Boolean(link?.locked) });
    const password = el("input", { type: "text", maxLength: 100, minLength: 4, autocomplete: "off", spellcheck: false });
    const passwordBox = box("link-password", link?.locked ? "New password (optional)" : "Password", password,
      link?.locked ? "Leave this empty to keep the password you have." : "4 characters or more. Tell people yourself. You can’t see it again later.");
    protect.onchange = () => { passwordBox.hidden = !protect.checked; if (protect.checked) password.focus(); };
    passwordBox.hidden = !protect.checked;
    const feedback = el("p", { role: "status" });
    const save = el("button", { textContent: link ? "Save" : "Make link", className: "primary" });
    const form = el("form", { noValidate: true, onsubmit: event => {
      event.preventDefault();
      work(save, "Saving…", async () => {
        if (!title.value.trim()) { title.focus(); throw new Error("Give the link a name."); }
        if (closes.validity.badInput) { closes.focus(); throw new Error("Finish the closing date, or clear it."); }
        if (protect.checked && !password.value && !link?.locked) { password.focus(); throw new Error("Choose a password."); }
        const saved = await api("save", { id: link?.id, password: protect.checked ? password.value || undefined : "",
          link: { title: title.value, about: about.value, closes: closes.value && new Date(closes.value).toISOString() } });
        if (!link) return share(saved);
        dialog.close();
        if (current?.link.id !== saved.id) return;
        current.link = saved;
        drawLink();
        linkStatus.textContent = "Saved.";
      }, feedback);
    }, oninput: () => { feedback.textContent = ""; } }, box("link-name", "What should people send?", title), box("link-about", "Instructions (optional)", about), box("link-closes", "Stop taking files on (optional)", closes),
      el("label", { className: "drop-check" }, protect, "Ask for a password"), passwordBox, feedback,
      el("div", { className: "drop-actions" }, save, button("Cancel", () => dialog.close())));
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: link ? "Change this link" : "New link" }), form);
    dialog.showModal();
    if (!link) title.focus();
  }

  function share(link) {
    const feedback = el("p", { role: "status" });
    const box = el("input", { readOnly: true, value: address(link.id), onfocus: event => event.target.select() });
    box.setAttribute("aria-label", "Link");
    const copy = copyButton(link.id, feedback);
    copy.className = "primary";
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: "Your link is ready" }), el("p", { textContent: "Send this to anyone you want files from." }), box, feedback,
      el("div", { className: "drop-actions" }, copy, button("Done", () => dialog.close())));
    copy.focus();
    go(link.id);
  }

  // ---- The list of links ----

  const badge = closed => el("span", { className: "drop-badge" + (closed ? "" : " on"), textContent: states[closed] });
  function drawList() {
    const byName = cmLayout.setting("order") === "name";
    const sorted = [...links].sort((a, b) => byName ? a.title.localeCompare(b.title) : b.updated - a.updated);
    byId("link-list").replaceChildren(...sorted.map(link => el("li", {},
      el("div", {}, el("a", { href: "?open=" + link.id, textContent: link.title, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(link.id);
      } }), el("p", { textContent: [link.count ? plural(link.count, "delivery").replace("deliverys", "deliveries") : "Nothing yet", link.locked && "Password",
        link.closes && !link.closed && "Until " + when(link.closes)].filter(Boolean).join(" · ") })),
      link.fresh > 0 && el("span", { className: "drop-badge new", textContent: link.fresh + " new" }), badge(link.closed), copyButton(link.id, status))),
    ...(links.length ? [] : [el("li", { textContent: "You have no links yet." })]));
    byId("space").replaceChildren(meter());
  }
  cmLayout.follow("order", drawList);
  function meter() {
    if (!space) return "";
    const bar = el("meter", { min: 0, max: space.limit, high: space.limit * .8, value: space.used });
    bar.setAttribute("aria-label", "Space used");
    return el("div", { className: "drop-space" }, bar, el("p", { textContent: size(space.used) + " of " + size(space.limit) + " used. Files are deleted 30 days after they arrive." +
      (space.used > space.limit * .8 ? " Delete some you’ve saved, so people can send more." : "") }));
  }

  // ---- One link ----

  function drawLink() {
    const { link } = current;
    byId("link-title").textContent = link.title;
    document.title = link.title + " | File drop";
    byId("link-state").replaceWith(Object.assign(badge(link.closed), { id: "link-state" }));
    byId("link-facts").textContent = [link.locked && "Asks for a password", link.closes && (link.closed === "time" ? "Closed on " : "Closes on ") + when(link.closes)].filter(Boolean).join(" · ");
    const toggle = button(link.open ? "Stop taking files" : "Take files again", () => work(toggle, "Saving…", async () => {
      const saved = await api("open", { id: link.id, open: !link.open });
      if (current?.link.id !== link.id) return;
      current.link = saved;
      drawLink();
      return saved.open ? "People can send files again." : "Stopped. People with the link can’t send files now. What they sent is still here.";
    }));
    byId("link-actions").replaceChildren(...(link.closed ? [] : [copyButton(link.id, linkStatus)]), button("Change", () => edit(link)), toggle,
      button("Refresh", event => work(event.currentTarget, "Refreshing…", refresh)),
      button("Delete link", () => ask("Delete this link?", current.sent.length ? "This also deletes the files people sent that are still here. Files you saved to Google Drive stay there. You can’t undo it."
        : "The link stops working. You can’t undo it.", "Delete", async () => {
        await api("delete", { id: link.id });
        go();
      }), "drop-delete"));
  }

  function drawSent() {
    const { sent } = current;
    byId("sent").replaceChildren(...(sent.length ? sent.map(delivery) : [el("div", { className: "card" }, el("p", { textContent: "Nothing yet. Files show here when people send them." }))]), meter());
  }

  // Gets files in pieces, and calls `progress` with a number from 0 to 1.
  async function fetchFiles(files, progress) {
    const total = files.reduce((sum, file) => sum + partsOf(file.size), 0) || 1;
    let count = 0;
    const pieces = files.map(() => []);
    await each(files.flatMap((file, index) => Array.from({ length: partsOf(file.size) }, (_, number) => ({ file, index, number }))), async ({ file, index, number }) => {
      pieces[index][number] = await patient(() => api("download", { file: file.id, part: number }));
      progress(++count / total);
    });
    return files.map((file, index) => ({ ...file, blob: new Blob(pieces[index]) }));
  }

  function delivery(entry) {
    const { link } = current;
    const feedback = el("p", { role: "status" });
    const total = entry.files.reduce((sum, file) => sum + file.size, 0);
    const percent = (text, share) => { feedback.textContent = text + " " + Math.floor(share * 100) + "%"; };
    const getOne = file => {
      const control = button("Download", () => work(control, "Downloading…", async () => {
        const [{ blob }] = await fetchFiles([file], share => percent("Downloading…", share));
        cmDropSave.download(file.name, blob);
      }, feedback));
      control.setAttribute("aria-label", "Download " + file.name);
      return control;
    };
    const all = button("Download all", () => work(all, "Downloading…", async () => {
      const files = await fetchFiles(cmDropSave.different(entry.files), share => percent("Downloading…", share));
      cmDropSave.download(entry.name.replace(/[\\/:*?"<>|.]+/g, " ").trim() + " " + new Date(entry.at).toLocaleDateString("en-CA") + ".zip", await cmDropSave.zip(files, new Date(entry.at)));
    }, feedback));
    const save = button("Save to Google Drive", () => work(save, "Saving to Google Drive…", async () => {
      // Google's permission window has to open from the click, before anything else waits.
      await cmSession.allowGoogle("drive");
      const parent = await cmDropSave.linkFolder(link);
      // After a problem, trying again carries on with the files that are left.
      entry.saved ||= new Set();
      const left = entry.files.filter(file => !entry.saved.has(file.id));
      for (const [index, file] of left.entries()) {
        const [{ blob }] = await fetchFiles([file], share => percent("Saving to Google Drive…", (index + share * .5) / left.length));
        await cmDropSave.toDrive(parent, file, blob, "Sent by " + entry.name + " with CM File drop");
        entry.saved.add(file.id);
      }
      entry.saved = undefined;
      if (cmLayout.setting("after") === "remove") {
        await remove();
        linkStatus.textContent = "Saved to Google Drive in File drop / " + link.title + ", and deleted here.";
        return;
      }
      feedback.replaceChildren();
      return "Saved to Google Drive in File drop / " + link.title + ".";
    }, feedback));
    async function remove() {
      space = await api("remove", { sent: entry.id });
      if (current?.link.id !== link.id) return;
      current.sent = current.sent.filter(other => other !== entry);
      drawSent();
    }
    return el("article", { className: "card drop-delivery" },
      el("header", {}, el("h2", { textContent: entry.name }), entry.fresh && el("span", { className: "drop-badge new", textContent: "New" })),
      el("p", { textContent: when(entry.at) + " · " + plural(entry.files.length, "file") + ", " + size(total) + " · Deleted on " + day(entry.until) }),
      entry.note && el("p", { className: "drop-note", textContent: entry.note }),
      el("ul", { className: "drop-files" }, ...entry.files.map(file => el("li", {},
        el("div", {}, el("span", { textContent: file.name }), el("small", { textContent: size(file.size) }),
          risky.test(file.name) && el("small", { className: "drop-warning", textContent: "This kind of file can run a program. Open it only if you expected it." })), getOne(file)))),
      feedback, el("div", { className: "drop-actions" }, entry.files.length > 1 && all, save,
        button("Delete", () => ask("Delete what " + entry.name + " sent?", "This deletes " + plural(entry.files.length, "file") + " here. You can’t undo it.", "Delete", remove), "drop-delete")));
  }

  async function refresh() {
    const { id } = current.link;
    const loaded = await api("files", { id });
    if (current?.link.id !== id) return;
    const known = new Set(current.sent.filter(entry => entry.fresh).map(entry => entry.id));
    for (const entry of loaded.sent) entry.fresh ||= known.has(entry.id);
    space = loaded;
    current = loaded;
    drawLink();
    drawSent();
  }

  // ---- Moving between pages ----

  function go(id) {
    history.pushState(null, "", id ? "?open=" + id : location.pathname);
    route();
  }
  async function route() {
    const id = new URLSearchParams(location.search).get("open");
    const here = view = {};
    byId("home").hidden = Boolean(id);
    byId("opened").hidden = !id;
    document.title = "File drop | CM Apps";
    current = undefined;
    const feedback = id ? linkStatus : status;
    if (id) {
      byId("link-title").textContent = byId("link-facts").textContent = "";
      byId("link-state").textContent = "";
      byId("link-actions").replaceChildren();
      byId("sent").replaceChildren();
    }
    feedback.textContent = "Loading…";
    try {
      const loaded = await api(id ? "files" : "list", { id });
      if (here !== view) return;
      space = loaded;
      if (id) {
        current = loaded;
        drawLink();
        drawSent();
      } else {
        links = loaded.links;
        drawList();
      }
      feedback.textContent = "";
    } catch (error) { if (here === view) feedback.textContent = error.message; }
  }
  addEventListener("popstate", () => { dialog.close(); route(); });
  byId("back").onclick = event => { event.preventDefault(); go(); };
  byId("new-link").onclick = () => edit();

  // ---- Start ----

  byId("sign-in").onclick = event => {
    event.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async event => {
    event.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };

  (async () => {
    status.textContent = "Opening File drop…";
    let session;
    try { session = await cmSession.load(); }
    catch (error) {
      status.textContent = error.message;
      byId("sign-in").hidden = false;
      return;
    }
    status.textContent = "";
    byId("sign-in").hidden = Boolean(session);
    if (!session) {
      status.append("File drop is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
      return;
    }
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    route();
  })();
})();
