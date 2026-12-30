"use strict";

// Reads barcodes with the camera. The same as inventory-pages/camera.js, plus a button for the camera on the other side,
// because a kiosk on a stand often has only its front camera free. The reader (zxing.js and zxing_reader.wasm, MIT license, from the
// zxing-wasm package 3.1.9) is loaded the first time, because iPhones have no reader of their own.
window.cmCamera = (() => {
  const dialog = document.getElementById("camera");
  const video = dialog.querySelector("video");
  const note = document.getElementById("camera-note");
  const light = document.getElementById("camera-light");
  const formats = ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "QRCode", "DataMatrix"];
  const flip = document.getElementById("camera-flip");
  let facing = "environment";
  try { facing = localStorage.getItem("cm-kiosk.camera") === "user" ? "user" : "environment"; } catch { /* It starts with the back camera. */ }
  const canvas = document.createElement("canvas");
  const paper = canvas.getContext("2d", { willReadFrequently: true });
  let stream, sound, loading, opening = 0;

  function signal(good) {
    navigator.vibrate?.(good ? 60 : [100, 60, 100]);
    if (sound?.state !== "running") return;
    const tone = sound.createOscillator(), volume = sound.createGain(), now = sound.currentTime;
    tone.frequency.value = good ? 880 : 220;
    volume.gain.setValueAtTime(.15, now);
    volume.gain.exponentialRampToValueAtTime(.001, now + .2);
    tone.connect(volume).connect(sound.destination);
    tone.start(now);
    tone.stop(now + .22);
  }

  function reader() {
    loading ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "zxing.js?v=3.1.9";
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error()); };
      document.head.append(script);
    }).then(() => ZXingWASM.prepareZXingModule({
      overrides: { locateFile: name => name + "?v=3.1.9" }, fireImmediately: true
    })).catch(() => {
      loading = undefined;
      throw new Error("The barcode reader couldn’t load. Check your connection and try again.");
    });
    return loading;
  }

  async function read() {
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    paper.drawImage(video, 0, 0, canvas.width, canvas.height);
    const results = await ZXingWASM.readBarcodes(paper.getImageData(0, 0, canvas.width, canvas.height),
      { formats, tryHarder: true, maxNumberOfSymbols: 4 });
    // With several in view, the one closest to the middle is meant.
    const away = ({ position: { topLeft, bottomRight } }) =>
      Math.hypot((topLeft.x + bottomRight.x - canvas.width) / 2, (topLeft.y + bottomRight.y - canvas.height) / 2);
    return results.filter(result => result.isValid && result.text).sort((a, b) => away(a) - away(b))[0]?.text;
  }

  function stop() {
    stream?.getTracks().forEach(track => track.stop());
    stream = video.srcObject = null;
  }

  async function connect(mine) {
    stop();
    light.hidden = true;
    const next = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    // It was closed while the browser was asking.
    if (mine !== opening) return next.getTracks().forEach(track => track.stop());
    stream = video.srcObject = next;
    video.classList.toggle("is-front", facing === "user");
    await video.play().catch(() => {});
    light.hidden = !next.getVideoTracks()[0].getCapabilities?.().torch;
    light.setAttribute("aria-pressed", "false");
  }

  // `scanned` gets each barcode and answers { text, good, more }. The camera stays open while `more` is true.
  async function open(scanned) {
    const mine = ++opening;
    note.textContent = "Starting the camera…";
    dialog.showModal();
    // Browsers allow sound only after a tap, such as “Use camera”.
    try { sound ||= new AudioContext(); sound.resume(); } catch { /* It works without sound. */ }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotFoundError");
      await Promise.all([connect(mine), reader()]);
    } catch (error) {
      if (mine !== opening) return;
      stop();
      note.textContent = error.name === "NotAllowedError" ? "The camera is turned off for this site. Allow it in your browser’s settings, or type the barcode."
        : error.name === "NotFoundError" || error.name === "OverconstrainedError" ? "No camera was found. Type the barcode, or use a handheld scanner."
        : error.name === "NotReadableError" ? "Another app is using the camera. Close it and try again."
        : error.message || "The camera couldn’t start. Type the barcode instead.";
      return;
    }
    if (mine !== opening) return;
    note.textContent = "Point the camera at a barcode";
    let last, lastSeen = 0, maybe;
    while (mine === opening) {
      await new Promise(resolve => setTimeout(resolve, 90));
      if (!stream || !video.videoWidth || document.hidden) continue;
      const code = await read().catch(error => { console.warn(error); });
      if (mine !== opening || !code) { maybe = undefined; continue; }
      const now = Date.now();
      // The same barcode counts again only after it left the picture.
      if (code === last && now - lastSeen < 1000) { lastSeen = now; continue; }
      // Two pictures have to agree, so a blurry one can't give a wrong number.
      if (code !== maybe) { maybe = code; continue; }
      maybe = undefined;
      last = code;
      lastSeen = now;
      const answer = scanned(code);
      signal(answer.good);
      if (!answer.more) return dialog.close();
      note.textContent = answer.text;
    }
  }

  light.onclick = async () => {
    const on = light.getAttribute("aria-pressed") !== "true";
    try {
      await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
      light.setAttribute("aria-pressed", String(on));
    } catch { light.hidden = true; }
  };
  flip.onclick = async () => {
    if (flip.disabled) return;
    flip.disabled = true;
    facing = facing === "user" ? "environment" : "user";
    try { localStorage.setItem("cm-kiosk.camera", facing); } catch { /* It lasts until the page closes. */ }
    try { await connect(opening); } catch { note.textContent = "That camera couldn’t start. Switch back, or look the item up."; }
    flip.disabled = false;
  };
  document.getElementById("camera-done").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { opening++; stop(); });
  // Phones stop the camera while another app is open.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && dialog.open && stream?.getVideoTracks()[0].readyState === "ended") connect(opening).catch(() => dialog.close());
  });
  return { open };
})();
