"use strict";

window.cmSession = (() => {
  const app = document.documentElement.dataset.app || "login";
  const sessionKey = "cm-apps.session";
  const verifierKey = "cm-apps.verifier";
  const returnKey = "cm-apps.return-search";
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
    sessionStorage.setItem(returnKey, location.search);
    const popup = window.open("about:blank", "_blank", "popup,width=540,height=700");
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const state = hex(new Uint8Array(digest));
      const url = new URL(window.CM_APPS_SCRIPT_URL);
      url.search = new URLSearchParams({ app, state });
      if (!popup) {
        location.assign(url);
        return;
      }
      const receive = event => {
        if (!/^https:\/\/[a-z0-9-]+-script\.googleusercontent\.com$/.test(event.origin) ||
            !event.source || event.source.top !== popup ||
            event.data?.type !== "cm-apps-return" || event.data.state !== state ||
            !/^[\w-]+\.[\w-]{43}$/.test(event.data.ticket || "")) return;
        window.removeEventListener("message", receive);
        popup.close();
        history.replaceState(null, "", "#ticket=" + event.data.ticket);
        location.reload();
      };
      window.addEventListener("message", receive);
      popup.location.replace(url);
      const watch = setInterval(() => {
        if (popup.closed) {
          clearInterval(watch);
          window.removeEventListener("message", receive);
          for (const button of document.querySelectorAll("#sign-in, #poll-sign-in")) button.disabled = false;
        }
      }, 1000);
    } catch (error) {
      if (popup) popup.close();
      throw error;
    }
  }

  async function load() {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
    if (ticket) {
      const search = sessionStorage.getItem(returnKey);
      sessionStorage.removeItem(returnKey);
      history.replaceState(null, "", location.pathname + (search?.startsWith("?") ? search : location.search));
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
    sessionStorage.removeItem(returnKey);
  }

  return { start, load, clear, request };
})();
