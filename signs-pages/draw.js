// Draws a sign. The app's previews and the screens share this, so they always look the same.
// TVs can have browsers from years ago, so this file, tv.js and sign.css avoid newer features.
window.cmSigns = (function () {
  "use strict";
  function el(tag, name, text) {
    var node = document.createElement(tag);
    if (name) node.className = name;
    if (text) node.textContent = text;
    return node;
  }

  // A sign is laid out as if the shorter side had 1080 pixels, then scaled to the real size.
  function size(width, height) {
    var scale = Math.min(width, height) / 1080;
    return { scale: scale, width: Math.round(width / scale), height: Math.round(height / scale) };
  }

  function menu(sign, tall) {
    var box = el("div", "sign-menu");
    var rows = 0;
    sign.sections.forEach(function (section) {
      var part = el("div", "sign-section" + (section.items.length < 9 ? " sign-together" : ""));
      if (section.name) part.appendChild(el("h2", "", section.name));
      section.items.forEach(function (item) {
        var row = el("div", "sign-item");
        var line = el("p", "sign-line");
        line.appendChild(el("span", "sign-name", item.name));
        if (item.price) line.appendChild(el("span", "sign-price", item.price));
        row.appendChild(line);
        if (item.note) row.appendChild(el("p", "sign-note", item.note));
        part.appendChild(row);
        rows++;
      });
      if (section.name) rows++;
      box.appendChild(part);
    });
    if ((rows > 7 || sign.sections.length > 1) && !tall && !(sign.picture && sign.place === "side")) box.className += " sign-columns";
    return box;
  }

  // Fills `stage` with the sign. picture(id) gives the address of a picture.
  function draw(stage, sign, width, height, picture) {
    var look = sign.look, tall = height > width;
    var shown = sign.picture && picture(sign.picture);
    var node = el("div", "sign kind-" + sign.kind + " sign-font-" + look.font + (tall ? " sign-tall" : ""));
    node.style.width = width + "px";
    node.style.height = height + "px";
    node.style.backgroundColor = look.back;
    node.style.color = look.ink;
    node.style.setProperty("--accent", look.accent);
    if (shown) {
      var image = el("div", "sign-picture");
      image.style.backgroundImage = "url(\"" + shown + "\")";
      node.appendChild(image);
      node.className += " sign-place-" + sign.place;
      if (sign.kind !== "picture" && sign.place === "back") {
        var shade = el("div", "sign-shade");
        shade.style.backgroundColor = look.back;
        node.appendChild(shade);
      }
    }
    var area = el("div", "sign-area"), content = el("div", "sign-content");
    if (sign.title) content.appendChild(el("h1", "", sign.title));
    if (sign.kind === "menu") content.appendChild(menu(sign, tall));
    if (sign.text) content.appendChild(el("p", "sign-text", sign.text));
    area.appendChild(content);
    if (content.childNodes.length) node.appendChild(area);
    if (sign.clock) node.appendChild(el("p", "sign-clock"));
    clocks(node);
    stage.appendChild(node);
    // Long text gets smaller until it fits. A short menu starts bigger, to fill the screen.
    for (var fit = sign.kind === "menu" ? 1.4 : 1; fit > .2; fit -= .03) {
      node.style.setProperty("--fit", fit.toFixed(2));
      if (content.offsetHeight <= area.clientHeight && content.scrollWidth <= area.clientWidth + 1) break;
    }
    return node;
  }

  function clocks(root) {
    var now = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    var found = root.querySelectorAll(".sign-clock");
    for (var index = 0; index < found.length; index++) if (found[index].textContent !== now) found[index].textContent = now;
  }

  // Whether an item of a screen's list shows at this time. A range like 22:00 to 02:00 belongs to the day it starts on.
  function active(item, date) {
    var day = date.getDay(), minutes = date.getHours() * 60 + date.getMinutes();
    function read(time) { return Number(time.slice(0, 2)) * 60 + Number(time.slice(3)); }
    if (item.from && item.to) {
      var from = read(item.from), to = read(item.to);
      if (from < to) { if (minutes < from || minutes >= to) return false; }
      else if (minutes < to) day = (day + 6) % 7;
      else if (minutes < from) return false;
    }
    return !item.days || item.days.indexOf(day) >= 0;
  }

  return { el: el, size: size, draw: draw, clocks: clocks, active: active };
})();
