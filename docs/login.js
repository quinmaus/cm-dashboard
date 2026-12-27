"use strict";

const account = document.getElementById("account");
const heading = document.getElementById("heading");
const signIn = document.getElementById("sign-in");
const signOut = document.getElementById("sign-out");
const status = document.getElementById("status");

function showError(error) {
  status.textContent = error.message;
  status.hidden = false;
  signIn.hidden = false;
  signIn.disabled = false;
}

signIn.addEventListener("click", () => {
  signIn.disabled = true;
  cmSession.start().catch(showError);
});
signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    await cmSession.request("signout");
  } finally {
    cmSession.clear();
    location.reload();
  }
});
cmSession.load().then(async session => {
  if (!session) {
    signIn.hidden = false;
    return;
  }
  if (document.documentElement.dataset.app !== "messaging") {
    heading.textContent = "Signed in to CM Apps";
  }
  const target = new URLSearchParams(location.search).get("open");
  if (["document", "spreadsheet", "presentation", "games", "walkie"].includes(target)) {
    const params = new URLSearchParams(location.search);
    // A Group Space's walkie-talkie channel has a link of its own kind.
    const kind = target === "walkie" && params.has("space") ? "space" : "live";
    const live = params.get(kind);
    const thing = { games: "game", walkie: "channel" }[target] || "shared file";
    const destination = new URL("https://" + target + ".charlesmaus.com/");
    if (/^[a-f0-9-]{36}$/.test(live)) {
      destination.searchParams.set(kind, live);
      heading.textContent = "Opening the " + thing + "…";
      // Having the link is enough to get access to its app.
      try { await cmSession.request("share-link", { target, [kind]: live }); }
      catch (error) {
        heading.textContent = "The " + thing + " could not be opened";
        throw error;
      }
    }
    location.replace(destination.href);
    return;
  }
  account.textContent = session.email;
  document.body.classList.add("is-signed-in");
  signOut.hidden = false;
  const adminLink = document.getElementById("platform-admin-link");
  if (adminLink) {
    cmSession.request("account").then(account => {
      adminLink.hidden = !account.platformAdmin;
      window.cmLauncher?.render();
    }).catch(showError);
  }
  // The homepage has more than messages. Messages uses this file too.
  if (window.openHome) window.openHome(session);
  else window.openMessaging();
}).catch(showError);
