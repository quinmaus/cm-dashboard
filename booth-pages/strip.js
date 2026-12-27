// Draws photo strips. Keep the theme, layout and filter names the same as in booth/model.js.

// Each strip shape, with the place of every photo. The caption goes below the last photo.
const cells = (count, width, height, columns = 1) => Array.from({ length: count }, (_, index) => ({
  x: 48 + index % columns * (width + 24), y: 48 + Math.floor(index / columns) * (height + 24), width, height }));
export const layouts = {
  four: { title: "Classic strip", about: "4 photos", width: 800, height: 2400, cells: cells(4, 704, 508) },
  three: { title: "Big three", about: "3 photos", width: 800, height: 2400, cells: cells(3, 704, 670) },
  grid: { title: "Square of four", about: "4 photos", width: 1200, height: 1800, cells: cells(4, 540, 700, 2) },
  postcard: { title: "Postcard", about: "1 big photo", width: 1800, height: 1200, cells: cells(1, 1704, 900) }
};

// Colors are changed with one matrix, worked out from the same steps as the CSS filter on the live
// picture. Safari can't use CSS filters on a canvas.
const gray = [.2126, .7152, .0722];
const blend = (amount, target) => [0, 1, 2].map(row => [0, 1, 2].map(column => (row === column ? 1 - amount : 0) + amount * target[row][column]).concat(0));
const steps = {
  grayscale: amount => blend(amount, [gray, gray, gray]),
  saturate: amount => blend(1 - amount, [gray, gray, gray]),
  sepia: amount => blend(amount, [[.393, .769, .189], [.349, .686, .168], [.272, .534, .131]]),
  brightness: amount => [[amount, 0, 0, 0], [0, amount, 0, 0], [0, 0, amount, 0]],
  contrast: amount => [[amount, 0, 0, .5 - amount / 2], [0, amount, 0, .5 - amount / 2], [0, 0, amount, .5 - amount / 2]],
  "hue-rotate": degrees => {
    const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180);
    return [[.213 + cos * .787 - sin * .213, .715 - cos * .715 - sin * .715, .072 - cos * .072 + sin * .928, 0],
      [.213 - cos * .213 + sin * .143, .715 + cos * .285 + sin * .14, .072 - cos * .072 - sin * .283, 0],
      [.213 - cos * .213 - sin * .787, .715 - cos * .715 + sin * .715, .072 + cos * .928 + sin * .072, 0]];
  }
};
export const filters = {
  none: { title: "Natural", steps: [] },
  mono: { title: "Black & white", steps: [["grayscale", 1], ["contrast", 1.1]] },
  noir: { title: "Noir", steps: [["grayscale", 1], ["contrast", 1.6], ["brightness", .92]] },
  vintage: { title: "Vintage", steps: [["sepia", .6], ["contrast", .92], ["brightness", 1.06]] },
  sunset: { title: "Sunset", steps: [["sepia", .35], ["saturate", 1.8], ["hue-rotate", -14]] },
  frost: { title: "Frost", steps: [["saturate", .7], ["hue-rotate", 18], ["brightness", 1.1]] },
  candy: { title: "Candy", steps: [["saturate", 1.9], ["brightness", 1.08], ["contrast", 1.05]] }
};
export const cssFilter = name => filters[name].steps.map(([step, amount]) => step + "(" + amount + (step === "hue-rotate" ? "deg" : "") + ")").join(" ") || "none";

export function applyFilter(canvas, name) {
  if (!filters[name].steps.length) return;
  const matrix = filters[name].steps.map(([step, amount]) => steps[step](amount)).reduce((before, next) => next.map(row =>
    [0, 1, 2, 3].map(column => row[0] * before[0][column] + row[1] * before[1][column] + row[2] * before[2][column] + (column === 3 ? row[3] : 0))));
  const [[a, b, c, d], [e, f, g, h], [i, j, k, l]] = matrix.map(([red, green, blue, add]) => [red, green, blue, add * 255]);
  const paper = canvas.getContext("2d");
  const image = paper.getImageData(0, 0, canvas.width, canvas.height), { data } = image;
  for (let at = 0; at < data.length; at += 4) {
    const red = data[at], green = data[at + 1], blue = data[at + 2];
    data[at] = a * red + b * green + c * blue + d;
    data[at + 1] = e * red + f * green + g * blue + h;
    data[at + 2] = i * red + j * green + k * blue + l;
  }
  paper.putImageData(image, 0, 0);
}

// The same "random" places every time, so a strip doesn't change between drawing it and saving it.
function dice(seed = 7) {
  return (low = 0, high = 1) => {
    seed = (seed * 16807) % 2147483647;
    return low + seed / 2147483647 * (high - low);
  };
}
function shape(paper, x, y, turn, size, draw) {
  paper.save();
  paper.translate(x, y);
  paper.rotate(turn);
  paper.scale(size, size);
  paper.beginPath();
  draw(paper);
  paper.restore();
}
export function star(paper, points, inner) {
  for (let index = 0; index < points * 2; index++) {
    const reach = index % 2 ? inner : 1, angle = index * Math.PI / points - Math.PI / 2;
    paper.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
  }
  paper.closePath();
}
function shade(paper, width, height, ...colors) {
  const fill = paper.createLinearGradient(0, 0, width * .3, height);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  paper.fillStyle = fill;
  paper.fillRect(0, 0, width, height);
}
const sprig = (paper, x, y, turn, size, color) => shape(paper, x, y, turn, size, () => {
  paper.strokeStyle = paper.fillStyle = color;
  paper.lineWidth = .05;
  paper.moveTo(0, 0);
  paper.quadraticCurveTo(.15, -1, 0, -2);
  paper.stroke();
  for (let leaf = 0; leaf < 7; leaf++) {
    paper.beginPath();
    paper.ellipse((leaf % 2 ? .26 : -.2), -.3 - leaf * .27, .27, .12, leaf % 2 ? -.6 : .6, 0, 7);
    paper.fill();
  }
});
const flower = (paper, x, y, size, color) => shape(paper, x, y, .3, size, () => {
  paper.fillStyle = color;
  for (let petal = 0; petal < 6; petal++) {
    paper.beginPath();
    paper.ellipse(Math.cos(petal * 1.047) * .55, Math.sin(petal * 1.047) * .55, .5, .3, petal * 1.047, 0, 7);
    paper.fill();
  }
  paper.beginPath();
  paper.fillStyle = "#f4c95d";
  paper.arc(0, 0, .32, 0, 7);
  paper.fill();
});
const flake = (paper, x, y, size) => shape(paper, x, y, size, size, () => {
  paper.strokeStyle = "#ffffffcc";
  paper.lineWidth = .12;
  paper.lineCap = "round";
  for (let arm = 0; arm < 6; arm++) {
    paper.rotate(Math.PI / 3);
    paper.moveTo(0, 0);
    paper.lineTo(0, 1);
    paper.moveTo(-.3, .85);
    paper.lineTo(0, .55);
    paper.lineTo(.3, .85);
  }
  paper.stroke();
});

const script = '"Snell Roundhand", "Segoe Script", "Brush Script MT", "URW Chancery L", cursive';
const poster = 'Impact, "Haettenschweiler", "Arial Narrow Bold", "Anton", sans-serif';
const rounded = 'ui-rounded, "Arial Rounded MT Bold", "Hiragino Maru Gothic ProN", Quicksand, Nunito, system-ui, sans-serif';
const typed = '"American Typewriter", "Courier New", monospace';
const serif = 'Didot, "Bodoni MT", "Playfair Display", Georgia, serif';

// "under" draws the paper, and "over" goes on top of the photos. "stage" colors the iPad, phone and wall pages.
// Its sizes are in cqw, so they fit the screen there and the small covers in the list of booths.
export const themes = {
  classic: { title: "Classic", ink: "#8e1f2b", font: serif, round: 6,
    stage: { back: "repeating-linear-gradient(90deg, #6d0f1c 0 3.5cqw, #8f1a2a 5.2cqw, #a92335 6cqw, #7b1321 8cqw)", solid: "#7b1321", ink: "#fff6e3", button: "#f3cd74", text: "#4a0a13" },
    under(paper, width, height) {
      paper.fillStyle = "#f8f1e1";
      paper.fillRect(0, 0, width, height);
      paper.strokeStyle = "#8e1f2b";
      paper.lineWidth = 5;
      paper.strokeRect(18, 18, width - 36, height - 36);
      paper.lineWidth = 2;
      paper.strokeRect(28, 28, width - 56, height - 56);
    } },
  disco: { title: "Disco", ink: "#ffe3ff", font: rounded, glow: "#ff4fd8", round: 26, edge: ["#ff6fe0", 5],
    stage: { back: "radial-gradient(circle at 18% 22%, #ff4fd866, #0000 32%), radial-gradient(circle at 82% 30%, #2ee6ff55, #0000 34%), radial-gradient(circle at 55% 85%, #ffd23f44, #0000 36%), #190a35", solid: "#190a35", ink: "#ffffff", button: "#ff6fe0", text: "#2a0830" },
    under(paper, width, height) {
      shade(paper, width, height, "#1c0b3b", "#5b1a8f", "#1b1464");
      const roll = dice(21), colors = ["#ff6fe0", "#2ee6ff", "#ffd23f", "#ffffff"];
      for (let dot = 0; dot < width * height / 9000; dot++) {
        paper.globalAlpha = roll(.15, .7);
        paper.fillStyle = colors[dot % 4];
        shape(paper, roll(0, width), roll(0, height), .4, roll(3, 11), () => { paper.rect(-1, -.8, 2, 1.6); paper.fill(); });
      }
      paper.globalAlpha = 1;
    } },
  birthday: { title: "Birthday", side: 330, ink: "#d63447", font: rounded, round: 22,
    stage: { back: "radial-gradient(circle at 12% 18%, #ffd23f 0 1.6cqw, #0000 1.7cqw), radial-gradient(circle at 86% 16%, #ff70a6 0 2.2cqw, #0000 2.3cqw), radial-gradient(circle at 9% 82%, #3a86ff 0 2cqw, #0000 2.1cqw), radial-gradient(circle at 90% 80%, #2fb380 0 1.4cqw, #0000 1.5cqw), linear-gradient(160deg, #ffe3ec, #fff0c9)", solid: "#ffe9d9", ink: "#5a1a35", button: "#d63447", text: "#ffffff" },
    under(paper, width, height) {
      paper.fillStyle = "#fff3d3";
      paper.fillRect(0, 0, width, height);
      const roll = dice(5), colors = ["#e8505b", "#f9a826", "#2fb380", "#3a86ff", "#9b5de5", "#ff70a6"];
      for (let piece = 0; piece < width * height / 5200; piece++) {
        paper.fillStyle = colors[piece % 6];
        shape(paper, roll(0, width), roll(0, height), roll(0, 6), roll(6, 12), () => {
          if (piece % 3) paper.rect(-1, -.45, 2, .9);
          else paper.arc(0, 0, .7, 0, 7);
          paper.fill();
        });
      }
    },
    over(paper, width, height, { cells }) {
      // A clear patch keeps the caption easy to read, with balloons on each side.
      const top = cells.at(-1).y + cells.at(-1).height + 22;
      paper.fillStyle = "#fff3d3ee";
      paper.beginPath();
      paper.roundRect(48, top, width - 96, height - top - 24, 40);
      paper.fill();
      for (const [x, color] of [[84, "#3a86ff"], [128, "#ff70a6"], [width - 128, "#2fb380"], [width - 84, "#f9a826"]]) {
        const y = height - 130 - (x % 88 ? 34 : 0);
        paper.strokeStyle = "#8a7a66";
        paper.lineWidth = 2;
        paper.beginPath();
        paper.moveTo(x, y + 36);
        paper.quadraticCurveTo(x + 12, y + 66, x, height - 34);
        paper.stroke();
        paper.fillStyle = color;
        paper.beginPath();
        paper.ellipse(x, y, 28, 36, 0, 0, 7);
        paper.fill();
        paper.fillStyle = "#ffffff88";
        paper.beginPath();
        paper.ellipse(x - 9, y - 13, 6, 10, .5, 0, 7);
        paper.fill();
      }
    } },
  garden: { title: "Garden", side: 300, ink: "#2f5d3a", font: script, round: 90,
    stage: { back: "radial-gradient(circle at 0 100%, #a9c9a0 0 18cqw, #0000 18.1cqw), radial-gradient(circle at 100% 0, #f0c9cf 0 14cqw, #0000 14.1cqw), radial-gradient(circle at 100% 100%, #cfe0c3 0 24cqw, #0000 24.1cqw), #f3f6ea", solid: "#f3f6ea", ink: "#23462c", button: "#2f5d3a", text: "#ffffff" },
    under(paper, width, height) {
      paper.fillStyle = "#f5f6ec";
      paper.fillRect(0, 0, width, height);
    },
    over(paper, width, height, { cells }) {
      const base = height - 14;
      for (const [side, turn] of [[34, .45], [width - 34, -.45]]) {
        for (const [lean, size, color] of [[-.55, 92, "#8fb58a"], [.35, 100, "#4f8a5b"], [0, 118, "#6fa273"]]) sprig(paper, side, base, turn + lean, size, color);
      }
      sprig(paper, 20, 96, 2.2, 62, "#6fa273");
      sprig(paper, width - 20, 96, -2.2, 62, "#6fa273");
      for (const [x, y, size, color] of [[52, base - 40, 34, "#e59aa6"], [width - 58, base - 34, 38, "#e59aa6"], [118, base - 12, 24, "#f3c6b5"],
        [width - 124, base - 10, 22, "#c9a5d6"], [44, 44, 30, "#c9a5d6"], [width - 44, 44, 30, "#e59aa6"]]) flower(paper, x, y, size, color);
      for (const cell of cells.slice(1)) if (cell.x === 48) flower(paper, 44, cell.y - 12, 20, "#f3c6b5");
    } },
  film: { title: "Film", ink: "#f5b942", font: typed, round: 14,
    stage: { back: "repeating-linear-gradient(180deg, #0000 0 2.2cqw, #f4ead2 2.2cqw 4.4cqw, #0000 4.4cqw 6cqw) left/2.4cqw 100% no-repeat, repeating-linear-gradient(180deg, #0000 0 2.2cqw, #f4ead2 2.2cqw 4.4cqw, #0000 4.4cqw 6cqw) right/2.4cqw 100% no-repeat, #15120f", solid: "#15120f", ink: "#fbeecb", button: "#f5b942", text: "#2a1c02" },
    under(paper, width, height) {
      paper.fillStyle = "#16130f";
      paper.fillRect(0, 0, width, height);
      paper.fillStyle = "#f4ead2";
      for (let y = 22; y < height - 20; y += 52) for (const x of [11, width - 37]) {
        paper.beginPath();
        paper.roundRect(x, y, 26, 32, 7);
        paper.fill();
      }
    } },
  comic: { title: "Comic", side: 190, ink: "#111111", font: poster, round: 0, edge: ["#111111", 12],
    stage: { back: "radial-gradient(#ff5a36 22%, #0000 24%) 0 0/2.2cqw 2.2cqw, #ffd60a", solid: "#ffd60a", ink: "#111111", button: "#e4002b", text: "#ffffff" },
    under(paper, width, height) {
      paper.fillStyle = "#ffd60a";
      paper.fillRect(0, 0, width, height);
      paper.fillStyle = "#ff7a2f";
      for (let y = 0, row = 0; y < height; y += 17, row++) for (let x = row % 2 * 10; x < width + 10; x += 20) {
        paper.beginPath();
        paper.arc(x, y, 2 + 6 * y / height, 0, 7);
        paper.fill();
      }
    },
    over(paper, width, height, { cells }) {
      const words = ["POW!", "WOW!", "ZAP!", "BAM!"], colors = ["#e4002b", "#1d6fe0", "#7b2ff7", "#0b9a5b"];
      cells.forEach((cell, index) => {
        const right = index % 2 === 0;
        const x = right ? cell.x + cell.width - 66 : cell.x + 66, y = cell.y + cell.height - 40;
        shape(paper, x, y, right ? -.16 : .16, 104, () => {
          star(paper, 13, .72);
          paper.fillStyle = colors[index];
          paper.strokeStyle = "#111";
          paper.lineWidth = .08;
          paper.fill();
          paper.stroke();
          paper.scale(.01, .01);
          paper.font = "54px " + poster;
          paper.textAlign = "center";
          paper.textBaseline = "middle";
          paper.lineWidth = 10;
          paper.lineJoin = "round";
          paper.strokeText(words[index], 0, 2);
          paper.fillStyle = "#fff";
          paper.fillText(words[index], 0, 2);
        });
      });
      const top = cells.at(-1).y + cells.at(-1).height + 78;
      paper.fillStyle = "#fff";
      paper.strokeStyle = "#111";
      paper.lineWidth = 9;
      paper.fillRect(70, top, width - 140, height - top - 36);
      paper.strokeRect(70, top, width - 140, height - top - 36);
    }, footer: 78 },
  space: { title: "Space", side: 290, ink: "#e8ebff", font: rounded, round: 30,
    stage: { back: "radial-gradient(circle at 88% 86%, #f2a65a 0 9cqw, #c9713b 11cqw, #0000 11.2cqw), radial-gradient(circle at 10% 16%, #7c83ff 0 4cqw, #0000 4.1cqw), radial-gradient(#ffffffcc 1px, #0000 1.6px) 0 0/7cqw 5cqw, radial-gradient(#ffffff88 1px, #0000 1.4px) 2cqw 3cqw/5cqw 8cqw, linear-gradient(#0b1030, #26195c)", solid: "#0f1236", ink: "#ffffff", button: "#9fe870", text: "#10240a" },
    under(paper, width, height) {
      shade(paper, width, height, "#0b1030", "#1c1a52", "#3b1f63");
      const roll = dice(33);
      for (let dot = 0; dot < width * height / 5500; dot++) {
        paper.globalAlpha = roll(.3, 1);
        paper.fillStyle = "#fff";
        shape(paper, roll(0, width), roll(0, height), 0, roll(1, 3.4), () => { paper.arc(0, 0, 1, 0, 7); paper.fill(); });
      }
      paper.globalAlpha = 1;
    },
    over(paper, width, height) {
      shape(paper, width - 60, height - 58, -.35, 62, () => {
        paper.fillStyle = "#f2a65a";
        paper.arc(0, 0, 1, 0, 7);
        paper.fill();
        paper.strokeStyle = "#ffe0b5";
        paper.lineWidth = .16;
        paper.beginPath();
        paper.ellipse(0, 0, 1.65, .42, 0, -.35, Math.PI + .35);
        paper.stroke();
      });
      shape(paper, 74, height - 74, .6, 38, () => {
        paper.fillStyle = "#e8ebff";
        paper.moveTo(0, -1.6);
        paper.quadraticCurveTo(.8, -.7, .5, .8);
        paper.lineTo(-.5, .8);
        paper.quadraticCurveTo(-.8, -.7, 0, -1.6);
        paper.fill();
        paper.beginPath();
        paper.fillStyle = "#ff5d73";
        for (const side of [-1, 1]) { paper.moveTo(side * .5, .1); paper.lineTo(side, 1); paper.lineTo(side * .45, .8); }
        paper.fill();
        paper.beginPath();
        paper.fillStyle = "#4cc9f0";
        paper.arc(0, -.35, .26, 0, 7);
        paper.fill();
        paper.beginPath();
        paper.fillStyle = "#ffd23f";
        paper.moveTo(-.32, .85); paper.lineTo(0, 1.75); paper.lineTo(.32, .85);
        paper.fill();
      });
    } },
  winter: { title: "Winter", ink: "#ffffff", font: script, round: 22,
    stage: { back: "radial-gradient(ellipse at 20% 108%, #fff 0 24cqw, #0000 24.2cqw), radial-gradient(ellipse at 78% 112%, #eaf6ff 0 30cqw, #0000 30.2cqw), radial-gradient(#ffffffaa 2px, #0000 2.6px) 0 0/6cqw 6cqw, linear-gradient(#0f2f55, #3f86ad)", solid: "#143a63", ink: "#ffffff", button: "#d9343f", text: "#ffffff" },
    under(paper, width, height) {
      shade(paper, width, height, "#0f2f55", "#1f5a86", "#3f86ad");
      const roll = dice(11);
      for (let dot = 0; dot < width * height / 14000; dot++) flake(paper, roll(0, width), roll(0, height), roll(7, 20));
    },
    over(paper, width, height, { cells }) {
      // Snow settles along the top of each photo.
      paper.fillStyle = "#fff";
      const roll = dice(3);
      for (const cell of cells) {
        paper.beginPath();
        paper.moveTo(cell.x - 6, cell.y + 10);
        for (let x = cell.x; x < cell.x + cell.width; x += 44) paper.quadraticCurveTo(x + 22, cell.y + roll(16, 46), Math.min(x + 44, cell.x + cell.width + 6), cell.y + 10);
        paper.lineTo(cell.x + cell.width + 4, cell.y - 8);
        paper.quadraticCurveTo(cell.x + cell.width / 2, cell.y - 20, cell.x - 4, cell.y - 8);
        paper.fill();
      }
    } }
};

// Fits a photo to a place on the strip, cutting off what doesn't fit.
export function cover(source, width, height) {
  const across = source.videoWidth || source.width, down = source.videoHeight || source.height;
  const scale = Math.max(width / across, height / down);
  return [(across - width / scale) / 2, (down - height / scale) / 2, width / scale, height / scale];
}

function words(paper, text, font, size, width, x, y) {
  do paper.font = size + "px " + font; while (paper.measureText(text).width > width && --size > 14);
  paper.fillText(text, x, y);
  return size;
}

// Draws the whole strip. "photos" holds a canvas or image for each place, or nothing for an empty one.
export function drawStrip(canvas, { theme: name, layout: shapeName, title, caption }, photos) {
  const theme = themes[name], layout = layouts[shapeName], { width, height } = layout;
  canvas.width = width;
  canvas.height = height;
  const paper = canvas.getContext("2d");
  theme.under(paper, width, height);
  layout.cells.forEach((cell, index) => {
    paper.save();
    paper.beginPath();
    paper.roundRect(cell.x, cell.y, cell.width, cell.height, theme.round);
    paper.save();
    paper.clip();
    paper.fillStyle = "#8886";
    paper.fillRect(cell.x, cell.y, cell.width, cell.height);
    if (photos[index]) paper.drawImage(photos[index], ...cover(photos[index], cell.width, cell.height), cell.x, cell.y, cell.width, cell.height);
    paper.restore();
    if (theme.edge) {
      [paper.strokeStyle, paper.lineWidth] = theme.edge;
      if (theme.glow) { paper.shadowColor = theme.glow; paper.shadowBlur = 24; }
      paper.stroke();
    }
    paper.restore();
  });
  theme.over?.(paper, width, height, layout);
  const last = layout.cells.at(-1), top = last.y + last.height + (theme.footer || 0), room = height - top - 20;
  paper.save();
  paper.fillStyle = theme.ink;
  paper.textAlign = "center";
  paper.textBaseline = "middle";
  if (theme.glow) { paper.shadowColor = theme.glow; paper.shadowBlur = 18; }
  const wide = width - (theme.side || 150), big = Math.min(room * (caption ? .42 : .5), 110);
  words(paper, title, theme.font, Math.round(big), wide, width / 2, top + room * (caption ? .4 : .52));
  if (caption) words(paper, caption, theme.font, Math.round(Math.min(big * .5, 46)), wide, width / 2, top + room * .76);
  paper.restore();
}
