// QR codes. A code for a link or a page holds a short pages.charlesmaus.com/q/ address, so its scans can be
// counted and it can lead somewhere else later. A Wi-Fi code holds the network itself, and never leaves this page.
import { COLORS, safeLink } from "./page.js";
import qrcode from "./qrcode.js";

qrcode.stringToBytes = text => [...new TextEncoder().encode(text)];

// The code as a square of `size` cells, with the empty border that scanners need.
const BORDER = 4;
function cells(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount(), dark = [];
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) dark.push([x + BORDER, y + BORDER]);
  return { size: count + 2 * BORDER, dark };
}
// Always dark on white, because many scanners can't read it the other way around.
function svgOf(text, color) {
  const { size, dark } = cells(text);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="${COLORS[color].light}" d="${dark.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}"/></svg>`;
}
function pngOf(text, color) {
  const { size, dark } = cells(text);
  const scale = Math.ceil(1200 / size), canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = COLORS[color].light;
  for (const [x, y] of dark) context.fillRect(x * scale, y * scale, scale, scale);
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

const quoted = value => value.replace(/[\\;,:"]/g, "\\$&");
export const wifiText = ({ network, password, hidden }) =>
  `WIFI:T:${password ? "WPA" : "nopass"};S:${quoted(network)};${password ? `P:${quoted(password)};` : ""}${hidden ? "H:true;" : ""};`;

export function setUpCodes({ PUBLIC, el, button, api, busy, confirmFirst, friendly, suggestion }) {
  const byId = id => document.getElementById(id);
  const dialog = byId("code"), form = byId("code-form"), feedback = byId("code-status"), picture = byId("code-picture");
  const { kind, name, link, page, network, security, password, hidden, color } = form.elements;
  const addressOf = code => PUBLIC + "/q/" + code.id;
  let codes = [], pages = [], open, shown;
  color.append(...Object.entries(COLORS).map(([id, { title }]) => new Option(title, id)));

  const plural = (count, word) => count.toLocaleString("en-US") + " " + word + (count === 1 ? "" : "s");
  function leadsTo(code) {
    if (!code.site) return "Leads to " + code.link.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const found = pages.find(({ id }) => id === code.site);
    return !found ? "Its page was deleted. Open it to choose where it leads."
      : "Leads to your page “" + found.title + "”" + (found.live && !found.blocked ? "" : ", which isn’t published");
  }
  const scansOf = code => !code.total ? "No scans yet"
    : plural(code.total, "scan") + " · " + code.month.toLocaleString("en-US") + " in the past 30 days · Last one " + friendly(code.last);

  function thumbnail(code) {
    const box = el("div", undefined, "code-thumbnail");
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = svgOf(addressOf(code), code.color);
    return box;
  }
  function draw() {
    byId("codes").replaceChildren(...codes.map(code => {
      const row = el("li"), about = el("div", undefined, "code-about"), words = el("div"), actions = el("div", undefined, "sites-row");
      words.append(button(code.name, () => show(code), "sites-link"), el("p", leadsTo(code)),
        el("p", code.blocked ? "Turned off by the owner of CM Apps" : scansOf(code)));
      about.append(thumbnail(code), words);
      const edit = button("Open", () => show(code)), remove = button("Delete");
      edit.setAttribute("aria-label", "Open " + code.name);
      remove.setAttribute("aria-label", "Delete " + code.name);
      confirmFirst(remove, "Printed copies stop working. Delete?", () => busy(remove, byId("codes-status"), async () => {
        codes = (await api("code-delete", { id: code.id })).codes;
        draw();
      }));
      actions.append(edit, remove);
      row.append(about, actions);
      return row;
    }));
    if (!codes.length) byId("codes").append(el("li", "You haven’t made any QR codes yet. Make one for a link, one of your pages or your Wi-Fi."));
  }

  function drawAll(list) {
    byId("all-code-list").hidden = !list.length;
    byId("all-codes").replaceChildren(...list.map(code => {
      const row = el("li"), words = el("div");
      words.append(el("strong", code.name), el("p", code.email + " · " + plural(code.total, "scan") + (code.blocked ? " · Turned off" : "")), el("p", code.target || "Its page isn’t published"));
      const change = button(code.blocked ? "Allow again" : "Turn off");
      change.setAttribute("aria-label", change.textContent + ": " + code.name);
      const run = () => busy(change, byId("codes-status"), async () => drawAll((await api("all-code-block", { id: code.id, blocked: !code.blocked })).codes));
      if (code.blocked) change.onclick = run;
      else confirmFirst(change, "Click again to turn off", run);
      row.append(words, change);
      return row;
    }));
  }

  // ---- One code ----

  function preview(text) {
    shown = text;
    byId("code-result").hidden = !text;
    if (text) picture.innerHTML = svgOf(text, color.value);
  }
  function update() {
    const wifi = kind.value === "wifi";
    for (const box of form.querySelectorAll("[data-kind]")) {
      box.hidden = !box.dataset.kind.split(" ").includes(kind.value) || box.dataset.secure !== undefined && security.value === "open";
      // A hidden field must not stop the form.
      for (const field of box.querySelectorAll("input, select")) field.disabled = box.hidden;
    }
    byId("code-save").hidden = wifi;
    byId("code-save").textContent = open ? "Save" : "Make QR code";
    byId("code-copy").hidden = wifi;
    const ready = network.value && (security.value === "open" || password.value.length >= 8);
    if (wifi) preview(ready && wifiText({ network: network.value, password: security.value === "open" ? "" : password.value, hidden: hidden.checked }));
    else preview(open && addressOf(open));
    byId("code-address").textContent = wifi ? "Scan it to join " + network.value + "." : open ? addressOf(open).replace("https://", "") : "";
  }
  function show(code, start) {
    open = code;
    form.reset();
    feedback.textContent = "";
    byId("code-heading").textContent = code ? "QR code" : "New QR code";
    // A saved code has no Wi-Fi choice, because Wi-Fi codes aren't saved.
    kind.querySelector('[value="wifi"]').hidden = kind.querySelector('[value="wifi"]').disabled = Boolean(code);
    const choices = start && !pages.some(({ id }) => id === start.id) ? [start, ...pages] : pages;
    page.replaceChildren(new Option("Choose a page", ""), ...choices.map(({ id, title, live }) => new Option(title + (live ? "" : " (not published)"), id)));
    kind.value = code?.site || start ? "page" : "link";
    name.value = code?.name || start?.title || "";
    link.value = code?.link || "";
    page.value = code?.site || start?.id || "";
    if (page.selectedIndex < 0) page.value = "";
    color.value = code?.color || "gray";
    update();
    dialog.showModal();
  }
  form.oninput = update;
  // The Wi-Fi password doesn't stay behind in the closed window.
  dialog.addEventListener("close", () => { form.reset(); picture.replaceChildren(); shown = undefined; });
  form.onsubmit = event => {
    event.preventDefault();
    if (kind.value === "wifi") return;
    busy(byId("code-save"), feedback, async () => {
      const editing = open;
      if (kind.value === "link" && !/^https?:/.test(safeLink(link.value))) throw new Error("Enter a web address, such as example.com/menu.");
      const result = await api("code-save", { id: open?.id, name: name.value, color: color.value,
        ...(kind.value === "link" ? { link: link.value } : { site: page.value }) });
      codes = result.codes;
      draw();
      if (!dialog.open || open !== editing) return;
      open = codes.find(({ id }) => id === result.id);
      byId("code-heading").textContent = "QR code";
      update();
      feedback.textContent = editing ? editing.link === open.link && editing.site === open.site ? "Saved." : "Saved. Copies you already printed lead to the new place too." : "Your QR code is ready. Scan it to try it, then download it.";
      picture.scrollIntoView({ block: "nearest" });
    });
  };
  function download(blob, ending) {
    const anchor = el("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = (suggestion(kind.value === "wifi" ? network.value + " wifi" : name.value) || "code") + "-qr." + ending;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 60000);
  }
  byId("code-png").onclick = async () => download(await pngOf(shown, color.value), "png");
  byId("code-svg").onclick = () => download(new Blob([svgOf(shown, color.value)], { type: "image/svg+xml" }), "svg");
  byId("code-copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      feedback.textContent = "Address copied. Opening it counts as a scan.";
    } catch { feedback.textContent = "Copying isn’t allowed here. Select the address and copy it instead."; }
  };
  byId("new-code").onclick = () => show();

  return {
    // The page list still works when the codes can't be loaded.
    async load(list, owner) {
      pages = list;
      byId("codes-status").textContent = "";
      try {
        codes = (await api("code-list")).codes;
        draw();
        if (owner) drawAll((await api("all-codes")).codes);
      } catch (error) { byId("codes-status").textContent = "Your QR codes couldn’t be loaded. " + error.message; }
    },
    forPage(info) { show(codes.find(code => code.site === info.id), info); }
  };
}
