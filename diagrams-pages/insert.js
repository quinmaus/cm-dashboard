// The "Insert diagram" window in Document and Presentation.
import { library, titleOf } from "./library.js";
import { toPng, toSvg } from "./model.js";
import "./insert.css";

// Resolves with the chosen diagram as { blob, width, height, title }, or null.
export function chooseDiagram(connection) {
  const drive = library(connection);
  const dialog = document.createElement("dialog");
  dialog.className = "insert-diagram";
  dialog.setAttribute("aria-labelledby", "insert-diagram-title");
  const make = (tag, text, parent) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    parent.append(node);
    return node;
  };
  const top = make("header", "", dialog);
  make("h2", "Insert diagram", top).id = "insert-diagram-title";
  const search = make("input", "", top);
  search.type = "search";
  search.placeholder = "Search";
  search.setAttribute("aria-label", "Search diagrams");
  search.hidden = true;
  const close = make("button", "Close", top);
  const status = make("p", "Loading your diagrams…", dialog);
  status.setAttribute("role", "status");
  const connect = make("button", "Connect Google Drive", dialog);
  connect.className = "connect-drive";
  connect.hidden = true;
  const list = make("div", "", dialog);
  list.className = "insert-diagram-list";
  const link = make("a", "Make a new diagram ↗", make("p", "", dialog));
  link.href = "https://diagrams.charlesmaus.com/";
  link.target = "_blank";
  link.rel = "noopener";
  document.body.append(dialog);
  dialog.showModal();
  // The editors use keyboard shortcuts everywhere, which must not reach the file behind this window.
  for (const type of ["keydown", "keyup", "keypress", "paste", "copy", "cut"]) dialog.addEventListener(type, event => event.stopPropagation());

  return new Promise(resolve => {
    let result = null, turn = 0;
    const documents = new Map();
    const read = file => {
      const key = file.id + file.modifiedTime;
      if (!documents.has(key)) documents.set(key, drive.read(file.id));
      return documents.get(key);
    };
    async function load() {
      const mine = ++turn;
      try {
        const on = await connection.resume();
        connect.hidden = on;
        if (!on) { status.textContent = "Connect Google Drive to see your diagrams."; return; }
        const files = await drive.list();
        if (mine !== turn || !dialog.open) return;
        search.hidden = files.length < 7;
        status.textContent = files.length ? "" : "You have no diagrams yet. Make one, then come back here.";
        list.replaceChildren();
        const queue = [];
        for (const file of files) {
          const button = make("button", "", list);
          const picture = make("span", "", button);
          make("strong", titleOf(file), button);
          button.onclick = async () => {
            status.textContent = "Adding " + titleOf(file) + "…";
            try {
              const doc = await read(file);
              if (!doc.nodes.length) throw new Error("This diagram is empty.");
              result = { ...await toPng(doc), title: titleOf(file) };
              dialog.close();
            } catch (error) { status.textContent = error.message; }
          };
          queue.push([file, picture]);
        }
        const next = async () => {
          for (let item; dialog.open && mine === turn && (item = queue.shift());) {
            const [file, picture] = item;
            await read(file).then(doc => {
              const image = new Image();
              image.alt = "";
              image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSvg(doc, false));
              picture.replaceChildren(image);
            }, () => { documents.delete(file.id + file.modifiedTime); picture.textContent = "No preview"; });
          }
        };
        for (let worker = 0; worker < 4; worker++) next();
      } catch (error) { status.textContent = error.message; }
    }
    search.oninput = () => {
      for (const button of list.children) button.hidden = !button.lastChild.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    };
    connect.onclick = () => connection.connect().then(load).catch(error => { status.textContent = error.message; });
    close.onclick = () => dialog.close();
    // A diagram just made in another tab shows up on return.
    const returned = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", returned);
    dialog.onclose = () => { document.removeEventListener("visibilitychange", returned); dialog.remove(); resolve(result); };
    load();
  });
}
