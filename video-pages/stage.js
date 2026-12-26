// Moving things right on the picture: overlays, text, and a clip that is bigger than the frame.
import { app, byId } from "./ui.js";
import { locate } from "./timeline.js";

const screen = byId("screen"), hold = byId("hold"), corner = byId("corner");
let boxes = [], size = { width: 1, height: 1 };
const chosen = () => boxes.find(box => (box.layer && box.layer.id === app.picked?.layer) || (box.caption && box.caption.id === app.picked?.caption));
export function showBoxes(list, width, height) {
  boxes = list;
  size = { width, height };
  const box = app.player.playing ? null : chosen();
  hold.hidden = !box;
  if (!box) return;
  for (const [name, value] of [["left", box.x / width], ["top", box.y / height], ["width", box.w / width], ["height", box.h / height]]) hold.style[name] = value * 100 + "%";
  corner.hidden = !box.layer;
}
const spot = event => { const box = screen.getBoundingClientRect(); return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }; };
const nearMiddle = value => Math.abs(value - .5) < .012 ? .5 : value;

function follow(node, event, move) {
  let far = false;
  const from = spot(event), moving = next => {
    const now = spot(next);
    if (!far && Math.hypot((now.x - from.x) * screen.clientWidth, (now.y - from.y) * screen.clientHeight) < 4) return;
    far = true;
    move(now.x - from.x, now.y - from.y, now);
    app.paint();
  };
  const finish = () => {
    node.removeEventListener("pointermove", moving);
    node.removeEventListener("pointerup", finish);
    node.removeEventListener("pointercancel", finish);
    if (far) { app.settle(); app.refresh(); }
  };
  node.setPointerCapture(event.pointerId);
  node.addEventListener("pointermove", moving);
  node.addEventListener("pointerup", finish);
  node.addEventListener("pointercancel", finish);
}
screen.addEventListener("pointerdown", event => {
  if (event.button || !app.work || event.target === corner) return;
  event.preventDefault();
  app.player.pause();
  const { x, y } = spot(event), slack = 8 / screen.clientWidth, inside = box => x >= box.x / size.width - slack && x <= (box.x + box.w) / size.width + slack && y >= box.y / size.height - slack && y <= (box.y + box.h) / size.height + slack;
  // What is already chosen can be moved even when something else lies over it.
  const now = chosen(), box = now && inside(now) ? now : boxes.findLast(inside);
  if (box) {
    const item = box.layer || box.caption, kind = box.layer ? "layer" : "caption", from = { x: (box.x + box.w / 2) / size.width, y: (box.y + box.h / 2) / size.height };
    if (box !== now) app.pick(kind, item);
    follow(screen, event, (dx, dy) => app.edit("move " + item.id, () => {
      if (kind === "caption") item.place = "own";
      item.x = nearMiddle(Math.min(1, Math.max(0, from.x + dx)));
      item.y = nearMiddle(Math.min(1, Math.max(0, from.y + dy)));
    }));
    return;
  }
  const { clip } = locate(app.work.clips, app.player.time), from = { x: clip.x, y: clip.y };
  if (app.picked?.clip !== clip.id) { app.picked = { clip: clip.id }; app.refreshPicks("clip"); }
  const { width, height } = clip.source, [wide, tall] = clip.turn % 180 ? [height, width] : [width, height], scale = Math[clip.fit === "cover" ? "max" : "min"](size.width / wide, size.height / tall) * clip.zoom;
  const spare = [Math.abs(wide * scale - size.width) / size.width / 2, Math.abs(tall * scale - size.height) / size.height / 2];
  if (Math.max(...spare) < .01) return;
  follow(screen, event, (dx, dy) => app.edit("move " + clip.id, () => {
    if (spare[0] > .005) clip.x = Math.min(1, Math.max(-1, from.x + dx / spare[0]));
    if (spare[1] > .005) clip.y = Math.min(1, Math.max(-1, from.y + dy / spare[1]));
  }));
});
corner.addEventListener("pointerdown", event => {
  const box = chosen();
  if (event.button || !box?.layer) return;
  event.preventDefault();
  event.stopPropagation();
  const { layer } = box;
  follow(corner, event, (dx, dy, now) => app.edit("size " + layer.id, () => {
    const wide = Math.max(.03, Math.min(2, Math.abs(now.x - layer.x) * 2));
    layer.size = wide;
    if (!layer.source && layer.kind !== "arrow") layer.tall = Math.max(.03, Math.min(2, Math.abs(now.y - layer.y) * 2));
  }));
});
