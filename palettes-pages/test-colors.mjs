// Checks the color math on random palettes. Run node palettes-pages/test-colors.mjs.
import assert from "node:assert/strict";
import { brightness, contrast, hexOf, mainColors, MATCHES, matching, pageColors, readColor, slideColors } from "./colors.js";

assert.deepEqual(["abc", "#AABBCC", " rgb(1, 2, 3) ", "red", "#12", "rgb(300,0,0)", "#1122334"].map(readColor), ["#aabbcc", "#aabbcc", "#010203", "", "", "", ""]);
assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
let seed = 7;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const color = () => hexOf([random() * 256, random() * 256, random() * 256].map(Math.floor));
const enough = (one, other, ratio, about) => assert.ok(contrast(one, other) >= ratio - .001, about + ": " + one + " on " + other);
for (let round = 0; round < 6000; round++) {
  const colors = [...new Set(Array.from({ length: 2 + round % 9 }, color))];
  if (round % 7 === 0) colors[0] = "#ffffff";
  if (round % 11 === 0) colors[1] = "#000000";
  const about = colors.join();
  const [ink, paper, one, two] = slideColors(colors);
  enough(ink, paper, 7, about);
  enough(one, ink, 3, about);
  enough(two, ink, 3, about);
  assert.equal(new Set([ink, paper, one, two]).size, 4, about);
  for (const background of ["light", "tint", "dark"]) {
    const page = pageColors({ colors, main: round % colors.length }, background);
    for (const on of [page.back, page.card]) for (const text of [page.ink, page.muted, page.accent]) enough(text, on, 4.5, background + " " + about);
    enough(page.accent, background === "dark" ? "#15191c" : "#ffffff", 4.5, "button " + about);
  }
  const kind = Object.keys(MATCHES)[round % 4], made = matching(colors[0], kind);
  assert.ok(made.includes(colors[0]) && made.length >= 4 && made.length <= 5, kind + " " + about);
}
// A picture with three plain areas and a little noise gives those three colors, dark to light.
const pixels = [], areas = [["#1d3557", 5000], ["#e63946", 800], ["#f1faee", 4000]];
for (const [area, amount] of areas) for (let index = 0; index < amount; index++) {
  pixels.push(...[1, 3, 5].map(start => parseInt(area.slice(start, start + 2), 16) + Math.round(random() * 4 - 2)), 255);
}
const found = mainColors(pixels, 3);
found.forEach((one, index) => [1, 3, 5].forEach(start =>
  assert.ok(Math.abs(parseInt(one.slice(start, start + 2), 16) - parseInt(areas[index][0].slice(start, start + 2), 16)) < 5, found.join())));
assert.deepEqual(mainColors([...pixels, 0, 255, 0, 0], 3), found, "See-through pixels don't count");
assert.deepEqual([mainColors([], 5), mainColors([9, 9, 9, 255], 5)], [[], ["#090909"]]);
const eight = mainColors(Array.from({ length: 40000 }, (_, index) => index % 4 === 3 ? 255 : Math.floor(random() * 256)), 8);
assert.equal(new Set(eight).size, 8);
assert.deepEqual([...eight].sort((a, b) => brightness(a) - brightness(b)).at(-1), eight.at(-1));
console.log("Passed: color codes, photo colors, matches, and readable slide and page colors.");
