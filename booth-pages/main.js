// One page for everyone: people who make booths, the booth itself, a guest's strip and the party wall.
const query = new URLSearchParams(location.search);
const kind = ["booth", "strip", "wall"].find(name => query.has(name));
if (!kind) import("./booth.js?v=1");
else {
  const [file, open] = { booth: ["./kiosk.js?v=1", "kiosk"], strip: ["./phone.js?v=1", "phone"], wall: ["./wall.js?v=1", "wall"] }[kind];
  const show = document.getElementById("show");
  show.hidden = false;
  import(file).then(module => module[open](query.get(kind))).catch(() => {
    show.textContent = "Photo booth didn’t load. Check your connection, then reload the page.";
  });
}
