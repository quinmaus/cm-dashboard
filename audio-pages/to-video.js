// Hands a finished sound to Video in another tab. It goes from tab to tab and is never stored anywhere.
// Video's side is in its own code: it says when it is ready, takes the sound and answers.
const VIDEO = "https://video.charlesmaus.com";
const WAIT = 60000;

// Opens Video and starts listening right away, because it may be ready before the sound is.
export function openVideo() {
  const tab = window.open(VIDEO + "/?from=audio", "_blank");
  if (!tab) return null;
  const video = { tab, ready: false, answer: null, stop: () => removeEventListener("message", receive) };
  function receive({ origin, source, data }) {
    if (origin !== VIDEO || source !== tab) return;
    if (data?.type === "cm-audio-ready") { video.ready = true; video.give?.(); }
    else if (["cm-audio-done", "cm-audio-error"].includes(data?.type) && data.id === video.id) video.answer?.(data);
  }
  addEventListener("message", receive);
  return video;
}
// Video asks again until it has the sound, and each answer has the same id, so it can't be added twice.
export function handOver(video, blob, name, signal) {
  video.id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const since = Date.now(), end = (done, value) => { clearInterval(timer); video.answer = video.give = null; done(value); };
    video.give = () => video.tab.postMessage({ type: "cm-audio", id: video.id, name: name.slice(0, 120), file: blob }, VIDEO);
    video.answer = data => data.type === "cm-audio-done" ? end(resolve) : end(reject, new Error(typeof data.message === "string" && data.message ? data.message.slice(0, 300) : "Video couldn’t use this sound."));
    const timer = setInterval(() => {
      if (signal.aborted) end(reject, new Error("Cancelled."));
      else if (video.tab.closed) end(reject, new Error("The Video tab was closed before the sound got there."));
      else if (Date.now() - since > WAIT) end(reject, new Error("Video didn’t answer. Download the sound instead, then add it in Video."));
    }, 300);
    if (video.ready) video.give();
  });
}
