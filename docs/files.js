"use strict";

window.openFiles = () => {
  const byId = id => document.getElementById(id);
  const form = byId("files-connect");
  const input = form.elements.token;
  const confirmation = byId("files-confirm");
  const status = byId("files-status");
  const select = byId("files-library");
  const folders = byId("files-entries");
  const mkdir = byId("files-create");
  const upload = byId("files-upload");
  let grant;
  let checkedAccount;
  let currentAccount;
  let libraries = [];
  let folder = "/";
  let busy = false;
  let initialized = false;

  async function freshGrant() {
    if (!grant || grant.exp <= Date.now() + 15000) grant = await cmSession.request("files-grant");
    return grant.grant;
  }

  async function request(action, values = {}) {
    const response = await fetch("https://files.charlesmaus.com/cm-files/api", {
      method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
      headers: { Authorization: "Bearer " + await freshGrant(), "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...values })
    });
    const reply = await response.json();
    if (!response.ok) throw new Error(reply.error || "Charles Cloud is unavailable.");
    return reply;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    select.disabled = pathInput.disabled = true;
    status.textContent = "Working…";
    try {
      status.textContent = await action() || "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      select.disabled = pathInput.disabled = false;
    }
  }

  function actionButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => run(action);
    return button;
  }

  const pathInput = byId("files-path");
  const dialog = byId("files-move");
  const destination = byId("files-destination");
  const destinationRepo = byId("files-destination-library");
  const choices = byId("files-choices");
  const feedback = byId("files-move-status");
  const submit = byId("files-submit");
  const parent = value => value.slice(0, value.lastIndexOf("/")) || "/";
  const child = (base, name) => (base === "/" ? "" : base) + "/" + name;
  let moving, browsing = 0, committing = false;
  function locationPath(value) {
    const parts = value.split("/").filter(Boolean);
    if (parts.some(part => part === ".." || part === ".") || /[\\\u0000-\u001f]/.test(value)) {
      throw new Error("Enter a folder path such as /Paystubs/Target.");
    }
    return "/" + parts.join("/");
  }
  function allowedDestination(repo, path) {
    return repo !== moving.repo || (path !== moving.path && !path.startsWith(moving.path + "/"));
  }
  function checkDestination() {
    const path = locationPath(destination.value);
    const repo = destinationRepo.value;
    if (!allowedDestination(repo, path)) throw new Error("A folder cannot be moved into itself.");
    if (repo === moving.repo && path === folder) throw new Error("Choose a different folder.");
    return { destination: path, destinationRepo: repo };
  }
  function validateMove() {
    try {
      checkDestination();
      submit.disabled = false;
      feedback.textContent = "";
    } catch (error) {
      submit.disabled = true;
      feedback.textContent = error.message;
    }
  }
  async function browse(value) {
    if (committing) return;
    const seq = ++browsing;
    const repo = destinationRepo.value;
    choices.replaceChildren();
    submit.disabled = true;
    feedback.textContent = "Looking up folders…";
    try {
      const path = locationPath(value);
      destination.value = path;
      byId("files-parent").disabled = path === "/";
      if (!allowedDestination(repo, path)) throw new Error("A folder cannot be moved into itself.");
      const { items } = await request("directory", { repo, path });
      if (seq !== browsing) return;
      for (const item of items) {
        const next = child(path, item.name);
        if (item.type !== "dir" || item.permission === "r" || !allowedDestination(repo, next)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = item.name;
        button.onclick = () => browse(next);
        choices.append(button);
      }
      validateMove();
    } catch (error) {
      if (seq === browsing) feedback.textContent = error.message;
    }
  }
  function startMove(item, repo, path) {
    moving = { repo, path, type: item.type };
    byId("files-move-heading").textContent = "Move “" + item.name + "”";
    destinationRepo.replaceChildren();
    for (const lib of libraries) {
      if (lib.permission === "rw" && !lib.encrypted) destinationRepo.add(new Option(lib.name, lib.id));
    }
    destinationRepo.value = repo;
    dialog.showModal();
    browse(folder);
    destination.focus();
    destination.select();
  }
  destination.oninput = () => {
    ++browsing;
    choices.replaceChildren();
    byId("files-parent").disabled = false;
    validateMove();
  };
  destinationRepo.onchange = () => browse("/");
  byId("files-browse").onsubmit = event => { event.preventDefault(); browse(destination.value); };
  byId("files-parent").onclick = () => browse(parent(destination.value.replace(/\/+$/, "")));
  byId("files-cancel").onclick = () => dialog.close();
  dialog.oncancel = event => { if (committing) event.preventDefault(); };
  dialog.onclose = () => { ++browsing; moving = null; };
  submit.onclick = () => run(async () => {
    committing = true;
    ++browsing;
    const controls = [...dialog.querySelectorAll("button, input, select")].filter(el => !el.disabled);
    controls.forEach(el => el.disabled = true);
    let target;
    try {
      target = checkDestination();
      feedback.textContent = "Moving…";
      await request("move", { ...moving, ...target });
    } catch (error) {
      feedback.textContent = error.message;
      return;
    } finally {
      committing = false;
      controls.forEach(el => el.disabled = false);
    }
    dialog.close();
    try { await showFolder(); }
    catch { return "Moved. Refresh to update the list."; }
    return "Moved to " + destinationRepo.selectedOptions[0].textContent + " · " + target.destination;
  });

  async function showFolder(next = folder) {
    const repo = select.value;
    const library = libraries.find(item => item.id === repo);
    const available = library && !library.encrypted;
    const { items } = available ? await request("directory", { repo, path: next }) : { items: [] };
    folder = next;
    pathInput.value = folder;
    byId("files-up").disabled = folder === "/";
    folders.replaceChildren();
    const writable = available && library.permission === "rw";
    mkdir.hidden = upload.hidden = !writable;
    if (!repo) return "No libraries are available.";
    if (library.encrypted) return "Open this encrypted library in Charles Cloud.";
    for (const item of items) {
      const row = document.createElement("li");
      const path = folder.replace(/\/$/, "") + "/" + item.name;
      const directory = item.type === "dir";
      const entry = actionButton(item.name, async () => {
        if (directory) {
          return showFolder(path);
        }
        const { url } = await request("download", { repo, path });
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.referrerPolicy = "no-referrer";
        anchor.click();
      });
      entry.className = "file-entry";
      entry.dataset.kind = directory ? "folder" : "file";
      row.append(entry);
      if (writable && item.permission !== "r") {
        const rename = actionButton("Rename", async () => {
          const name = window.prompt("New name", item.name);
          if (!name || name === item.name) return;
          await request("rename", { repo, path, name, type: item.type });
          await showFolder();
          return "Renamed.";
        });
        rename.className = "file-rename";
        rename.setAttribute("aria-label", "Rename " + item.name);
        const move = actionButton("Move", () => startMove(item, repo, path));
        move.className = "file-move";
        move.setAttribute("aria-label", "Move " + item.name);
        row.append(rename, move);
      }
      folders.append(row);
    }
    if (!items.length) return "This folder is empty.";
  }

  async function connected(account) {
    currentAccount = account;
    byId("files-account").textContent = account ? "Connected to " + account : "Connect your existing Seafile account.";
    form.hidden = Boolean(account);
    byId("files-browser").hidden = byId("files-disconnect").hidden = !account;
    select.replaceChildren();
    folders.replaceChildren();
    if (!account) return;
    ({ libraries } = await request("libraries"));
    for (const library of libraries) select.add(new Option(library.name, library.id));
    folder = "/";
    return showFolder();
  }

  input.oninput = () => {
    checkedAccount = undefined;
    confirmation.hidden = true;
  };
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const token = input.value.trim();
      const { account } = await request("preview", { token });
      if (input.value.trim() !== token) return;
      checkedAccount = account;
      confirmation.hidden = false;
      return "Verified " + account + ". Confirm to link this account.";
    });
  };
  confirmation.onclick = () => run(async () => {
    if (!checkedAccount) return;
    const { account } = await request("connect", { token: input.value.trim(), account: checkedAccount });
    form.reset();
    input.oninput();
    await connected(account);
    return "Account connected.";
  });
  byId("files-disconnect").onclick = () => run(async () => {
    if (!currentAccount || !window.confirm("Disconnect " + currentAccount + " from CM Apps?")) return;
    await request("disconnect");
    await connected(null);
    return "Disconnected.";
  });
  byId("files-navigate").onsubmit = event => {
    event.preventDefault();
    run(async () => {
      try { return await showFolder(locationPath(pathInput.value)); }
      catch (error) { pathInput.value = folder; throw error; }
    });
  };
  byId("files-up").onclick = () => run(() => showFolder(parent(folder)));
  byId("files-refresh").onclick = () => run(() => showFolder());
  select.onchange = () => run(async () => {
    folders.replaceChildren();
    mkdir.hidden = upload.hidden = true;
    folder = pathInput.value = "/";
    return showFolder();
  });
  mkdir.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      await request("mkdir", { repo: select.value, path: folder, name: mkdir.elements.name.value });
      mkdir.reset();
      await showFolder();
      return "Folder created.";
    });
  };
  upload.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const file = upload.elements.file.files[0];
      if (file.size >= 100 * 1024 * 1024) return "Choose a file smaller than 100 MB.";
      const body = new FormData();
      body.append("file", file);
      body.append("parent_dir", folder);
      body.append("replace", "0");
      const response = await fetch("https://files.charlesmaus.com/cm-files/upload?" +
        new URLSearchParams({ repo: select.value, path: folder }), {
        method: "POST", body, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        headers: { Authorization: "Bearer " + await freshGrant() }
      });
      const reply = await response.json();
      if (!response.ok) throw new Error(reply.error || "Upload failed.");
      upload.reset();
      await showFolder();
      return "File uploaded.";
    });
  };

  const nav = byId("files-nav");
  nav.hidden = false;
  byId("files").hidden = false;
  function open() {
    if (initialized) return;
    run(async () => {
      const result = await connected((await request("status")).account);
      initialized = true;
      return result;
    });
  }
  nav.onclick = open;
  open();
};
