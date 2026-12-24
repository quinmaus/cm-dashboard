"use strict";

window.cmGmail = (() => {
  const authorize = () => cmSession.allowGoogle("send");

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
      cmSession.forgetGoogle("send");
      throw new Error("Gmail did not accept the request.");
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
