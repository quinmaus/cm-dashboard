"use strict";
// Connection popup for CM Document. Gets a short-lived Google token with the
// limited drive.file scope and, when asked, shows Google's file picker.
// Picking a Doc grants CM Document access to that one file only.
(() => {
  const target = "https://document.charlesmaus.com";
  const googleDoc = "application/vnd.google-apps.document";
  const connect = document.getElementById("connect");
  const status = document.getElementById("message");
  document.getElementById("cancel").onclick = () => window.close();
  if (!window.opener || window.top !== window) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const nonce = params.get("nonce");
  if (!/^[a-f0-9-]{36}$/.test(nonce)) return;
  const all = params.get("access") === "all";
  const pick = params.get("pick") === "1";
  const hint = params.get("hint") || "";
  const scope = "https://www.googleapis.com/auth/" + (all ? "drive" : "drive.file");
  document.getElementById("purpose").textContent = pick
    ? "Choose a Google Doc to open in CM Document. CM Document only gets access to the Doc you choose."
    : all
      ? "Google grants full Drive access, including permission to delete files. CM Document only lists, opens and saves documents."
      : "Allow CM Document to open and save Google Docs that you create or choose with it. You can disconnect at any time.";
  if (pick) connect.textContent = "Choose from Google Drive";
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth || !window.CM_GMAIL_CLIENT_ID) {
    status.textContent = "Google sign-in could not load. Check your connection and reload.";
    return;
  }
  const send = (token, expires, file) => {
    window.opener.postMessage({type: "cm-document-drive", nonce, token, expires, file}, target);
    status.textContent = "Done. Returning to CM Document…";
    setTimeout(() => window.close(), 400);
  };
  function failed(error) {
    connect.disabled = false;
    status.textContent = error?.type === "popup_failed_to_open"
      ? "Your browser blocked Google's sign-in window. Allow popups for login.charlesmaus.com and retry."
      : "Drive access was not granted. Retry or cancel.";
  }
  function loadPicker() {
    return new Promise((resolve, reject) => {
      if (window.google?.picker) return resolve();
      const script = document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.onload = () => window.gapi.load("picker", {callback: resolve, onerror: reject, timeout: 15000, ontimeout: reject});
      script.onerror = reject;
      document.head.append(script);
    });
  }
  async function showPicker(token, expires) {
    status.textContent = "Opening Google Drive…";
    try { await loadPicker(); }
    catch {
      connect.disabled = false;
      status.textContent = "Google's file picker could not load. Check your connection and retry.";
      return;
    }
    const picker = window.google.picker;
    const view = new picker.DocsView(picker.ViewId.DOCUMENTS)
      .setMimeTypes(googleDoc).setMode(picker.DocsViewMode.LIST);
    const shared = new picker.DocsView(picker.ViewId.DOCUMENTS)
      .setMimeTypes(googleDoc).setMode(picker.DocsViewMode.LIST).setEnableDrives(true);
    const builder = new picker.PickerBuilder()
      .setTitle("Choose a Google Doc")
      .addView(view).addView(shared)
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(token)
      // The project number lets Google grant this app access to the picked file.
      .setAppId(window.CM_GMAIL_CLIENT_ID.split("-")[0])
      .setOrigin(location.origin)
      .setSize(Math.max(566, innerWidth - 20), Math.max(350, innerHeight - 20))
      .setCallback(data => {
        if (data.action === picker.Action.PICKED && data.docs?.[0]?.id) {
          send(token, expires, {id: data.docs[0].id});
        } else if (data.action === picker.Action.CANCEL) {
          window.close();
        }
      });
    if (window.CM_GOOGLE_API_KEY) builder.setDeveloperKey(window.CM_GOOGLE_API_KEY);
    builder.build().setVisible(true);
    status.textContent = "";
  }
  const client = oauth.initTokenClient({
    client_id: window.CM_GMAIL_CLIENT_ID, scope, include_granted_scopes: false,
    login_hint: hint, error_callback: failed,
    callback(result) {
      if (!result.access_token || !oauth.hasGrantedAllScopes(result, scope)) return failed();
      const expires = Number(result.expires_in);
      if (pick) showPicker(result.access_token, expires);
      else send(result.access_token, expires);
    }
  });
  connect.onclick = () => { connect.disabled = true; status.textContent = ""; client.requestAccessToken(); };
  cmSession.request("app-session", {target: "document"}).then(() => {
    connect.disabled = false;
  }).catch(error => { status.textContent = error.message; });
})();
