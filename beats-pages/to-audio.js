// Hands finished sounds to Audio studio in another tab. They go from tab to tab and are never stored anywhere.
// Audio studio's side is in its own code: it says when it is ready, takes the sounds and answers.
const STUDIO = "https://audio.charlesmaus.com";
const WAIT = 60000;

// Opens Audio studio and starts listening right away, because it may be ready before the sounds are.
export function openStudio() {
  const tab = window.open(STUDIO + "/?from=beats", "_blank");
  if (!tab) return null;
  const studio = { tab, ready: false, answer: null, stop: () => removeEventListener("message", receive) };
  function receive({ origin, source, data }) {
    if (origin !== STUDIO || source !== tab) return;
    if (data?.type === "cm-beats-ready") { studio.ready = true; studio.give?.(); }
    else if (["cm-beats-done", "cm-beats-error"].includes(data?.type) && data.id === studio.id) studio.answer?.(data);
  }
  addEventListener("message", receive);
  return studio;
}
// Audio studio asks again until it has the sounds, and each answer has the same id, so they can't be added twice.
export function handOver(studio, name, files, signal) {
  studio.id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const since = Date.now(), end = (done, value) => { clearInterval(timer); studio.answer = studio.give = null; done(value); };
    studio.give = () => studio.tab.postMessage({ type: "cm-beats", id: studio.id, name, files }, STUDIO);
    studio.answer = data => data.type === "cm-beats-done" ? end(resolve) : end(reject, new Error(typeof data.message === "string" && data.message ? data.message.slice(0, 300) : "Audio studio couldn’t use this beat."));
    const timer = setInterval(() => {
      if (signal.aborted) end(reject, new Error("Cancelled."));
      else if (studio.tab.closed) end(reject, new Error("The Audio studio tab was closed before the beat got there."));
      else if (Date.now() - since > WAIT) end(reject, new Error("Audio studio didn’t answer. Download the sound instead, then open it in Audio studio."));
    }, 300);
    if (studio.ready) studio.give();
  });
}
