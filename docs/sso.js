"use strict";

const allowed = new Map([
  ["https://cal.charlesmaus.com", "cal"],
  ["https://checklist.charlesmaus.com", "checklist"],
  ["https://messaging.charlesmaus.com", "messaging"],
  ["https://schedule.charlesmaus.com", "schedule"],
  ["https://email.charlesmaus.com", "email"],
  ["https://motivation.charlesmaus.com", "motivation"],
  ["https://inventory.charlesmaus.com", "inventory"],
  ["https://money.charlesmaus.com", "money"],
  ["https://errands.charlesmaus.com", "home"],
  ["https://notes.charlesmaus.com", "planning"],
  ["https://document.charlesmaus.com", "document"],
  ["https://spreadsheet.charlesmaus.com", "spreadsheet"],
  ["https://presentation.charlesmaus.com", "presentation"]
]);
const storedSession = "cm-apps.session";

window.addEventListener("message", async event => {
  const app = allowed.get(event.origin);
  const { type, id, token } = event.data || {};
  if (!app || event.source !== window.parent || window.parent === window ||
      typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) return;
  let session = null;
  try {
    if (type === "cm-sso-request" && sessionStorage.getItem(storedSession)) {
      session = await cmSession.request("app-session", { target: app });
    } else if (type === "cm-sso-navigation" && sessionStorage.getItem(storedSession)) {
      const { appAccess, appVisibility } = await cmSession.request("theme-get");
      session = { appAccess, appVisibility };
    } else if (type === "cm-sso-store" && typeof token === "string") {
      if (!sessionStorage.getItem("cm-apps.skip-shared-signin")) {
        let existing;
        if (sessionStorage.getItem(storedSession)) {
          try { existing = await cmSession.request("account"); } catch {}
        }
        if (!existing) {
          await cmSession.request("account", undefined, token);
          sessionStorage.setItem(storedSession, token);
        }
      }
    }
  } catch {
    // The destination retains its normal sign-in option.
  }
  event.source.postMessage({ type: "cm-sso-response", id, session }, event.origin);
});
