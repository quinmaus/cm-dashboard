// Hands a finished sound to Video or Podcast in another tab. It goes from tab to tab and is never stored on the way.
// The other side is in that app's own code: it says when it is ready, takes the sound and answers.
const APPS = { Video: "https://video.charlesmaus.com", Podcast: "https://podcast.charlesmaus.com" };
const WAIT = 60000;

// Opens the app and starts listening right away, because it may be ready before the sound is.
export function openApp(name) {
  const home = APPS[name], tab = window.open(home + "/?from=audio", "_blank");
  if (!tab) return null;
  const other = { name, home, tab, ready: false, answer: null, stop: () => removeEventListener("message", receive) };
  function receive({ origin, source, data }) {
    if (origin !== home || source !== tab) return;
    if (data?.type === "cm-audio-ready") { other.ready = true; other.give?.(); }
    else if (["cm-audio-done", "cm-audio-error"].includes(data?.type) && data.id === other.id) other.answer?.(data);
  }
  addEventListener("message", receive);
  return other;
}
// The app asks again until it has the sound, and each answer has the same id, so it can't be added twice.
export function handOver(other, blob, name, signal) {
  other.id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const since = Date.now(), end = (done, value) => { clearInterval(timer); other.answer = other.give = null; done(value); };
    other.give = () => other.tab.postMessage({ type: "cm-audio", id: other.id, name: name.slice(0, 120), file: blob }, other.home);
    other.answer = data => data.type === "cm-audio-done" ? end(resolve) : end(reject, new Error(typeof data.message === "string" && data.message ? data.message.slice(0, 300) : other.name + " couldn’t use this sound."));
    const timer = setInterval(() => {
      if (signal.aborted) end(reject, new Error("Cancelled."));
      else if (other.tab.closed) end(reject, new Error("The " + other.name + " tab was closed before the sound got there."));
      else if (Date.now() - since > WAIT) end(reject, new Error(other.name + " didn’t answer. Download the sound instead, then add it in " + other.name + "."));
    }, 300);
    if (other.ready) other.give();
  });
}
