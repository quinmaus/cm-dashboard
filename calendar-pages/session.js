"use strict";

window.cmSession = (() => {
  const app = document.documentElement.dataset.app || "login";
  const sessionKey = "cm-apps.session";
  const verifierKey = "cm-apps.verifier";
  const returnKey = "cm-apps.return-search";
  const skipKey = "cm-apps.skip-shared-signin";
  const hub = "https://login.charlesmaus.com";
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
    sessionStorage.setItem(returnKey, location.search + location.hash);
    sessionStorage.removeItem(skipKey);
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

  function broker(type, token) {
    return new Promise(resolve => {
      const frame = document.createElement("iframe");
      const id = crypto.randomUUID();
      frame.hidden = true;
      frame.src = hub + "/sso.html";
      frame.title = "CM Apps sign-in";
      const finish = session => {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
        frame.remove();
        resolve(session);
      };
      const receive = event => {
        if (event.origin === hub && event.source === frame.contentWindow &&
            event.data?.type === "cm-sso-response" && event.data.id === id) finish(event.data.session);
      };
      const timer = setTimeout(() => finish(null), 4500);
      window.addEventListener("message", receive);
      frame.onload = () => frame.contentWindow.postMessage({ type, id, token }, hub);
      document.body.append(frame);
    });
  }

  async function load() {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
    if (ticket) {
      const search = sessionStorage.getItem(returnKey);
      sessionStorage.removeItem(returnKey);
      history.replaceState(null, "", location.pathname + (search ?? location.search));
      const verifier = sessionStorage.getItem(verifierKey);
      sessionStorage.removeItem(verifierKey);
      // An event invitation link also grants Calendar to whoever opens it.
      const invite = new URLSearchParams(location.search).get("invite") || undefined;
      const session = await request("exchange", { share: app !== "login", invite }, ticket, verifier);
      sessionStorage.setItem(sessionKey, session.token);
      if (session.hubToken) await broker("cm-sso-store", session.hubToken);
      return { email: session.email, admin: session.admin };
    }
    if (sessionStorage.getItem(sessionKey)) {
      try {
        return await request("account");
      } catch (error) {
        if (error.message !== "Sign in again.") throw error;
        sessionStorage.removeItem(sessionKey);
      }
    }
    if (app !== "login" && !sessionStorage.getItem(skipKey)) {
      const session = await broker("cm-sso-request");
      if (session?.token) {
        sessionStorage.setItem(sessionKey, session.token);
        return session;
      }
    }
    return null;
  }

  function clear() {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(verifierKey);
    sessionStorage.removeItem(returnKey);
    sessionStorage.setItem(skipKey, "1");
  }

  function navigationAccess() {
    if (app === "login" || sessionStorage.getItem(skipKey)) return Promise.resolve(null);
    return broker("cm-sso-navigation");
  }

  return { start, load, clear, request, navigationAccess };
})();
