import {roomId} from "../live/client.js";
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
const session = window.cmSession;

if(roomId)signIn.href+="&live="+roomId;
signIn.onclick = () => sessionStorage.removeItem("cm-apps.skip-shared-signin");
document.getElementById("sign-out").onclick = async () => {
  try { await session.request("signout"); }
  finally { session.clear(); location.reload(); }
};

async function start() {
  const account = await session.load();
  if (!account) {
    const access = await session.navigationAccess();
    // A shared link grants this app, so let the sign-in page do that and come back.
    if (roomId && access && !access.appVisibility?.document) {
      status.textContent = "Opening the shared file…";
      location.replace(signIn.href);
      return;
    }
    signIn.hidden = Boolean(access);
    status.textContent = !access ? "Sign in to open Document." : access.appVisibility?.document
      ? "Document is temporarily restricted or unavailable." : "Document is invite-only.";
    return;
  }
  const verified = await session.request("account");
  document.getElementById("account-email").textContent = verified.email;
  controls.hidden = false;
  const appearance = gate.querySelector(".cm-appearance");
  if (appearance) controls.prepend(appearance);
  const editor = roomId ? await import("./live.jsx") : await import("./main.jsx");
  editor.mount(verified.email.toLowerCase());
  gate.hidden = true;
  root.hidden = false;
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
// Opens faster from the home screen. It never stores documents or account data.
navigator.serviceWorker?.register("/assets/sw.js", {scope: "/"}).catch(() => {});

// Signing in can finish in another window, so check again when the app comes back.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && root.hidden && !signIn.hidden) location.reload();
});

start().catch(error => {
  status.textContent = navigator.onLine ? error.message : "You're offline. Connect to the internet to open Document.";
  signIn.hidden = false;
});
