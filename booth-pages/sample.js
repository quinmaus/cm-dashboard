// Drawn people that stand in for guests in the booth maker's preview.
import { drawItem } from "./props.js";

const people = [["#f2c29b", "#4a2c1a", "#3a86ff"], ["#8d5a3b", "#1b1210", "#ff9f1c"], ["#e0a880", "#b5482a", "#2fb380"]];
const backs = ["#cfe3f2", "#f6d9c4", "#d8ecd2", "#e6d8f2"];

function person(paper, x, y, size, [skin, hair, shirt], mood) {
  paper.save();
  paper.translate(x, y);
  paper.scale(size, size);
  paper.lineCap = "round";
  const blob = (color, ...ellipse) => { paper.fillStyle = color; paper.beginPath(); paper.ellipse(...ellipse); paper.fill(); };
  const line = (width, d) => { paper.strokeStyle = "#2a1a14"; paper.lineWidth = width; paper.stroke(new Path2D(d)); };
  blob(shirt, 0, 1.75, 1.15, .9, 0, 0, 7);
  blob(skin, 0, .85, .28, .4, 0, 0, 7);
  blob(hair, 0, -.16, .84, .92, 0, 0, 7);
  blob(skin, 0, .1, .7, .82, 0, 0, 7);
  blob(hair, -.1, -.62, .68, .3, -.25, 0, 7);
  if (mood === 1) line(.07, "M-.4 0q.12-.14.24 0M.16 0q.12-.14.24 0");
  else for (const side of [-1, 1]) blob("#2a1a14", side * .27, 0, mood === 2 ? .11 : .08, mood === 2 ? .14 : .1, 0, 0, 7);
  if (mood === 2) blob("#7d1f2b", 0, .48, .17, .22, 0, 0, 7);
  else if (mood === 3) line(.08, "M-.2.5q.2-.16.4 0");
  else { paper.fillStyle = "#fff"; paper.strokeStyle = "#7d1f2b"; paper.lineWidth = .05; const smile = new Path2D("M-.32.36h.64q-.06.34-.32.34t-.32-.34z"); paper.fill(smile); paper.stroke(smile); }
  paper.restore();
}

export function samplePhotos(count, filter) {
  return Array.from({ length: count }, (_, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 720;
    const paper = canvas.getContext("2d");
    paper.fillStyle = backs[index];
    paper.fillRect(0, 0, 900, 720);
    const lean = [0, 26, -24, 8][index];
    person(paper, 262, 420 + lean, 172, people[index % 3], index);
    person(paper, 640, 400 - lean, 178, people[(index + 1) % 3], (index + 1) % 4);
    if (index === 0) drawItem(paper, { prop: "shades", x: 262, y: 425, size: 210, turn: 0 });
    if (index === 1) drawItem(paper, { prop: "party", x: 640, y: 200, size: 210, turn: .1 });
    if (index === 2) drawItem(paper, { prop: "mustache", x: 640, y: 470, size: 170, turn: 0 });
    if (index === 3) drawItem(paper, { prop: "crown", x: 262, y: 270, size: 230, turn: -.1 });
    filter?.(canvas);
    return canvas;
  });
}
