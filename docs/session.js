"use strict";

window.cmSession = (() => {
  const app = location.hostname.startsWith("checklist.") ? "checklist" : "login";
  const sessionKey = "cm-apps.session";
  const verifierKey = "cm-apps.verifier";
  const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

  async function request(action, value, token = sessionStorage.getItem(sessionKey), verifier) {
    const response = await fetch(window.CM_SESSION_API, {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ app, token, verifier, action, value })
    });
    if (!response.ok) throw new Error("Could not reach CM Apps. Try again.");
    const body = await response.json();
    if (body.error) throw new Error(body.error);
    return body;
  }

  async function start() {
    const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
    sessionStorage.setItem(verifierKey, verifier);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const url = new URL(window.CM_APPS_SCRIPT_URL);
    url.search = new URLSearchParams({ app, state: hex(new Uint8Array(digest)) });
    location.assign(url);
  }

  async function load() {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
    if (ticket) {
      history.replaceState(null, "", location.pathname + location.search);
      const verifier = sessionStorage.getItem(verifierKey);
      sessionStorage.removeItem(verifierKey);
      const session = await request("exchange", undefined, ticket, verifier);
      sessionStorage.setItem(sessionKey, session.token);
      return session;
    }
    if (sessionStorage.getItem(sessionKey)) return request("account");
    return null;
  }

  function clear() {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(verifierKey);
  }

  return { start, load, clear, request };
})();
