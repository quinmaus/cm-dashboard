// One page for everyone: people who make albums, their guests and the big screen.
const query = new URLSearchParams(location.search);
const kind = ["album", "screen"].find(name => query.has(name));
if (!kind) import("./albums.js?v=1");
else {
  const [file, open] = { album: ["./guest.js?v=1", "guest"], screen: ["./screen.js?v=1", "screen"] }[kind];
  const show = document.getElementById("show");
  show.hidden = false;
  import(file).then(module => module[open](query.get(kind))).catch(() => {
    show.textContent = "Shared album didn’t load. Check your connection, then reload the page.";
  });
}
