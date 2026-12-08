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
    status.textContent = "Working…";
    try {
      status.textContent = await action() || "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
    }
  }

  function actionButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => run(action);
    return button;
  }

  async function showFolder() {
    const repo = select.value;
    const library = libraries.find(item => item.id === repo);
    byId("files-path").textContent = folder;
    byId("files-up").disabled = folder === "/";
    folders.replaceChildren();
    const writable = library?.permission === "rw" && !library.encrypted;
    mkdir.hidden = upload.hidden = !writable;
    if (!repo) return "No libraries are available.";
    if (library.encrypted) return "Open this encrypted library in Charles Cloud.";
    const { items } = await request("directory", { repo, path: folder });
    for (const item of items) {
      const row = document.createElement("li");
      const path = folder.replace(/\/$/, "") + "/" + item.name;
      const directory = item.type === "dir";
      const entry = actionButton(item.name, async () => {
        if (directory) {
          folder = path;
          return await showFolder();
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
        row.append(rename);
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
  byId("files-up").onclick = () => run(async () => {
    folder = folder.slice(0, folder.lastIndexOf("/")) || "/";
    return showFolder();
  });
  byId("files-refresh").onclick = () => run(showFolder);
  select.onchange = () => run(async () => {
    folder = "/";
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
