import {roomId} from "../live/client.js";
import * as connection from "../offline/client.js";
import "../inventory-pages/config.js";
import "../inventory-pages/session.js";
import "../inventory-pages/appearance.js";
import theme from "../docs/theme.css?raw";
import appearanceStyles from "../docs/appearance.css?raw";
import "./access.css";

// Keep CM Apps controls consistent without restyling slide content.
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
  // The phone remote is its own small page.
  const remote = new URLSearchParams(location.search).has("remote");
  if (offline && (roomId || remote || !saved && !access)) {
    if (navigator.onLine) throw Error("Could not reach CM Apps. Check your connection and try again.");
    signIn.hidden = true;
    status.textContent = remote ? "You’re offline. The phone remote needs the internet, and opens once you’re back online."
      : !roomId ? "You’re offline. Connect to the internet to open Presentation."
      : "You’re offline. Shared live files need the internet, and this one opens once you’re back online.";
    if (roomId && saved) status.after(Object.assign(document.createElement("a"), {href: "/", textContent: "Open my files"}));
    addEventListener("online", () => location.reload());
    return;
  }
  if (!account && !(offline && saved)) {
    // A shared link grants this app, so let the sign-in page do that and come back.
    if (roomId && access && !access.appVisibility?.presentation) {
      status.textContent = "Opening the shared file…";
      signIn.click();
      return;
    }
    signIn.hidden = Boolean(access && !access.appAccess?.presentation);
    status.textContent = denied || (!access ? "Sign in to open Presentation." : access.appAccess?.presentation
      ? "Your CM Apps session is available. Continue to Presentation." : access.appVisibility?.presentation
      ? "Presentation is temporarily restricted or unavailable." : "Presentation is invite-only.");
    return;
  }
  const email = account ? account.email.toLowerCase() : saved;
  if (account) connection.remember(email);
  else connection.openOffline();
  document.getElementById("account-email").textContent = email;
  controls.hidden = false;
  const placeAppearance = () => {
    const appearance = gate.querySelector(".cm-appearance");
    if (appearance) controls.prepend(appearance);
  };
  placeAppearance();
  // Two statements, because Vite loads the wrong stylesheet when one holds both imports.
  let editor;
  if (remote) editor = await import("./remote.js");
  else editor = await import("./main.js");
  gate.hidden = true;
  root.hidden = false;
  await editor.mount(email);
  // The live server checks the remote's access.
  if (remote) return;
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

start().catch(error => {
  status.textContent = error.message;
  signIn.hidden = false;
});
