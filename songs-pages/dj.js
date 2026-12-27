// The pages for the person running the music: their events, and the board for one event.
import { button, codeFile, codePicture, el, follow, linkTo, plural, post, redraw, songName, work } from "./ui.js?v=1";

const byId = id => document.getElementById(id);
const status = byId("status"), boardStatus = byId("board-status"), dialog = byId("dialog");
const defaults = { message: "", limit: 3, names: "optional", notes: true, approve: false, vote: true };

async function api(action, value) {
  try { return await post(action, value, sessionStorage.getItem("cm-apps.session")); }
  catch (error) {
    if (error.message !== "Sign in again.") throw error;
    // This renews a session that ran out while the page was open.
    await cmSession.request("account");
    return post(action, value, sessionStorage.getItem("cm-apps.session"));
  }
}

function openDialog(title, ...nodes) {
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), ...nodes);
  if (!dialog.open) dialog.showModal();
}
const closeButton = (text = "Close") => button(text, () => dialog.close());
function ask(title, message, action, run) {
  const feedback = el("p", { role: "status" });
  const confirm = button(action, () => work(confirm, feedback, async () => { await run(); dialog.close(); }), { className: "primary" });
  openDialog(title, el("p", { textContent: message }), feedback, el("div", { className: "songs-actions" }, confirm, closeButton("Cancel")));
}
async function copy(text, feedback, done) {
  try {
    await navigator.clipboard.writeText(text);
    feedback.textContent = done;
  } catch { feedback.textContent = "Copy this link: " + text; }
}
function download(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// ---- The list of events ----

async function drawList() {
  status.textContent = "Loading your events…";
  const here = location.search;
  try {
    const { events } = await api("list");
    if (location.search !== here) return;
    events.sort((a, b) => b.created - a.created);
    byId("event-list").replaceChildren(...events.map(event => el("li", {},
      el("div", { className: "song-name" }, el("a", { href: "?open=" + event.id, textContent: event.name, onclick: click => {
        if (click.ctrlKey || click.metaKey || click.shiftKey) return;
        click.preventDefault();
        go(event.id);
      } }), el("span", { textContent: new Date(event.created).toLocaleDateString(undefined, { dateStyle: "medium" }) + " · " + plural(event.waiting, "song") + " waiting · " + event.played + " played" })),
      el("span", { className: "songs-badge" + (event.open ? " on" : ""), textContent: event.open ? "Open" : "Paused" }))),
      ...(events.length ? [] : [el("li", { textContent: "You have no events yet. Create one above." })]));
    status.textContent = "";
  } catch (error) { if (location.search === here) status.textContent = error.message; }
}

byId("new-event").onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  work(form.querySelector("button"), status, async () => {
    const { id } = await api("create", { id: crypto.randomUUID(), event: { ...defaults, name: form.elements.name.value } });
    form.reset();
    shareFirst = true;
    go(id);
  });
};

// ---- One event ----

let current, stop, shareFirst = false;
let editing;

function receive(update) {
  if (update.here !== undefined && current) current.here = update.here;
  if (update.dj) current = update.dj;
  if (!current) return;
  later();
  if (shareFirst) {
    shareFirst = false;
    share();
  }
}
async function act(action, value) {
  const id = current.id;
  const result = await api(action, { id, ...value });
  if (current?.id === id) {
    current = result.dj;
    draw();
  }
}

// New votes can move songs around. Wait until the mouse rests, so a button doesn't move away under a click.
let moved = 0, waiting;
for (const type of ["pointermove", "pointerdown"]) {
  byId("board-columns").addEventListener(type, event => { if (event.pointerType === "mouse" || type === "pointerdown") moved = Date.now(); });
}
function later() {
  clearTimeout(waiting);
  const rest = moved + 700 - Date.now();
  if (rest > 0) waiting = setTimeout(later, rest);
  else draw();
}

const doing = (text, song, run, props = {}) => {
  const control = button(text, () => work(control, boardStatus, run), { ariaLabel: text + ": " + song.title, ...props });
  control.dataset.key = text + song.id;
  return control;
};
const move = (text, song, to, props) => doing(text, song, () => act("move", { song: song.id, to }), props);

function about(song) {
  const names = song.asks.map(ask => ask.name).filter(Boolean);
  const notes = song.asks.filter(ask => ask.note);
  const open = button("", () => details(song.id), { className: "song-open", ariaLabel: "Details for " + song.title + (song.artist ? " by " + song.artist : "") });
  open.dataset.key = "open" + song.id;
  open.append(songName(song));
  return el("div", { className: "song-about" }, open,
    names.length > 0 && el("p", { textContent: "From " + names.slice(0, 3).join(", ") + (names.length > 3 ? " and " + (names.length - 3) + " more" : "") }),
    ...notes.slice(0, 2).map(ask => el("p", { className: "song-note", textContent: "“" + ask.note + "”" })),
    notes.length > 2 && el("p", { textContent: plural(notes.length - 2, "more note") }));
}
const votes = song => el("span", { className: "song-votes", ariaLabel: plural(song.votes, "vote"), textContent: "▲ " + song.votes });
const row = (song, ...actions) => el("li", {}, votes(song), about(song), el("div", { className: "songs-actions" }, ...actions));
const empty = text => el("li", { className: "songs-empty", textContent: text });

function draw() {
  clearTimeout(waiting);
  if (!current) return;
  const { event, open, songs } = current;
  const of = state => songs.filter(song => song.status === state);
  document.title = event.name + " | Song requests";
  byId("board-title").textContent = event.name;
  byId("board-state").hidden = false;
  byId("board-state").textContent = open ? "Open" : "Paused";
  byId("board-state").classList.toggle("on", open);
  byId("board-here").textContent = plural(current.here, "guest") + " here now";
  byId("board-columns").hidden = false;

  const toggle = button(open ? "Pause requests" : "Open requests", () => work(toggle, boardStatus, () => act("open", { open: !open })), { className: open ? "" : "primary" });
  const code = button("Show QR code", share);
  const settings = button("Settings", editSettings);
  const more = button("More", showMore);
  [toggle, code, settings, more].forEach((control, index) => { control.dataset.key = "top" + index; });
  redraw(byId("board-actions"), [code, el("a", { className: "songs-button", href: linkTo("screen", current.id), target: "_blank", rel: "noopener", textContent: "Open big screen" }), toggle, settings, more]);

  const queue = of("next").sort((a, b) => a.place - b.place), [playing] = of("playing");
  const playNext = queue[0] && doing("Play next song", queue[0], () => act("move", { song: queue[0].id, to: "playing" }), { className: "primary", ariaLabel: "Play next song: " + queue[0].title });
  if (playNext) playNext.dataset.key = "play-next";
  redraw(byId("now"), [playing ? about(playing) : el("p", { textContent: queue.length ? "Nothing yet." : "Nothing yet. Add a request to Up next, then play it." }),
    el("div", { className: "songs-actions" }, playNext, playing && move("Finished", playing, "played"))]);
  redraw(byId("next"), queue.length ? queue.map((song, index) => row(song, move("Play", song, "playing"),
    doing("↑", song, () => act("shift", { song: song.id, by: "up" }), { disabled: !index, ariaLabel: "Move up: " + song.title }),
    doing("↓", song, () => act("shift", { song: song.id, by: "down" }), { disabled: index === queue.length - 1, ariaLabel: "Move down: " + song.title }),
    move("Put back", song, "list"))) : [empty("Songs you pick show here.")]);

  const fresh = of("new");
  byId("new-card").hidden = !fresh.length;
  byId("new-heading").textContent = "Waiting for your OK (" + fresh.length + ")";
  redraw(byId("new"), fresh.map(song => row(song, move("Approve", song, "list", { className: "primary" }), move("Up next", song, "next"), move("Decline", song, "declined"))));
  const requests = of("list").sort((a, b) => cmLayout.setting("order") === "votes" && b.votes - a.votes || a.at - b.at);
  byId("requests-heading").textContent = "Requests" + (requests.length ? " (" + requests.length + ")" : "");
  redraw(byId("requests"), requests.length ? requests.map(song => row(song, move("Up next", song, "next"), move("Decline", song, "declined")))
    : [empty("No requests yet. Show guests the QR code.")]);

  const done = songs.filter(song => ["played", "declined"].includes(song.status));
  byId("done-card").hidden = !done.length;
  byId("done-heading").textContent = "Played and declined (" + (done.length + current.older) + ")";
  redraw(byId("done"), done.map(song => row(song, el("span", { className: "songs-badge", textContent: song.status === "played" ? "Played" : "Declined" }), move("Put back", song, "list"))));
  if (editing && !songs.some(song => song.id === editing)) dialog.close();
}
dialog.addEventListener("close", () => { editing = undefined; });

// Everything about one song: who asked, fixing its name, and finding it to play.
function details(id) {
  const song = current.songs.find(item => item.id === id);
  if (!song) return;
  editing = id;
  const feedback = el("p", { role: "status" });
  const title = el("input", { value: song.title, maxLength: 100, required: true, autocomplete: "off" }), artist = el("input", { value: song.artist, maxLength: 100, autocomplete: "off" });
  const save = el("button", { type: "submit", className: "primary", textContent: "Save" });
  const form = el("form", { className: "songs-inline" }, el("label", {}, "Song", title), el("label", {}, "Artist", artist), save);
  form.onsubmit = event => {
    event.preventDefault();
    work(save, feedback, async () => { await act("edit", { song: id, to: { title: title.value, artist: artist.value } }); return "Saved."; });
  };
  const words = encodeURIComponent([song.title, song.artist].filter(Boolean).join(" "));
  const places = { Spotify: "https://open.spotify.com/search/" + words, "Apple Music": "https://music.apple.com/us/search?term=" + words, YouTube: "https://www.youtube.com/results?search_query=" + words };
  const to = (text, status, props) => {
    const control = button(text, () => work(control, feedback, async () => { await act("move", { song: id, to: status }); dialog.close(); }), props);
    return control;
  };
  openDialog(song.title, el("p", { textContent: plural(song.votes, "vote") + (song.dj ? " · You added this" : "") }),
    el("div", { className: "songs-actions" }, song.status !== "playing" && to("Play now", "playing", { className: "primary" }),
      !["next", "playing"].includes(song.status) && to("Up next", "next"), !["declined", "played"].includes(song.status) && to("Decline", "declined")),
    el("h3", { textContent: "Find it on" }), el("p", { className: "songs-places" }, ...Object.entries(places).map(([name, href]) => el("a", { href, target: "_blank", rel: "noopener noreferrer", textContent: name }))),
    el("h3", { textContent: "Fix the name" }), form,
    song.asks.length > 0 && el("h3", { textContent: "Who asked" }),
    song.asks.length > 0 && el("ul", { className: "songs-list" }, ...song.asks.map(ask => {
      const block = button("Block", () => work(block, feedback, async () => {
        await act("block", { guest: ask.guest, on: true });
        block.closest("li").remove();
        return "Blocked. Their votes are gone. You can undo it in More.";
      }), { ariaLabel: "Block " + (ask.name || "this guest") });
      return el("li", {}, el("div", { className: "song-about" }, el("strong", { textContent: ask.name || "No name" }), ask.note && el("p", { className: "song-note", textContent: "“" + ask.note + "”" })), block);
    })), feedback, el("div", { className: "songs-actions" }, closeButton()));
}

function share() {
  const link = linkTo("event", current.id), feedback = el("p", { role: "status" });
  openDialog("Show guests this code", codePicture(link), el("p", { textContent: "Anyone who scans it, or has the link, can request songs. They don’t need an account." }),
    el("label", { className: "songs-link" }, "Link", el("input", { value: link, readOnly: true, onfocus: event => event.target.select() })), feedback,
    el("div", { className: "songs-actions" }, button("Copy link", () => copy(link, feedback, "Link copied."), { className: "primary" }),
      button("Print a sign", printSign),
      button("Download code", async () => download(await codeFile(link), fileName("QR code") + ".png")), closeButton("Done")));
}
const fileName = ending => current.event.name.replace(/[\\/:*?"<>|]+/g, " ").trim() + " " + ending;
function printSign() {
  const { event, id } = current;
  byId("sign").replaceChildren(el("h1", { textContent: event.name }), el("p", { textContent: "Request a song" }), codePicture(linkTo("event", id)),
    el("p", { textContent: event.vote ? "Scan with your phone’s camera to ask for a song or vote." : "Scan with your phone’s camera to ask for a song." }));
  dialog.close();
  print();
}
addEventListener("afterprint", () => byId("sign").replaceChildren());

function editSettings() {
  const { event } = current;
  const pick = (value, choices) => {
    const node = el("select", {}, ...choices.map(([id, text]) => new Option(text, id)));
    node.value = String(value);
    return node;
  };
  const check = (checked, text) => {
    const input = el("input", { type: "checkbox", checked });
    return [input, el("label", { className: "songs-check" }, input, el("span", { textContent: text }))];
  };
  const name = el("input", { value: event.name, maxLength: 80, required: true, autocomplete: "off" });
  const message = el("textarea", { value: event.message, maxLength: 300, rows: 2, placeholder: "Clean versions only, please." });
  const limit = pick(event.limit, [[1, "1 song"], [2, "2 songs"], [3, "3 songs"], [5, "5 songs"], [10, "10 songs"], [0, "No limit"]]);
  const names = pick(event.names, [["off", "Don’t ask"], ["optional", "Optional"], ["required", "Required"]]);
  const [notes, notesRow] = check(event.notes, "Guests can add a note for you");
  const [approve, approveRow] = check(event.approve, "Songs wait for your OK before guests see them");
  const [vote, voteRow] = check(event.vote, "Guests can see the requests and vote");
  const feedback = el("p", { role: "status" });
  const save = el("button", { type: "submit", className: "primary", textContent: "Save" });
  const form = el("form", { className: "songs-settings" }, el("label", {}, "Event name", name), el("label", {}, "Message for guests (optional)", message),
    el("label", {}, "Songs each guest can have waiting", limit), el("label", {}, "Guest names", names), voteRow, approveRow, notesRow, feedback,
    el("div", { className: "songs-actions" }, save, closeButton("Cancel")));
  form.onsubmit = submit => {
    submit.preventDefault();
    work(save, feedback, async () => {
      await act("save", { event: { name: name.value, message: message.value, limit: Number(limit.value), names: names.value, notes: notes.checked, approve: approve.checked, vote: vote.checked } });
      dialog.close();
      boardStatus.textContent = "Settings saved.";
    });
  };
  openDialog("Settings", form);
}

function showMore() {
  const feedback = el("p", { role: "status" });
  const cell = value => '"' + String(value).replace(/^(?=[=+\-@\t])/, "'").replaceAll('"', '""') + '"';
  const states = { new: "Waiting for OK", list: "Requested", next: "Up next", playing: "Playing", played: "Played", declined: "Declined" };
  const list = button("Download the song list", () => work(list, feedback, async () => {
    const { songs } = await api("history", { id: current.id });
    const time = value => new Date(value).toLocaleString("en-US");
    const rows = [["Song", "Artist", "Status", "Votes", "Asked by", "Notes", "Asked at", "Played at"], ...songs.map(song => [song.title, song.artist, states[song.status], song.votes,
      song.asks.map(ask => ask.name).filter(Boolean).join(", "), song.asks.map(ask => ask.note).filter(Boolean).join(" / "), time(song.at), song.status === "played" ? time(song.changed) : ""])];
    download(new Blob(["\ufeff" + rows.map(line => line.map(cell).join(",")).join("\r\n")], { type: "text/csv" }), fileName("songs") + ".csv");
    return "Downloaded.";
  }));
  openDialog("More", el("div", { className: "songs-actions" }, list,
      button("Clear all songs", () => ask("Clear all songs?", "This removes every request, vote and note, and keeps the event and its QR code. You can’t undo it.", "Clear all songs", () => act("clear"))),
      button("Delete event", () => ask("Delete this event?", "This deletes its songs too, and printed QR codes stop working. You can’t undo it.", "Delete event", async () => {
        await api("delete", { id: current.id });
        go();
      }), { className: "songs-delete" })),
    current.blocked.length > 0 && el("h3", { textContent: "Blocked guests" }),
    current.blocked.length > 0 && el("ul", { className: "songs-list" }, ...current.blocked.map(guest => {
      const allow = button("Unblock", () => work(allow, feedback, async () => { await act("block", { guest: guest.id, on: false }); allow.closest("li").remove(); }), { ariaLabel: "Unblock " + (guest.name || "this guest") });
      return el("li", {}, el("strong", { className: "song-about", textContent: guest.name || "No name" }), allow);
    })), feedback, el("div", { className: "songs-actions" }, closeButton()));
}

byId("add-song").onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget, { title, artist } = form.elements;
  work(form.querySelector("button"), boardStatus, async () => {
    await act("add", { song: { title: title.value, artist: artist.value } });
    form.reset();
    title.focus();
  });
};

// ---- Moving between pages ----

function go(id) {
  history.pushState(null, "", id ? "?open=" + id : location.pathname);
  route();
}
function route() {
  const id = new URLSearchParams(location.search).get("open");
  stop?.();
  stop = current = undefined;
  if (dialog.open) dialog.close();
  byId("home").hidden = Boolean(id);
  byId("board").hidden = !id;
  document.title = "Song requests | CM Apps";
  if (!id) return drawList();
  byId("board-title").textContent = byId("board-here").textContent = "";
  byId("board-state").hidden = byId("board-columns").hidden = true;
  byId("board-actions").replaceChildren();
  boardStatus.textContent = "Opening…";
  let down = false;
  const feed = follow(id, {
    // Asking for the account first renews a session that is about to run out.
    async hello() {
      await cmSession.request("account");
      return { token: sessionStorage.getItem("cm-apps.session"), phone: cmLayout.phone.matches };
    },
    receive(update) {
      if (stop !== feed) return;
      if (boardStatus.textContent === "Opening…") boardStatus.textContent = "";
      receive(update);
    },
    offline(value) {
      if (value === down) return;
      down = value;
      boardStatus.textContent = down ? "Reconnecting… New requests show when you’re back online." : "";
    },
    ended(error) { boardStatus.textContent = error.message; }
  });
  stop = feed;
}
addEventListener("popstate", route);
byId("back").onclick = event => { event.preventDefault(); go(); };
cmLayout.follow("order", () => { if (current) draw(); });

export async function start() {
  byId("home").hidden = false;
  byId("sign-in").onclick = event => {
    event.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async event => {
    event.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };
  status.textContent = "Opening Song requests…";
  let session;
  try { session = await cmSession.load(); }
  catch (error) {
    status.textContent = error.message;
    byId("sign-in").hidden = false;
    return;
  }
  status.textContent = "";
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Song requests is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  byId("sign-out").hidden = false;
  byId("library").hidden = false;
  route();
}
