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
  if (["document", "spreadsheet", "presentation", "games"].includes(target)) {
    const live = new URLSearchParams(location.search).get("live");
    const destination = new URL("https://" + target + ".charlesmaus.com/");
    if (/^[a-f0-9-]{36}$/.test(live)) {
      destination.searchParams.set("live", live);
      heading.textContent = target === "games" ? "Opening the game…" : "Opening the shared file…";
      // Having the link is enough to get access to its app.
      try { await cmSession.request("share-link", { target, live }); }
      catch (error) {
        heading.textContent = target === "games" ? "The game could not be opened" : "The shared file could not be opened";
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
    }).catch(showError);
  }
  window.openChecklist?.();
  window.openToday?.();
  window.openSpaces?.();
  window.openPlanning?.();
  window.openSchool?.();
  window.openEveryday?.();
  window.openCountdowns?.();
  window.openFiles?.();
  window.openCalendarPreview?.();
  window.openMessaging();
}).catch(showError);
