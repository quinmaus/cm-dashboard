// The page: a list of files, what each kind becomes, and the finished files.
import { KINDS, accept, bare, ending, kindOf, typeOf, whyNot } from "./kinds.js";
import { module } from "./script.js";
import { Stopped } from "./sounds.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), root = document.documentElement;
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
const size = bytes => bytes < 1000 ? bytes + " bytes" : bytes < 1e6 ? Math.round(bytes / 1000) + " KB" : bytes < 1e9 ? (bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0) + " MB" : (bytes / 1e9).toFixed(1) + " GB";
const plural = (count, one, many = one + "s") => count.toLocaleString("en-US") + " " + (count === 1 ? one : many);
const phone = matchMedia("(pointer: coarse)").matches, MOST = phone ? 250e6 : 1.5e9;

let files = [], signedIn = false, working = null, webp = true;
const picks = Object.fromEntries(Object.keys(KINDS).map(kind => [kind, { to: KINDS[kind].first, quality: "good", longest: "", together: false, paper: "letter" }]));

// ---- Choosing files ----

function add(chosen) {
  if (!signedIn || working) return;
  const no = [];
  for (const file of chosen) {
    const kind = kindOf(file);
    if (!kind) no.push("“" + file.name + "” can’t be added. " + whyNot(file));
    else if (!file.size) no.push("“" + file.name + "” is empty.");
    else if (file.size > MOST) no.push("“" + file.name + "” is " + size(file.size) + ", which is too big for " + (phone ? "a phone or tablet. Try a computer." : "a browser to change."));
    else files.push({ id: crypto.randomUUID(), file, kind, state: "ready", note: "", made: [] });
  }
  homeStatus.replaceChildren(no.slice(0, 3).join(" ") + (no.length > 3 ? " " + plural(no.length - 3, "other file") + " can’t be added either." : ""));
  homeStatus.toggleAttribute("data-bad", no.length > 0);
  render();
}
byId("chooser").accept = accept;
byId("choose").onclick = () => byId("chooser").click();
byId("chooser").onchange = event => { add([...event.target.files]); event.target.value = ""; };
if (phone) byId("choose-hint").textContent = "You can choose several at once";
const carriesFiles = event => signedIn && !working && [...event.dataTransfer?.types || []].includes("Files");
addEventListener("dragover", event => { if (carriesFiles(event)) { event.preventDefault(); root.toggleAttribute("data-dropping", true); } });
addEventListener("dragleave", event => { if (!event.relatedTarget) root.removeAttribute("data-dropping"); });
addEventListener("drop", event => { root.removeAttribute("data-dropping"); if (carriesFiles(event)) { event.preventDefault(); add([...event.dataTransfer.files]); } });
addEventListener("paste", event => { const pasted = [...event.clipboardData?.files || []]; if (pasted.length) { event.preventDefault(); add(pasted); } });

// ---- The list ----

const same = item => typeOf(item.file) === picks[item.kind].to && !(item.kind === "picture" && picks.picture.longest);
const waiting = () => files.filter(item => item.state === "ready" || item.state === "bad");
// A change of type means the finished files of that kind have to be made again.
function change(kind, values) {
  Object.assign(picks[kind], values);
  for (const item of files) if (item.kind === kind) Object.assign(item, { state: "ready", note: "", made: [] });
  render();
}
function choices(kind) {
  const pick = picks[kind], { to } = pick, more = [];
  const choose = (label, name, options) => more.push(make("label", {}, label, make("select", { onchange: event => change(kind, { [name]: event.target.value }), disabled: Boolean(working) }, ...Object.entries(options).map(([value, text]) => make("option", { value, textContent: text, selected: value === pick[name] })))));
  if (/^(jpg|webp)$/.test(to) || kind === "sound" && /^(mp3|m4a|ogg)$/.test(to) || kind === "pdf" && to !== "txt") choose("Quality", "quality", { best: "Best", good: "Good", small: "Smaller file" });
  if (kind === "picture") choose("Size", "longest", { "": "Same as now", 2560: "Large, 2560 pixels", 1600: "Medium, 1600 pixels", 800: "Small, 800 pixels" });
  if (to === "pdf") choose("Paper", "paper", { letter: "Letter", a4: "A4" });
  if (kind === "picture" && to === "pdf" && files.filter(item => item.kind === kind).length > 1) more.push(make("label", {}, make("input", { type: "checkbox", checked: pick.together, disabled: Boolean(working), onchange: event => change(kind, { together: event.target.checked }) }), "Put them all in one PDF"));
  return make("div", { className: "more" }, ...more);
}
function row(item) {
  const about = make("small", { textContent: item.note || (item.state === "ready" && same(item) ? size(item.file.size) + ". Already " + KINDS[item.kind].to[picks[item.kind].to] + "." : size(item.file.size)) });
  about.toggleAttribute("data-bad", item.state === "bad");
  const actions = make("div", { className: "row-actions" });
  if (item.state === "done" && item.made.length) {
    if (canShare(item)) actions.append(button("Share", () => share(item), { ariaLabel: "Share " + item.file.name }));
    actions.append(button("Download", () => save(item), { className: files.length === 1 ? "primary" : "", ariaLabel: "Download " + (item.made.length > 1 ? item.file.name + ", converted" : item.made[0].name) }));
  }
  if (!working) actions.append(button("×", () => { files = files.filter(other => other !== item); if (picks[item.kind].together) for (const other of files) if (other.kind === item.kind) Object.assign(other, { state: "ready", note: "", made: [] }); render(); }, { className: "remove", ariaLabel: "Remove " + item.file.name, title: "Remove" }));
  const node = make("li", {}, make("div", {}, make("strong", { textContent: item.file.name, title: item.file.name }), about), actions);
  if (item.state === "working") node.append(item.bar = make("progress", { max: 1, ariaLabel: "Converting " + item.file.name }));
  return node;
}
function render() {
  const open = document.activeElement?.dataset?.stay;
  root.toggleAttribute("data-filled", files.length > 0);
  byId("files").hidden = !files.length;
  byId("choose").querySelector("strong").textContent = files.length ? "Add more files" : "Choose files";
  byId("choose").disabled = Boolean(working);
  byId("groups").replaceChildren(...Object.entries(KINDS).filter(([kind]) => files.some(item => item.kind === kind)).map(([kind, { title, one, many, to }]) => {
    const items = files.filter(item => item.kind === kind), types = Object.entries(to).filter(([type]) => type !== "webp" || webp);
    return make("section", { className: "card group", ariaLabel: title },
      make("div", { className: "group-top" }, make("h2", { textContent: title }), make("small", { textContent: plural(items.length, one, many) })),
      make("fieldset", { className: "to" }, make("legend", { textContent: "Change to" }), ...types.map(([type, name]) => {
        const input = make("input", { type: "radio", name: "to-" + kind, value: type, checked: picks[kind].to === type, disabled: Boolean(working), onchange: () => change(kind, { to: type }) });
        input.dataset.stay = kind + type;
        return make("label", {}, input, make("span", { textContent: name }));
      })), choices(kind), make("ul", { className: "list" }, ...items.map(row)));
  }));
  if (open) document.querySelector('[data-stay="' + open + '"]')?.focus();
  const left = waiting(), done = files.filter(item => item.made.length), outputs = done.reduce((sum, item) => sum + item.made.length, 0);
  byId("go").hidden = Boolean(working) || !left.length;
  byId("go").textContent = left.length === files.length || !done.length ? "Convert" + (left.length > 1 ? " " + plural(left.length, "file") : "") : "Convert " + plural(left.length, "more file");
  byId("stop").hidden = !working;
  byId("clear").hidden = Boolean(working);
  byId("all").hidden = Boolean(working) || outputs < 2;
  byId("all").classList.toggle("primary", !left.length);
}

// ---- Converting ----

const QUALITY = { picture: { best: .95, good: .85, small: .65 }, sound: { best: 256000, good: 160000, small: 96000 }, dpi: { best: 300, good: 150, small: 96 } };
async function convert(item, signal) {
  const { file, kind } = item, pick = { ...picks[kind] }, name = bare(file.name), type = typeOf(file);
  const progress = share => { if (item.bar && share >= 0) item.bar.value = share; };
  const stopped = () => { if (signal.aborted) throw new Stopped(); };
  const one = blob => [{ name: name + "." + pick.to, blob }];
  if (kind === "picture") {
    const pictures = await import("./pictures.js"), options = { to: pick.to, quality: QUALITY.picture[pick.quality], longest: Number(pick.longest) || 0, paper: pick.paper, title: name };
    if (pick.to === "pdf") return { made: one(await pictures.album([file], { ...options, quality: .92 }, progress)) };
    return { made: one(await pictures.convert(file, options)), note: type === "gif" ? "If the GIF moves, only its first picture is kept." : "" };
  }
  if (kind === "sound") return { made: one(await (await import("./sounds.js")).convert(file, { to: pick.to, bitrate: QUALITY.sound[pick.quality] }, progress, signal)) };
  if (kind === "document") {
    const kindOfText = ["docx", "md", "html"].includes(type) ? type : /html/.test(file.type) ? "html" : "txt";
    if (kindOfText === pick.to) throw new Error("This is already " + { docx: "a Word file", txt: "a text file", html: "a web page" }[pick.to] + ". Choose another type.");
    const { blob, note } = await (await import("./documents.js")).convert(file, kindOfText, pick, name, progress);
    return { made: one(blob), note };
  }
  if (kind === "table") {
    const { files: made, note } = await (await import("./tables.js")).convert(file, /^(csv|tsv)$/.test(type) || /csv/.test(file.type) && !/^(xls|ods)/.test(type), pick, name, progress, signal);
    return { made: made.map(each => ({ name: each.name + "." + pick.to, blob: each.blob })), note };
  }
  const pdfs = await import("./pdfs.js");
  if (pick.to === "txt") return { made: one(new Blob([await pdfs.text(file, progress, stopped)], { type: "text/plain;charset=utf-8" })) };
  const blobs = await pdfs.pages(file, { to: pick.to, quality: QUALITY.picture[pick.quality], dpi: QUALITY.dpi[pick.quality] }, progress, stopped), digits = String(blobs.length).length;
  return { made: blobs.map((blob, at) => ({ name: name + (blobs.length > 1 ? " - page " + String(at + 1).padStart(digits, "0") : "") + "." + pick.to, blob })) };
}
const sentence = error => { const text = String(error?.message || ""); return /^[A-Z“].*[.!]$/.test(text) && !/^[A-Z]\w*Error|undefined|null/.test(text) ? text : "This file couldn’t be converted. It may be damaged, or too big for this device."; };
const summary = item => { const total = item.made.reduce((sum, { blob }) => sum + blob.size, 0); return (item.made.length > 1 ? plural(item.made.length, "file") : item.made[0].name) + ", " + size(total) + "." + (item.about ? " " + item.about : ""); };

byId("go").onclick = async () => {
  if (working) return;
  const control = working = new AbortController(), queue = waiting();
  let done = 0, failed = 0;
  const album = picks.picture.to === "pdf" && picks.picture.together ? queue.filter(item => item.kind === "picture") : [];
  const before = event => event.preventDefault();
  addEventListener("beforeunload", before);
  try {
    for (const [at, item] of queue.entries()) {
      if (control.signal.aborted) break;
      if (item.state === "done") continue;
      const together = album.length > 1 && album.includes(item);
      Object.assign(item, { state: "working", note: "Converting…", made: [], about: "" });
      render();
      byId("progress").textContent = "Converting " + (at + 1) + " of " + queue.length + "…";
      await new Promise(resolve => setTimeout(resolve));
      try {
        if (together) {
          const pictures = await import("./pictures.js"), title = bare(item.file.name) + " and " + (album.length - 1) + " more";
          const blob = await pictures.album(album.map(each => each.file), { quality: .92, longest: Number(picks.picture.longest) || 0, paper: picks.picture.paper, title }, share => { item.bar.value = share; });
          for (const each of album) Object.assign(each, { state: "done", note: "In the PDF with the first picture.", made: [] });
          Object.assign(item, { made: [{ name: title + ".pdf", blob }], about: plural(album.length, "page") + "." });
          done += album.length - 1;
        } else {
          const { made, note } = await convert(item, control.signal);
          Object.assign(item, { state: "done", made, about: note || "" });
        }
        item.note = summary(item);
        done++;
      } catch (error) {
        if (error instanceof Stopped || control.signal.aborted) { Object.assign(item, { state: "ready", note: "" }); break; }
        console.warn(error);
        Object.assign(item, { state: "bad", note: sentence(error) });
        if (together) for (const each of album) if (each !== item) Object.assign(each, { state: "bad", note: "Not converted, because one of the pictures couldn’t be opened." });
        failed++;
      }
    }
  } finally {
    removeEventListener("beforeunload", before);
    working = null;
    render();
    byId("progress").textContent = control.signal.aborted ? "Stopped." : failed ? plural(done, "file") + " converted. " + plural(failed, "file") + " couldn’t be." : "";
    if (!control.signal.aborted && done) (byId("all").hidden ? document.querySelector(".row-actions button:not(.remove)") : byId("all"))?.focus({ preventScroll: true });
  }
};
byId("stop").onclick = () => { working?.abort(); byId("progress").textContent = "Stopping…"; };
byId("clear").onclick = () => { files = []; homeStatus.replaceChildren(); byId("progress").textContent = ""; render(); byId("choose").focus(); };

// ---- Saving ----

function download(blob, name) {
  const url = URL.createObjectURL(blob), link = make("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function zip(made) {
  const { zipSync } = await module("fflate.mjs"), entries = {};
  for (const { name, blob } of made) {
    // Two files can have the same name when they came from different folders.
    let own = name;
    for (let at = 2; Object.hasOwn(entries, own); at++) own = bare(name) + " (" + at + ")." + ending(name);
    entries[own] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }
  return new Blob([zipSync(entries)], { type: "application/zip" });
}
async function saveAll(made, name) {
  try { download(await zip(made), name); }
  catch (error) { console.warn(error); byId("progress").textContent = "The zip couldn’t be made. The files may be too big together, so download them one at a time."; }
}
const save = item => item.made.length > 1 ? saveAll(item.made, bare(item.file.name) + ".zip") : download(item.made[0].blob, item.made[0].name);
byId("all").onclick = () => saveAll(files.flatMap(item => item.made), "Converted files.zip");
const shared = item => item.made.map(({ name, blob }) => new File([blob], name, { type: blob.type.split(";")[0] }));
const canShare = item => phone && item.made.length < 21 && Boolean(navigator.canShare?.({ files: shared(item) }));
async function share(item) { try { await navigator.share({ files: shared(item) }); } catch (error) { if (error.name !== "AbortError") byId("progress").textContent = "It couldn’t be shared. Download it instead."; } }

// ---- Signing in ----

for (const kind of ["picture", "sound"]) cmLayout.follow(kind, value => { if (value in KINDS[kind].to && !files.some(file => file.kind === kind)) { picks[kind].to = value; render(); } }, { opening: true });
cmLayout.follow("paper", value => { for (const pick of Object.values(picks)) pick.paper = value; render(); }, { opening: true });

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("File converter is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  byId("sign-out").hidden = false;
  byId("home").hidden = false;
  signedIn = true;
  webp = await (await import("./pictures.js")).canWebp();
  render();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
