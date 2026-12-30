// The page guests open from the QR code. It needs no account.
import { button, el, follow, plural, post, redraw, showDesign, songName, work } from "./ui.js?v=1";

const states = { new: "Waiting for the DJ", list: "On the list", next: "Coming up", playing: "Playing now", played: "Played", declined: "Not this time" };
const plain = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function start(id) {
  const host = document.getElementById("public");
  const storageKey = "cm-songs.guest." + id;
  let key;
  try { key = localStorage.getItem(storageKey); } catch { /* This browser won't remember the guest. */ }
  key ||= crypto.randomUUID();
  const remember = () => { try { localStorage.setItem(storageKey, key); } catch { /* It still works until the page closes. */ } };
  host.hidden = false;
  showDesign();

  const heading = el("h1");
  const message = el("p", { className: "guest-message" });
  const connection = el("p", { className: "guest-offline", role: "status", hidden: true, textContent: "Reconnecting…" });
  const now = el("div", { className: "guest-now", hidden: true });
  const feedback = el("p", { className: "guest-feedback", role: "status" });
  const title = el("input", { name: "title", maxLength: 100, required: true, autocomplete: "off" });
  const artist = el("input", { name: "artist", maxLength: 100, autocomplete: "off" });
  const name = el("input", { name: "name", maxLength: 40, autocomplete: "given-name" });
  const note = el("input", { name: "note", maxLength: 140, autocomplete: "off", placeholder: "Happy birthday, Sam!" });
  const nameText = el("span");
  const nameRow = el("label", {}, nameText, name);
  const noteRow = el("label", {}, "Note for the DJ (optional)", note);
  const privacy = el("p", { className: "guest-help" });
  const matches = el("ul", { className: "songs-list guest-matches", hidden: true, ariaLabel: "Already on the list" });
  const submit = el("button", { type: "submit", className: "primary", textContent: "Send request" });
  const form = el("form", { className: "guest-form" }, el("label", {}, "Song", title), matches,
    el("label", {}, "Artist (if you know it)", artist), nameRow, noteRow, privacy, submit);
  const paused = el("p", { className: "guest-paused", textContent: "Requests are paused right now. This page opens up again by itself." });
  const mine = el("ul", { className: "songs-list" });
  const mineCard = el("section", { className: "card", hidden: true, ariaLabel: "Your requests" }, el("h2", { textContent: "Your requests" }), mine);
  const next = el("ol", { className: "songs-list" });
  const nextCard = el("section", { className: "card", hidden: true, ariaLabel: "Up next" }, el("h2", { textContent: "Up next" }), next);
  const list = el("ul", { className: "songs-list" });
  const listCard = el("section", { className: "card", ariaLabel: "Requests" }, el("h2", { textContent: "Vote for a song" }), list);
  const played = el("ul", { className: "songs-list" });
  const playedCard = el("details", { className: "card", hidden: true }, el("summary", { textContent: "Played" }), played);
  const page = el("div", { hidden: true }, now, el("section", { className: "card", ariaLabel: "Request a song" }, el("h2", { textContent: "Request a song" }), form, paused, feedback),
    mineCard, nextCard, listCard, playedCard);
  const opening = el("p", { role: "status", textContent: "Opening the event…" });
  host.replaceChildren(opening, el("header", { className: "guest-heading" }, heading, message), connection, page,
    el("p", { className: "guest-help guest-foot" }, "Made with ", el("a", { href: "https://login.charlesmaus.com/", textContent: "CM Apps" }), "."));

  let view, you = { votes: [], asked: [], name: "", blocked: false };

  // The heart button for a song on the list. The count includes this guest's own vote.
  function voteButton(song, where) {
    const on = you.votes.includes(song.id);
    const control = button("", () => work(control, feedback, () => vote(song.id, !on)), { className: "vote", ariaPressed: String(on),
      disabled: !view.event.open || you.blocked, ariaLabel: (on ? "Take back your vote for " : "Vote for ") + song.title + ", " + plural(song.votes, "vote") });
    control.dataset.key = where + song.id;
    control.append(el("span", { ariaHidden: "true", textContent: "▲" }), el("span", { textContent: song.votes }));
    return control;
  }
  async function vote(song, on) {
    remember();
    const result = await post("guest-vote", { id, key, song, on });
    receive(result);
    return result.said;
  }

  function drawMatches() {
    const typed = plain(title.value);
    const found = typed.length < 2 || !view ? [] : view.songs.filter(song => song.status === "list" && plain(song.title + " " + song.artist).includes(typed)).slice(0, 3);
    matches.hidden = !found.length;
    redraw(matches, found.map(song => el("li", {}, songName(song), voteButton(song, "match"))));
  }
  title.oninput = drawMatches;

  function draw() {
    if (!view) return;
    const { event, songs } = view;
    document.title = event.name + " | Song requests";
    heading.textContent = event.name;
    message.textContent = event.message;
    message.hidden = !event.message;
    opening.hidden = true;
    page.hidden = false;
    const playing = songs.find(song => song.status === "playing");
    now.hidden = !playing;
    if (playing) now.replaceChildren(el("span", { textContent: "Now playing" }), songName(playing));
    form.hidden = !event.open || you.blocked;
    paused.hidden = event.open;
    if (you.blocked && event.open) feedback.textContent = "The DJ isn’t taking requests from this device.";
    nameRow.hidden = event.names === "off";
    name.required = event.names === "required";
    name.disabled = nameRow.hidden;
    nameText.textContent = event.names === "required" ? "Your name" : "Your name (optional)";
    noteRow.hidden = !event.notes;
    const seen = [!nameRow.hidden && "name", event.notes && "note"].filter(Boolean).join(" and ");
    privacy.textContent = [seen && "Only the DJ sees your " + seen + ".",
      event.limit && "You can have " + plural(event.limit, "song") + " waiting at a time."].filter(Boolean).join(" ");
    mineCard.hidden = !you.asked.length;
    redraw(mine, you.asked.map(song => {
      const row = el("li", {}, songName(song), el("span", { className: "songs-badge" + (["next", "playing"].includes(song.status) ? " on" : ""), textContent: states[song.status] }));
      if (["new", "list"].includes(song.status) && event.open && !you.blocked) {
        const back = button("Take back", () => work(back, feedback, () => vote(song.id, false)), { ariaLabel: "Take back " + song.title });
        back.dataset.key = "back" + song.id;
        row.append(back);
      }
      return row;
    }));
    const queue = songs.filter(song => song.status === "next"), rest = songs.filter(song => song.status === "list");
    nextCard.hidden = !queue.length;
    redraw(next, queue.map(song => el("li", {}, songName(song))));
    listCard.hidden = !event.vote;
    redraw(list, rest.length ? rest.map(song => el("li", {}, songName(song), voteButton(song, "vote"))) : [el("li", { textContent: "No songs yet. Send the first one." })]);
    playedCard.hidden = !view.played.length;
    redraw(played, view.played.map(song => el("li", {}, songName(song))));
    drawMatches();
  }

  function receive(update) {
    if (update.event) view = update;
    if (update.you) {
      you = update.you;
      if (you.name && !name.value && document.activeElement !== name) name.value = you.name;
    }
    draw();
  }

  form.onsubmit = event => {
    event.preventDefault();
    work(submit, feedback, async () => {
      remember();
      const result = await post("guest-ask", { id, key, song: { title: title.value, artist: artist.value }, name: name.value, note: note.value });
      title.value = artist.value = note.value = "";
      receive(result);
      return result.said;
    });
  };

  follow(id, {
    hello: async () => ({ guest: key, phone: cmLayout.phone.matches }), receive,
    offline: down => { connection.hidden = !down || !view; },
    ended(error) {
      host.replaceChildren(el("section", { className: "card guest-ended" }, el("h1", { textContent: "This event can’t open" }), el("p", { textContent: error.message }),
        button("Try again", () => location.reload())));
    }
  });
}
