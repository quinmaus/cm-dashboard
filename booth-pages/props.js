// The stickers guests can add. Each is drawn in a 100 by 100 square around its middle, from
// [color, path] pieces. A piece with a third value is an outline of that width.
const dark = "#1c1c22";
export const props = {
  shades: { title: "Sunglasses", parts: [[dark, "M-48-14h96v8q-2 26-24 26Q6 20 3-2h-6q-3 22-21 22q-22 0-24-26z"], ["#ffffff55", "M-38-8h12l-10 18q-4-8-2-18zM14-8h12L16 10q-4-8-2-18z"]] },
  hearts: { title: "Heart glasses", parts: [["#e8294f", "M-25 24Q-50 6-49-9q2-15 15-14q7 1 9 8q2-7 9-8Q-3-24-1-9Q1 6-25 24M25 24Q0 6 1-9q2-15 15-14q7 1 9 8q2-7 9-8Q47-24 49-9Q50 6 25 24"], ["#ffffff66", "M-40-10q1-7 7-8M10-10q1-7 7-8", 4]] },
  mustache: { title: "Mustache", parts: [["#3a2416", "M0-6q-12-14-26-2Q-36 2-49-6q2 22 26 20Q-6 12 0 2q6 10 23 12q24 2 26-20Q36 2 26-8Q12-20 0-6"]] },
  crown: { title: "Crown", parts: [["#f7b801", "M-42 28L-48-22l24 20L0-34l24 32l24-20l-6 50z"], ["#e8294f", "M0 8a6 6 0 1 0 .1 0"], ["#3a86ff", "M-25 12a5 5 0 1 0 .1 0M25 12a5 5 0 1 0 .1 0"], ["#fff6", "M-41 26h82", 4]] },
  party: { title: "Party hat", parts: [["#9b5de5", "M0-44L32 40q-32 12-64 0z"], ["#ffd23f", "M-9-20L14-8l4 12l-33-14zM-20 10L26 24l5 14L-26 24z"], ["#ff70a6", "M0-50a9 9 0 1 0 .1 0"]] },
  bunny: { title: "Bunny ears", parts: [["#fff", "M-10 42Q-44 0-30-42q22-2 24 80zM10 42Q44 0 30-42q-22-2-24 80z"], ["#ffb3c6", "M-13 26Q-32 0-26-30q12 4 14 56zM13 26Q32 0 26-30q-12 4-14 56z"], ["#0002", "M-10 42Q-44 0-30-42q22-2 24 80M10 42Q44 0 30-42q-22-2-24 80", 2]] },
  dog: { title: "Dog nose", parts: [["#8a5a34", "M-46-46q-10 36 6 48q14-10 16-44zM46-46q10 36-6 48q-14-10-16-44z"], [dark, "M0 4q18 0 16 12q-6 12-16 12t-16-12Q-18 4 0 4"], ["#ff6b81", "M-9 32h18v8q-2 10-9 10t-9-10z"], ["#fff8", "M-8 11q4-3 9-2", 3]] },
  halo: { title: "Halo", parts: [["#ffd23f", "M0-14C28-14 46-7 46 0S28 14 0 14S-46 7-46 0S-28-14 0-14", 9], ["#fff9", "M-34-7Q-18-13 2-13", 3]] },
  flowers: { title: "Flower crown", parts: [["#4f8a5b", "M-48 14Q0-28 48 14", 7], ["#e59aa6", "M-36-10a13 13 0 1 0 .1 0M36-10a13 13 0 1 0 .1 0"], ["#ff70a6", "M0-26a16 16 0 1 0 .1 0"], ["#c9a5d6", "M-18-18a11 11 0 1 0 .1 0M18-18a11 11 0 1 0 .1 0"], ["#ffe08a", "M0-15a5 5 0 1 0 .1 0M-36-1a4 4 0 1 0 .1 0M36-1a4 4 0 1 0 .1 0M-18-11a4 4 0 1 0 .1 0M18-11a4 4 0 1 0 .1 0"]] },
  bow: { title: "Bow tie", parts: [["#d3273e", "M-46-24L-8-6V6l-38 18zM46-24L8-6V6l38 18z"], ["#9c1429", "M-10-11h20v22h-20z"]] },
  lips: { title: "Lips", parts: [["#d3123f", "M-46 0q26-28 38-22q6 3 8 6q2-3 8-6Q20-28 46 0Q20 30 0 28T-46 0"], ["#7d0522", "M-46 0q26-6 46-2q20-4 46 2Q20 8 0 6T-46 0"], ["#fff7", "M-14 17q12 4 24 0", 4]] },
  heart: { title: "Heart", parts: [["#e8294f", "M0 42Q-54 2-46-22q10-24 32-16Q-3-33 0-22q3-11 14-16q22-8 32 16Q54 2 0 42"], ["#fff8", "M-34-14q3-12 13-13", 6]] },
  star: { title: "Star", parts: [["#ffc300", "M0-46l14 30l33 4l-24 23l6 33l-29-16l-29 16l6-33l-24-23l33-4z"], ["#fff8", "M-16-10l10-18", 5]] },
  haha: { title: "Ha ha!", words: "HA HA!", parts: [["#fff", "M-48-30h96v44H-6l-20 22l4-22h-26z"], [dark, "M-48-30h96v44H-6l-20 22l4-22h-26z", 4]] },
  love: { title: "Love it!", words: "LOVE IT", parts: [["#ff70a6", "M-48-30h96v44H26l-4 22L2 14h-50z"], [dark, "M-48-30h96v44H26l-4 22L2 14h-50z", 4]] },
  sparkle: { title: "Sparkles", parts: [["#ffd23f", "M-10-44Q-6-8 30-4Q-6 0-10 36Q-14 0-46-4Q-14-8-10-44"], ["#fff", "M30 6q2 16 18 18q-16 2-18 20q-2-18-18-20Q28 22 30 6M30-46q1 11 14 12q-13 1-14 14q-1-13-13-14q12-1 13-12"]] }
};
const paths = new Map();

function drawProp(paper, { prop, x, y, size, turn }) {
  const { parts, words } = props[prop];
  paper.save();
  paper.translate(x, y);
  paper.rotate(turn);
  paper.scale(size / 100, size / 100);
  paper.lineCap = paper.lineJoin = "round";
  for (const [color, d, line] of parts) {
    if (!paths.has(d)) paths.set(d, new Path2D(d));
    if (line) {
      paper.strokeStyle = color;
      paper.lineWidth = line;
      paper.stroke(paths.get(d));
    } else {
      paper.fillStyle = color;
      paper.fill(paths.get(d));
    }
  }
  if (words) {
    paper.fillStyle = dark;
    paper.font = "900 23px system-ui, sans-serif";
    paper.textAlign = "center";
    paper.textBaseline = "middle";
    paper.fillText(words, 0, -7, 88);
  }
  paper.restore();
}
export function drawItem(paper, item) {
  if (item.prop) return drawProp(paper, item);
  paper.strokeStyle = item.color;
  paper.lineWidth = 11;
  paper.lineCap = paper.lineJoin = "round";
  paper.beginPath();
  item.points.forEach(([x, y]) => paper.lineTo(x, y));
  // A tap makes a dot.
  if (item.points.length === 1) paper.lineTo(item.points[0][0] + .1, item.points[0][1]);
  paper.stroke();
}
