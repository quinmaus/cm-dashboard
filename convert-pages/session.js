"use strict";

window.cmSession = (() => {
  const app = document.documentElement.dataset.app || "login";
  const sessionKey = "cm-apps.session";
  const sharedKey = "cm-apps.shared";
  const skipKey = "cm-apps.skip-shared-signin";
  const service = "https://signin.charlesmaus.com";
  // Phones have their own settings. Keep this the same as `phone` in appearance.js.
  const phone = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
  const googleTokens = new Map();
  const permissions = {
    drive: "Google Drive", calendar: "Google Calendar", send: "sending email with Gmail", mail: "Gmail"
  };

  async function post(action, value, token) {
    const response = await fetch(window.CM_SESSION_API, {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ app, token, action, value, phone: phone.matches })
    });
    if (!response.ok) throw new Error("Could not reach CM Apps. Try again.");
    const body = await response.json();
    if (body.error) throw Object.assign(new Error(body.error), { turnedOff: body.turnedOff });
    return body;
  }

  // Calls the shared sign-in service with this browser's CM Apps sign-in.
  async function shared(path, value = {}) {
    let response;
    try {
      response = await fetch(service + path, {
        method: "POST", credentials: "include", cache: "no-store", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(value)
      });
    } catch { throw new Error("Could not reach CM Apps sign-in. Check your connection and try again."); }
    if (!response.ok) throw new Error("CM Apps sign-in is unavailable. Try again.");
    return response.json();
  }

  // Gets this app's session from the shared sign-in, without asking the person.
  async function renew() {
    if (sessionStorage.getItem(skipKey)) return null;
    // An event invitation link also grants Calendar to whoever opens it.
    const invite = app === "cal" && new URLSearchParams(location.search).get("invite") || undefined;
    const session = await shared("/session", { invite, phone: phone.matches });
    if (!session.signedIn) return null;
    if (session.error) throw Object.assign(new Error(session.error), { turnedOff: session.turnedOff });
    sessionStorage.setItem(sessionKey, session.token);
    sessionStorage.setItem(sharedKey, "1");
    return session;
  }

  async function request(action, value) {
    try {
      return await post(action, value, sessionStorage.getItem(sessionKey));
    } catch (error) {
      // App sessions are short. Renew quietly while the shared sign-in is active.
      if (error.message !== "Sign in again." || action === "signout" || !sessionStorage.getItem(sharedKey)) throw error;
      const session = await renew().catch(() => null);
      if (!session) throw error;
      return post(action, value, session.token);
    }
  }

  function signInUrl(values = {}) {
    const url = new URL(service + "/start");
    url.search = new URLSearchParams({ app, return: location.pathname + location.search + location.hash, ...values });
    return url;
  }

  async function start() {
    sessionStorage.removeItem(skipKey);
    location.assign(signInUrl());
  }

  async function load() {
    try { return await restore(); }
    catch (error) {
      // Signing in again can't open an app that is turned off, so appearance.css hides the button.
      if (error.turnedOff && app !== "login") document.documentElement.dataset.turnedOff = "";
      throw error;
    }
  }

  async function restore() {
    if (sessionStorage.getItem(sessionKey)) {
      try {
        return await request("account");
      } catch (error) {
        if (error.message !== "Sign in again.") throw error;
        sessionStorage.removeItem(sessionKey);
        sessionStorage.removeItem(sharedKey);
      }
    }
    try { return await renew(); }
    catch (error) {
      if (app === "login" || error.turnedOff) throw error;
      // The app shows its own sign-in or invitation message.
      return null;
    }
  }

  function clear() {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(sharedKey);
    sessionStorage.setItem(skipKey, "1");
    googleTokens.clear();
    // Signing out of one app signs this browser out of all of them.
    fetch(service + "/signout", { method: "POST", credentials: "include", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  }

  async function navigationAccess() {
    if (app === "login" || sessionStorage.getItem(skipKey)) return null;
    const access = await shared("/access", { phone: phone.matches }).catch(() => null);
    return access?.appAccess ? access : null;
  }

  // Returns a short-lived Google token, or null when the account has not
  // allowed this permission yet.
  async function google(need) {
    const cached = googleTokens.get(need);
    if (cached?.expires > Date.now() + 60000) return cached.token;
    const result = await shared("/google", { need });
    if (!result.signedIn) throw new Error("Sign in again.");
    if (result.error) throw new Error(result.error);
    if (result.needed) return null;
    googleTokens.set(need, result);
    return result.token;
  }

  // Like google(), but asks for a missing permission. Call it from a click.
  const waiting = new Map();
  async function allowGoogle(need) {
    let popup;
    const open = () => window.open(signInUrl({ need, popup: "1" }), "_blank", "popup,width=540,height=700");
    // A second click opens the window straight away, for browsers that block it after a wait.
    if (waiting.has(need)) popup = open();
    const token = await google(need);
    if (token) {
      popup?.close();
      waiting.delete(need);
      return token;
    }
    waiting.set(need, true);
    popup ||= open();
    if (!popup) throw new Error("CM Apps needs your permission for " + permissions[need] + ". Allow popups for this site, then try again.");
    let closedChecks = 0;
    for (const deadline = Date.now() + 300000; Date.now() < deadline;) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const allowed = await google(need).catch(() => null);
      if (allowed) {
        waiting.delete(need);
        popup.close();
        return allowed;
      }
      // Some browsers report the window as closed while Google is still open in it.
      if (popup.closed && document.hasFocus() && ++closedChecks > 1) break;
    }
    throw new Error("Permission for " + permissions[need] + " was not granted.");
  }

  function forgetGoogle(need) { googleTokens.delete(need); }

  // Lock tabs left open after signing out in another app.
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden || !sessionStorage.getItem(sharedKey)) return;
    const status = await shared("/status").catch(() => null);
    if (status?.signedIn !== false) return;
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(sharedKey);
    location.reload();
  });

  return { start, load, clear, request, navigationAccess, google, allowGoogle, forgetGoogle };
})();
