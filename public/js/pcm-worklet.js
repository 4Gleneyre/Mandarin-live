// Turns whatever rate the audio context runs at into 16 kHz (or targetRate) mono Int16 frames of 100 ms,
// each posted with its loudness (RMS, 0..1).
class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const target = options?.processorOptions?.targetRate || 16000;
    this.ratio = sampleRate / target;
    this.size = Math.round(target / 10);
    this.pos = 0; // fractional read position into the incoming stream
    this.frame = new Int16Array(this.size);
    this.filled = 0;
    this.sumSq = 0;
    this.prev = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channels = input.length;
    const n = input[0].length;
    // Mix down to mono.
    const mono = new Float32Array(n);
    for (let c = 0; c < channels; c++) {
      const data = input[c];
      for (let i = 0; i < n; i++) mono[i] += data[i] / channels;
    }
    // Linear-interpolation resample to 16 kHz.
    while (this.pos < n) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      const a = i === 0 && frac < 0 ? this.prev : mono[i];
      const b = i + 1 < n ? mono[i + 1] : mono[i];
      const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
      this.frame[this.filled++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      this.sumSq += s * s;
      if (this.filled === this.frame.length) {
        const rms = Math.sqrt(this.sumSq / this.frame.length);
        this.port.postMessage({ pcm: this.frame.buffer, rms }, [this.frame.buffer]);
        this.frame = new Int16Array(this.size);
        this.filled = 0;
        this.sumSq = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= n;
    this.prev = mono[n - 1];
    return true;
  }
}

registerProcessor("pcm-capture", PcmCapture);
