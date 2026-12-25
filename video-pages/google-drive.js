// Google Drive connection shared by Document, Spreadsheet and Presentation.
// Permission comes from the CM Apps sign-in, so it normally needs no prompt.
const hub = "https://login.charlesmaus.com";
const offKey = "cm-drive.off";
let on = false;

export const connected = () => on;
const paused = () => { try { return localStorage.getItem(offKey) === "1"; } catch { return false; } };

// Connects without asking. False when Drive was disconnected here or not allowed yet.
export async function resume() {
  if (!on && !paused()) on = Boolean(await window.cmSession.google("drive"));
  return on;
}
// Connects from a click, asking Google for permission only if it is missing.
export async function connect() {
  await window.cmSession.allowGoogle("drive");
  try { localStorage.removeItem(offKey); } catch {}
  on = true;
}
export function lock() { on = false; }
export function disconnect() {
  on = false;
  try { localStorage.setItem(offKey, "1"); } catch {}
}
// A current access token, or null when permission is needed again.
export async function token() {
  const value = on && await window.cmSession.google("drive");
  if (!value) on = false;
  return value || null;
}
// Google refused the token. The next token() call gets a new one.
export function refused() { window.cmSession.forgetGoogle("drive"); }

// Shows Google's file picker and resolves with the chosen file's ID, or null.
// Choosing a file gives CM Apps access to that one file.
export async function pick(kind) {
  if (!on) await connect();
  const nonce = crypto.randomUUID();
  const popup = window.open(hub + "/picker.html#" + new URLSearchParams({nonce, kind}), "_blank", "popup,width=920,height=680");
  if (!popup) throw Error("Your browser blocked the Google Drive window. Allow popups for this site and try again.");
  return new Promise(resolve => {
    const finish = id => { clearInterval(timer); removeEventListener("message", receive); resolve(id); };
    const deadline = Date.now() + 600000;
    const timer = setInterval(() => { if (popup.closed || Date.now() > deadline) finish(null); }, 800);
    function receive({origin, source, data}) {
      if (origin === hub && source === popup && data?.type === "cm-drive-pick" && data.nonce === nonce &&
          typeof data.id === "string") finish(data.id);
    }
    addEventListener("message", receive);
  });
}
