// Turns the microphone's sound into 16,000 samples a second, in pieces of a tenth of a second.
class Microphone extends AudioWorkletProcessor {
  piece = new Float32Array(1600);
  filled = 0;
  // Where the next sample is taken from, counted in this browser's own samples.
  step = sampleRate / 16000;
  sum = 0;
  count = 0;
  left = this.step;
  process([input]) {
    for (const sample of input[0] || []) {
      // Each new sample is the average of the ones it replaces.
      this.sum += sample;
      this.count++;
      this.left--;
      while (this.left <= 0) {
        this.left += this.step;
        this.piece[this.filled++] = this.count ? this.sum / this.count : sample;
        if (this.left > 0) this.sum = this.count = 0;
        if (this.filled === 1600) {
          this.port.postMessage(this.piece);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("cm-walkie", Microphone);
