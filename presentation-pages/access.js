import {roomId} from "../live/client.js";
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
const session = window.cmSession;

if(roomId)signIn.href+="&live="+roomId;
signIn.onclick = async event => {
  event.preventDefault();
  signIn.hidden = true;
  status.textContent = "Connecting to CM Apps…";
  try {
    const hex = bytes => Array.from(bytes, n=>n.toString(16).padStart(2,"0")).join("");
    const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const url = new URL(signIn.href);
    url.searchParams.set("challenge",hex(new Uint8Array(digest)));
    sessionStorage.removeItem("cm-apps.skip-shared-signin");
    sessionStorage.setItem("cm-apps.verifier", verifier);
    sessionStorage.setItem("cm-apps.return-search", location.search);
    location.assign(url);
  } catch (error) {
    status.textContent = error.message;
    signIn.hidden = false;
  }
};
document.getElementById("sign-out").onclick = async () => {
  try { await session.request("signout"); }
  finally { session.clear(); location.reload(); }
};

async function start() {
  const account = await session.load();
  if (!account) {
    const access = await session.navigationAccess();
    // A shared link grants this app, so let the sign-in page do that and come back.
    if (roomId && access && !access.appVisibility?.presentation) {
      status.textContent = "Opening the shared file…";
      signIn.click();
      return;
    }
    signIn.hidden = Boolean(access && !access.appAccess?.presentation);
    status.textContent = !access ? "Sign in to open Presentation." : access.appAccess?.presentation
      ? "Your CM Apps session is available. Continue to Presentation." : access.appVisibility?.presentation
      ? "Presentation is temporarily restricted or unavailable." : "Presentation is invite-only.";
    return;
  }
  const verified = await session.request("account");
  document.getElementById("account-email").textContent = verified.email;
  controls.hidden = false;
  const appearance = gate.querySelector(".cm-appearance");
  if (appearance) controls.prepend(appearance);
  const editor = await import("./main.js");
  gate.hidden = true;
  root.hidden = false;
  await editor.mount(verified.email.toLowerCase());
  const checkAccess = async () => {
    if (document.hidden || root.hidden) return;
    try { await session.request("account"); }
    catch (error) {
      root.hidden = true;
      gate.hidden = false;
      status.textContent = error.message;
      signIn.hidden = false;
      editor.lock();
    }
  };
  document.addEventListener("visibilitychange", checkAccess);
  setInterval(checkAccess, 60000);
}
start().catch(error => {
  status.textContent = error.message;
  signIn.hidden = false;
});
