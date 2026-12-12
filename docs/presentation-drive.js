"use strict";
(() => {
  const target = "https://presentation.charlesmaus.com";
  const connect = document.getElementById("connect");
  const status = document.getElementById("message");
  document.getElementById("cancel").onclick = () => window.close();
  if (!window.opener || window.top !== window) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const nonce = params.get("nonce");
  if (!/^[a-f0-9-]{36}$/.test(nonce)) return;
  const all = params.get("access") === "all";
  const scope = "https://www.googleapis.com/auth/" + (all ? "drive" : "drive.file");
  document.getElementById("purpose").textContent = all
    ? "Browse existing Google Slides. Google grants full Drive access, including permission to delete files. CM Presentation only lists, opens and saves presentations. Cancel to keep limited access."
    : "Allow CM Presentation to open and save files created with this app. You can disconnect at any time.";
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth || !window.CM_GMAIL_CLIENT_ID) {
    status.textContent = "Google sign-in could not load. Check your connection and reload.";
    return;
  }
  function failed() {
    connect.disabled = false;
    status.textContent = "Drive access was not granted. Retry or cancel.";
  }
  const client = oauth.initTokenClient({
    client_id: window.CM_GMAIL_CLIENT_ID, scope, include_granted_scopes: false,
    error_callback: failed,
    callback(result) {
      if (!result.access_token || !oauth.hasGrantedAllScopes(result, scope)) return failed();
      window.opener.postMessage({ type: "cm-presentation-drive", nonce, token: result.access_token,
        expires: Number(result.expires_in) }, target);
      status.textContent = "Connected. Return to CM Presentation.";
      setTimeout(() => window.close(), 500);
    }
  });
  connect.onclick = () => { connect.disabled = true; client.requestAccessToken(); };
  cmSession.request("app-session", { target: "presentation" }).then(() => {
    connect.disabled = false;
  }).catch(error => { status.textContent = error.message; });
})();
