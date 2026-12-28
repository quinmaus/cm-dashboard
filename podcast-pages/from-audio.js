// Takes a finished sound from Audio studio in another tab. Audio studio's side is audio-pages/hand-over.js.
const STUDIO = "https://audio.charlesmaus.com";

// `arrived` gets the sound as a file, and returns why it can't be used, or "".
export function meetStudio(arrived, say) {
  if (new URLSearchParams(location.search).get("from") !== "audio") return;
  const studio = window.opener, done = () => history.replaceState(null, "", location.pathname), taken = new Map();
  if (!studio) { done(); return say("The sound couldn’t be passed on by itself. Download it in Audio studio, then add it to an episode here."); }
  let tries = 0;
  // Audio studio may still be making the sound, so keep saying that this tab is ready.
  const ask = () => { if (tries++ > 600) return clearInterval(asking); try { studio.postMessage({ type: "cm-audio-ready" }, STUDIO); } catch {} };
  const asking = setInterval(ask, 1000);
  addEventListener("message", ({ origin, source, data }) => {
    if (origin !== STUDIO || source !== studio || data?.type !== "cm-audio" || typeof data.id !== "string") return;
    clearInterval(asking);
    // It is offered again until it is answered, so the same one can arrive twice.
    if (!taken.has(data.id)) {
      const name = String(data.name || "Episode").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 116) || "Episode";
      taken.set(data.id, data.file instanceof Blob ? arrived(new File([data.file], name + ".mp3", { type: data.file.type })) : "That isn’t a sound.");
      done();
    }
    const problem = taken.get(data.id);
    source.postMessage(problem ? { type: "cm-audio-error", id: data.id, message: problem } : { type: "cm-audio-done", id: data.id }, STUDIO);
    if (problem) say(problem);
  });
  ask();
}
