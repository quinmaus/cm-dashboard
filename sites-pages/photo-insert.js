// The "Insert photo" window in Document, Presentation and Sites. Sites has a copy of this file and of its styles.
import { photoDrive, thumbnails, titleOf } from "./photo-drive.js";

// Resolves with the chosen photo as { blob, width, height, title }, or null.
export function choosePhoto(connection) {
  const drive = photoDrive(connection);
  const dialog = document.createElement("dialog");
  dialog.className = "insert-photo";
  dialog.setAttribute("aria-labelledby", "insert-photo-title");
  const make = (tag, text, parent) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    parent.append(node);
    return node;
  };
  const top = make("header", "", dialog);
  make("h2", "Insert photo", top).id = "insert-photo-title";
  const search = make("input", "", top);
  search.type = "search";
  search.placeholder = "Search";
  search.setAttribute("aria-label", "Search photos");
  search.hidden = true;
  const close = make("button", "Close", top);
  const status = make("p", "Loading your photos…", dialog);
  status.setAttribute("role", "status");
  const connect = make("button", "Connect Google Drive", dialog);
  connect.className = "connect-drive";
  connect.hidden = true;
  const list = make("div", "", dialog);
  list.className = "insert-photo-list";
  const link = make("a", "Edit a new photo ↗", make("p", "", dialog));
  link.href = "https://photo.charlesmaus.com/";
  link.target = "_blank";
  link.rel = "noopener";
  document.body.append(dialog);
  dialog.showModal();
  // The editors use keyboard shortcuts everywhere, which must not reach the file behind this window.
  for (const type of ["keydown", "keyup", "keypress", "paste", "copy", "cut"]) dialog.addEventListener(type, event => event.stopPropagation());

  return new Promise(resolve => {
    let result = null, turn = 0, adding = false;
    const small = thumbnails(drive.read);
    let shown = "";
    async function load() {
      const mine = ++turn;
      try {
        const on = await connection.resume();
        connect.hidden = on;
        if (!on) { status.textContent = "Connect Google Drive to see your photos."; return; }
        const found = await drive.list();
        if (mine !== turn || !dialog.open || adding) return;
        const now = JSON.stringify(found);
        if (now === shown) return;
        shown = now;
        search.hidden = found.length < 7;
        status.textContent = found.length ? "" : "You have no saved photos yet. Edit one in Photo editor and save it to Google Drive, then come back here.";
        list.replaceChildren();
        for (const file of found) {
          const button = make("button", "", list), picture = make("span", "", button);
          make("strong", titleOf(file), button);
          small.show(picture, file);
          button.onclick = async () => {
            if (adding) return;
            adding = true;
            status.textContent = "Adding " + titleOf(file) + "…";
            try {
              const blob = await drive.read(file.id), bitmap = await createImageBitmap(blob), { width, height } = bitmap;
              bitmap.close();
              result = { blob, width, height, title: titleOf(file) };
              dialog.close();
            } catch (error) { adding = false; status.textContent = error.message; }
          };
        }
        filter();
      } catch (error) { if (mine === turn) status.textContent = error.message; }
    }
    const filter = () => { for (const button of list.children) button.hidden = !button.lastChild.textContent.toLowerCase().includes(search.value.trim().toLowerCase()); };
    search.oninput = filter;
    connect.onclick = () => connection.connect().then(load).catch(error => { status.textContent = error.message; });
    close.onclick = () => dialog.close();
    // A photo just saved in another tab shows up on return.
    const returned = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", returned);
    dialog.onclose = () => { document.removeEventListener("visibilitychange", returned); small.stop(); dialog.remove(); resolve(result); };
    load();
  });
}
