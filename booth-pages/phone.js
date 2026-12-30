// The page a guest opens from the booth's QR code: their strip, to save, share or play.
import { button, download, dress, el, fileName, picture, post, wait } from "./common.js";
import { layouts, themes } from "./strip.js";

export async function phone(code) {
  const page = document.getElementById("show");
  page.className = "phone";
  const note = el("p", { role: "status", textContent: "Opening your strip…" });
  page.replaceChildren(note);

  let strip;
  // The strip may still be on the iPad, waiting for the internet.
  for (let tries = 0; !strip; tries++) {
    try { strip = await post("strip", { code }); }
    catch (error) {
      if (!error.waiting && !error.retry) { note.textContent = error.message; return; }
      note.textContent = error.waiting ? "Your strip is on its way from the booth. Keep this page open, or come back to it later."
        : error.message;
      await wait(Math.min(3000 + tries * 1000, 30000));
    }
  }
  const theme = themes[strip.theme], layout = layouts[strip.layout];
  dress(page, theme);
  document.title = strip.title;

  let blob;
  while (!blob) {
    try { blob = await picture(code); }
    catch (error) {
      note.textContent = error.message;
      if (!error.retry) return;
      await wait(4000);
    }
  }
  const name = fileName(strip.title) + ".jpg";
  const file = new File([blob], name, { type: "image/jpeg" });
  const image = el("img", { src: URL.createObjectURL(blob), alt: "Your photo strip from " + strip.title, className: "phone-strip" });
  image.style.setProperty("--ratio", layout.width / layout.height);
  await image.decode().catch(() => {});

  // The flipbook plays the strip's photos in one place, there and back.
  const [cell] = layout.cells;
  const flip = el("canvas", { className: "phone-flip", width: cell.width, height: cell.height, role: "img", "aria-label": "Your photos, one after another" });
  const order = layout.cells.length > 3 ? [0, 1, 2, 3, 2, 1] : [0, 1, 2, 1];
  let playing, at = 0;
  const next = () => {
    const from = layout.cells[order[at++ % order.length]];
    flip.getContext("2d").drawImage(image, from.x, from.y, from.width, from.height, 0, 0, flip.width, flip.height);
  };
  const play = button("Play as a flipbook", () => {
    playing = playing ? clearInterval(playing) : setInterval(next, 280);
    if (playing) next();
    (playing ? image : flip).replaceWith(playing ? flip : image);
    play.textContent = playing ? "Show the strip" : "Play as a flipbook";
  });

  const feedback = el("p", { role: "status" });
  const canShare = navigator.canShare?.({ files: [file] });
  const share = canShare && button("Save or share", async () => {
    try { await navigator.share({ files: [file] }); }
    catch (error) { if (error.name !== "AbortError") feedback.textContent = "Sharing didn’t work. Use Download instead."; }
  }, "big");
  const save = button("Download", () => {
    download(blob, name);
    feedback.textContent = "Downloaded. You can also press and hold the picture to save it.";
  }, canShare ? "" : "big");
  page.replaceChildren(el("header", {}, el("h1", { textContent: strip.title })), el("div", { className: "phone-frame" }, image),
    el("div", { className: "phone-actions" }, share, save, layout.cells.length > 1 && play), feedback,
    el("p", { className: "phone-small", textContent: "Save your strip soon. The host has a copy too, and can delete it. Only people with this link can see this page." }));
}
