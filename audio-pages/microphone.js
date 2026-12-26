// Hands the microphone's sound to the page, with the moment each piece was heard on the sound card's clock.
registerProcessor("cm-microphone", class extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(2048); this.count = 0; }
  process([input]) {
    if (!input[0]) return true;
    this.held.set(input[0], this.count);
    this.count += input[0].length;
    if (this.count + 128 > this.held.length) {
      this.port.postMessage({ data: this.held.slice(0, this.count), end: currentFrame + input[0].length });
      this.count = 0;
    }
    return true;
  }
});
