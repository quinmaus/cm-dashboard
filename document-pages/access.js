import {roomId} from "../live/client.js";
import * as connection from "../offline/client.js";
import "../inventory-pages/config.js";
import "../inventory-pages/session.js";
import "../inventory-pages/appearance.js";
import theme from "../docs/theme.css?raw";
import appearanceStyles from "../docs/appearance.css?raw";
import "./access.css";

// Keep CM Apps controls consistent without restyling document contents.
const shellStyles = document.createElement("style");
const sharedStyles = (theme + "\n" + appearanceStyles).replaceAll(":root", ":scope");
shellStyles.textContent = `@scope (html) to (#root) { ${sharedStyles} }`;
document.head.append(shellStyles);

const gate = document.getElementById("access");
const status = document.getElementById("access-status");
const signIn = document.getElementById("sign-in");
const root = document.getElementById("root");
const controls = document.getElementById("account-controls");
const session = connection.withSignOut(window.cmSession);

if(roomId)signIn.href+="&live="+roomId;
signIn.onclick = event => {
  event.preventDefault();
  session.start();
};
document.getElementById("sign-out").onclick = async () => {
  // Without internet, session.clear() makes sure the sign-out is finished later.
  await session.request("signout").catch(() => {});
  session.clear();
  location.reload();
};

async function start() {
  const saved = connection.remembered();
  const {account, access, denied, offline} = saved ? await connection.verifyOrGiveUp() : await connection.verify();
  if (offline && (roomId || !saved && !access)) {
    if (navigator.onLine) throw Error("Could not reach CM Apps. Check your connection and try again.");
    signIn.hidden = true;
    status.textContent = !roomId ? "You’re offline. Connect to the internet to open Document."
      : "You’re offline. Shared live files need the internet, and this one opens once you’re back online.";
    if (roomId && saved) status.after(Object.assign(document.createElement("a"), {href: "/", textContent: "Open my files"}));
    addEventListener("online", () => location.reload());
    return;
  }
  if (!account && !(offline && saved)) {
    // A shared link grants this app, so let the sign-in page do that and come back.
    if (roomId && access && !access.appVisibility?.document) {
      status.textContent = "Opening the shared file…";
      location.replace(signIn.href);
      return;
    }
    signIn.hidden = Boolean(access);
    status.textContent = denied || (!access ? "Sign in to open Document." : access.appVisibility?.document
      ? "Document is temporarily restricted or unavailable." : "Document is invite-only.");
    return;
  }
  const email = account ? account.email.toLowerCase() : saved;
  if (account) connection.remember(email);
  else connection.setOffline(true);
  document.getElementById("account-email").textContent = email;
  controls.hidden = false;
  const placeAppearance = () => {
    const appearance = gate.querySelector(".cm-appearance");
    if (appearance) controls.prepend(appearance);
  };
  placeAppearance();
  const editor = roomId ? await import("./live.jsx") : await import("./main.jsx");
  editor.mount(email);
  gate.hidden = true;
  root.hidden = false;
  connection.watch(email, {
    verified: placeAppearance,
    async denied({denied: reason, reload}) {
      // Keep the latest edits on this device before closing the editor.
      await editor.keep().catch(() => {});
      if (reload) return location.reload();
      root.hidden = true;
      gate.hidden = false;
      status.textContent = reason || "Sign in again.";
      signIn.hidden = false;
      editor.lock();
    }
  });
  connection.keepFiles();
}

// Signing in can finish in another window, so check again when the app comes back.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && root.hidden && !signIn.hidden) location.reload();
});

start().catch(error => {
  status.textContent = error.message;
  signIn.hidden = false;
});
