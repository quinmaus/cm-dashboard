// The page for a TV or projector: what's playing, what's next, the top requests and the QR code.
import { button, codePicture, el, follow, linkTo, songName } from "./ui.js?v=1";

export function start(id) {
  const host = document.getElementById("public");
  host.hidden = false;
  const heading = el("h1");
  const now = el("div", { className: "screen-now" });
  const next = el("ol");
  const nextBox = el("section", {}, el("h2", { textContent: "Up next" }), next);
  const top = el("ol");
  const topBox = el("section", {}, el("h2", { textContent: "Top requests" }), top);
  const invite = el("h2"), about = el("p");
  const link = linkTo("event", id);
  const code = codePicture(link);
  const connection = el("p", { className: "screen-offline", role: "status", hidden: true, textContent: "Reconnecting…" });
  const full = button("Full screen", () => document.documentElement.requestFullscreen().catch(() => { full.hidden = true; }), { className: "screen-full" });
  full.hidden = !document.documentElement.requestFullscreen;
  document.addEventListener("fullscreenchange", () => { full.hidden = Boolean(document.fullscreenElement); });
  const opening = el("p", { role: "status", textContent: "Opening the event…" });
  const page = el("div", { className: "screen", hidden: true }, el("div", { className: "screen-main" }, heading, now, el("div", { className: "screen-lists" }, nextBox, topBox)),
    el("aside", {}, invite, code, about), connection, full);
  host.replaceChildren(opening, page);

  function receive({ event, songs }) {
    if (!event) return;
    opening.hidden = true;
    page.hidden = false;
    document.title = event.name + " | Song requests";
    heading.textContent = event.name;
    const playing = songs.find(song => song.status === "playing");
    now.replaceChildren(el("span", { textContent: playing ? "Now playing" : event.open ? "What do you want to hear?" : "Welcome" }), playing ? songName(playing) : "");
    const queue = songs.filter(song => song.status === "next").slice(0, 4), rest = songs.filter(song => song.status === "list").slice(0, 6);
    nextBox.hidden = !queue.length;
    next.replaceChildren(...queue.map(song => el("li", {}, songName(song))));
    topBox.hidden = !rest.length;
    top.replaceChildren(...rest.map(song => el("li", {}, songName(song), el("span", { className: "screen-votes", textContent: "▲ " + song.votes }))));
    invite.textContent = event.open ? "Request a song" : "Requests are paused";
    code.hidden = !event.open;
    about.textContent = event.open ? event.vote ? "Scan with your phone’s camera to ask for a song or vote." : "Scan with your phone’s camera to ask for a song." : "";
  }

  // Keeps the TV from going to sleep, where the browser allows it.
  const awake = () => { if (!document.hidden) navigator.wakeLock?.request("screen").catch(() => {}); };
  document.addEventListener("visibilitychange", awake);
  awake();

  follow(id, { hello: async () => ({ screen: true, phone: cmLayout.phone.matches }), receive,
    offline: down => { connection.hidden = !down; },
    ended(error) { page.hidden = true; opening.hidden = false; opening.textContent = error.message; } });
}
