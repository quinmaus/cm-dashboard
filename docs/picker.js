"use strict";
// Google's file picker for the CM Apps editors. Choosing a file grants CM Apps
// access to that one file. The editor receives only the file's ID.
(async () => {
  const kinds = {
    document: { view: "DOCUMENTS", type: "application/vnd.google-apps.document", title: "Choose a Google Doc" },
    spreadsheet: { view: "SPREADSHEETS", type: "application/vnd.google-apps.spreadsheet", title: "Choose a Google Sheet" },
    presentation: { view: "PRESENTATIONS", type: "application/vnd.google-apps.presentation", title: "Choose a Google Slides file" },
    pdf: { view: "PDFS", type: "application/pdf", title: "Choose a PDF" },
    letters: { view: "DOCS", type: "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif", title: "Choose a PDF or photo" },
    compare: { view: "DOCS", type: "application/vnd.google-apps.document,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,text/plain", title: "Choose a document" },
    photo: { view: "DOCS_IMAGES", title: "Choose a photo" },
    video: { view: "DOCS_VIDEOS", title: "Choose a video" },
    audio: { view: "DOCS", type: "audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/mp4,audio/x-m4a,audio/m4a,audio/aac,audio/ogg,audio/opus,audio/flac,audio/x-flac,audio/webm,audio/aiff,audio/x-aiff", title: "Choose a sound" }
  };
  const status = document.getElementById("message");
  document.getElementById("cancel").onclick = () => window.close();
  if (!window.opener || window.top !== window) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const nonce = params.get("nonce"), name = params.get("kind"), app = params.get("app") || name;
  if (!/^[a-f0-9-]{36}$/.test(nonce) || !Object.hasOwn(kinds, name) || ![name, "flashcards"].includes(app)) return;
  const kind = kinds[name];
  const target = "https://" + app + ".charlesmaus.com";
  status.textContent = "Opening Google Drive…";
  try {
    const token = await cmSession.google("drive");
    if (!token) throw new Error("Connect Google Drive in the app first, then try again.");
    await new Promise((resolve, reject) => {
      const failed = () => reject(new Error("Google's file picker could not load. Check your connection and retry."));
      const script = document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.onload = () => window.gapi.load("picker", { callback: resolve, onerror: failed, timeout: 15000, ontimeout: failed });
      script.onerror = failed;
      document.head.append(script);
    });
    const picker = window.google.picker;
    // Photos and videos come in many types, so those views have no type to narrow them to.
    const view = () => {
      const files = new picker.DocsView(picker.ViewId[kind.view]).setMode(picker.DocsViewMode.LIST);
      return kind.type ? files.setMimeTypes(kind.type) : files;
    };
    const builder = new picker.PickerBuilder()
      .setTitle(kind.title)
      .addView(view()).addView(view().setEnableDrives(true))
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(token)
      // The project number lets Google grant this app access to the picked file.
      .setAppId(window.CM_GMAIL_CLIENT_ID.split("-")[0])
      .setOrigin(location.origin)
      .setSize(Math.max(566, innerWidth - 20), Math.max(350, innerHeight - 20))
      .setCallback(data => {
        if (data.action === picker.Action.PICKED && data.docs?.[0]?.id) {
          window.opener.postMessage({ type: "cm-drive-pick", nonce, id: data.docs[0].id }, target);
          status.textContent = "Done. Returning to the app…";
          setTimeout(() => window.close(), 400);
        } else if (data.action === picker.Action.CANCEL) window.close();
      });
    if (window.CM_GOOGLE_API_KEY) builder.setDeveloperKey(window.CM_GOOGLE_API_KEY);
    builder.build().setVisible(true);
    status.textContent = "";
  } catch (error) { status.textContent = error.message; }
})();
