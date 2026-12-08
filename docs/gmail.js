"use strict";

window.cmGmail = (() => {
  const scope = "https://www.googleapis.com/auth/gmail.send";
  let authorization;
  const clientId = window.CM_GMAIL_CLIENT_ID;
  if (clientId) {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    document.head.append(script);
  }

  function authorize(loginHint) {
    if (authorization?.expires > Date.now() + 30000) return Promise.resolve(authorization.token);
    const oauth = window.google?.accounts?.oauth2;
    if (!clientId || !oauth) return Promise.reject(new Error("Direct Gmail sending is unavailable. You can still send an in-app message."));
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Gmail authorization timed out. Try again.")), 60000);
      const finish = (callback, value) => { clearTimeout(timeout); callback(value); };
      const client = oauth.initTokenClient({
        client_id: clientId,
        scope,
        login_hint: loginHint,
        include_granted_scopes: false,
        callback: result => {
          if (result.error || !result.access_token || !oauth.hasGrantedAllScopes(result, scope)) {
            finish(reject, new Error("Gmail send permission was not granted."));
            return;
          }
          authorization = { token: result.access_token, expires: Date.now() + Number(result.expires_in) * 1000 };
          finish(resolve, authorization.token);
        },
        error_callback: () => finish(reject, new Error("Google sign-in was closed or blocked. Try again to authorize Gmail."))
      });
      try { client.requestAccessToken({ prompt: "" }); }
      catch { finish(reject, new Error("Could not start Gmail authorization.")); }
    });
  }

  function encode(value) {
    return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
  }

  async function send(token, to, body) {
    const wrapped = encode(body.replace(/\r?\n/g, "\r\n")).match(/.{1,76}/g).join("\r\n");
    const email = [
      "To: " + to, "Subject: Message from CM Apps", "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrapped
    ].join("\r\n");
    const raw = encode(email).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    let response;
    try {
      response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST", credentials: "omit", cache: "no-store",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }), signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw new Error("Gmail did not confirm delivery. Check your Sent folder before trying again.");
    }
    if (response.status === 401 || response.status === 403) {
      authorization = undefined;
      throw new Error("Gmail denied permission. Reconnect Gmail before retrying the email.");
    }
    if (!response.ok) {
      throw new Error(response.status >= 500 ? "Gmail did not confirm delivery. Check your Sent folder before trying again."
        : "Gmail rejected the email. You can retry the email separately.");
    }
  }

  function validRecipient(to) {
    return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(to);
  }

  return { authorize, send, validRecipient };
})();
