import { el, button, openChannel } from "./channel.js";

const byId = id => document.getElementById(id);
const status = byId("status"), hub = byId("hub"), open = byId("open");
const session = window.cmSession;
const server = "https://walkie-api.charlesmaus.com/";
const uuid = value => /^[a-f0-9-]{36}$/.test(value || "") ? value : null;
let stop, creating, person = { name: "", channels: {} }, spaces = [];

function placeNow() {
  const params = new URLSearchParams(location.search);
  const live = uuid(params.get("live")), space = uuid(params.get("space"));
  return live ? { kind: "channel", id: live } : space ? { kind: "space", id: space } : null;
}
const addressOf = ({ kind, id }) => (kind === "space" ? "space=" : "live=") + id;

async function call(action, value, renewed) {
  const response = await fetch(server + "person", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ token: sessionStorage.getItem("cm-apps.session"), action, value }) });
  if (!response.ok) throw new Error("Could not reach Walkie-talkie. Try again.");
  const result = await response.json();
  if (result.error === "Sign in again." && !renewed) {
    // Asking for the account also renews a session that has run out.
    await session.request("account");
    return call(action, value, true);
  }
  if (result.error) throw new Error(result.error);
  return result;
}

function drawHub() {
  const channels = Object.entries(person.channels).sort(([, a], [, b]) => b.at - a.at);
  byId("channels").querySelector(".empty").hidden = channels.length > 0;
  byId("channels").querySelector("ul").replaceChildren(...channels.map(([id, { title, owner }]) => {
    const row = el("li", {}, el("span", {}, el("strong", { textContent: title }), el("small", { textContent: owner ? "Your channel" : "Joined from a link" })));
    if (!owner) row.append(button("Leave", async () => {
      if (!confirm("Take “" + title + "” off your list? You can come back with its link.")) return;
      try { person = await call("forget", { id }); drawHub(); }
      catch (error) { status.textContent = error.message; }
    }, { "aria-label": "Leave " + title }));
    row.append(button("Open", () => go({ kind: "channel", id }), { className: "primary", "aria-label": "Open " + title }));
    return row;
  }));
  byId("spaces").hidden = !spaces.length;
  byId("spaces").querySelector("ul").replaceChildren(...spaces.map(({ id, title }) => el("li", {}, el("span", {}, el("strong", { textContent: title })),
    button("Open", () => go({ kind: "space", id }), { className: "primary", "aria-label": "Open " + title }))));
  const name = byId("name-form").elements.name;
  if (document.activeElement !== name) name.value = person.name;
}

async function refresh() {
  const [mine, shared] = await Promise.allSettled([call("get"), session.request("spaces-list")]);
  // Someone who doesn't use Group Spaces gets an error here, and just doesn't see that part.
  if (shared.status === "fulfilled") spaces = shared.value.spaces;
  if (mine.status === "fulfilled") {
    person = mine.value;
    status.textContent = "";
  } else {
    const { reason } = mine;
    status.replaceChildren("Couldn’t load your channels. " + (reason instanceof TypeError ? navigator.onLine ? "This network may be blocking walkie-api.charlesmaus.com." : "This device is offline." : reason.message) + " ",
      button("Try again", refresh));
  }
  if (!hub.hidden) drawHub();
}

function go(place, create) {
  creating = create;
  history.pushState(null, "", place ? "/?" + addressOf(place) : "/");
  show();
  window.scrollTo(0, 0);
}

function show() {
  stop?.();
  stop = null;
  open.replaceChildren();
  status.textContent = "";
  document.title = "Walkie-talkie | CM Apps";
  const place = placeNow();
  hub.hidden = Boolean(place);
  open.hidden = !place;
  document.querySelector("main").classList.toggle("on-channel", Boolean(place));
  if (place) {
    const area = el("div");
    open.append(button("← All channels", () => go(null), { className: "back" }), area);
    stop = openChannel(area, { place, create: creating, leave: () => go(null) });
  } else {
    drawHub();
    refresh();
  }
  creating = undefined;
}

byId("start-form").onsubmit = event => {
  event.preventDefault();
  const title = event.target.elements.title.value.trim();
  if (!title) return;
  event.target.reset();
  go({ kind: "channel", id: crypto.randomUUID() }, title);
};
byId("name-form").onsubmit = async event => {
  event.preventDefault();
  const feedback = byId("name-status");
  feedback.textContent = "Saving…";
  try {
    person = await call("name", { name: event.target.elements.name.value });
    feedback.textContent = "Saved. The next channel you open will show " + person.name + ".";
  } catch (error) { feedback.textContent = error.message; }
};

// A channel's owner can let people join from its link without an account. The browser remembers them.
function joinAsGuest(place, viaLogin) {
  let guest = { id: crypto.randomUUID(), name: "" };
  try { guest = JSON.parse(localStorage.getItem("cm-walkie:guest")) || guest; } catch { /* They're someone new. */ }
  const name = el("input", { name: "name", maxLength: 24, required: true, value: guest.name, autocomplete: "nickname", "aria-label": "Your name" });
  const form = el("form", { className: "guest card" }, el("h2", { textContent: "You’re invited to a walkie-talkie channel" }),
    el("p", { textContent: "Choose a name for the others to see. You don’t need an account." }), name,
    el("button", { type: "submit", className: "primary", textContent: "Join channel" }),
    button("Sign in with Google instead", () => location.assign(viaLogin)));
  form.onsubmit = event => {
    event.preventDefault();
    guest.name = name.value.trim();
    if (!guest.name) return;
    try { localStorage.setItem("cm-walkie:guest", JSON.stringify(guest)); } catch { /* Only lasts until the page closes. */ }
    const area = el("div");
    const done = () => {
      stop?.();
      stop = null;
      open.replaceChildren(form);
    };
    open.replaceChildren(button("Leave channel", done, { className: "back" }), area);
    stop = openChannel(area, { place, guest, leave: done });
  };
  open.hidden = false;
  document.querySelector("main").classList.add("on-channel");
  open.replaceChildren(form);
}

async function begin() {
  const account = await session.load();
  const place = placeNow();
  if (!account) {
    const access = await session.navigationAccess();
    // Opening a channel's link grants Walkie-talkie, so the sign-in page does that and comes back.
    const viaLogin = place && "https://login.charlesmaus.com/?open=walkie&" + addressOf(place);
    if (place && access && !access.appVisibility?.walkie) {
      status.textContent = "Opening the channel…";
      location.replace(viaLogin);
      return;
    }
    if (place && !access) {
      const reply = place.kind === "channel" ? await fetch(server + "channel/" + place.id).catch(() => null) : null;
      if (reply?.status === 404) return void (status.textContent = "This channel is no longer available. Ask for a new link.");
      if (reply?.ok && (await reply.json()).guests) return joinAsGuest(place, viaLogin);
      byId("sign-in").onclick = () => location.assign(viaLogin);
      byId("sign-in").hidden = false;
      status.textContent = "You’re invited to a walkie-talkie channel. Sign in to join it.";
      return;
    }
    byId("sign-in").hidden = Boolean(access);
    byId("sign-in").onclick = () => session.start().catch(error => { status.textContent = error.message; });
    status.textContent = !access ? "Sign in to talk to your group." : access.appVisibility?.walkie
      ? "Walkie-talkie is temporarily restricted or unavailable." : "Walkie-talkie is invite-only.";
    return;
  }
  window.addEventListener("popstate", show);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !hub.hidden) refresh(); });
  show();
}
begin().catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
