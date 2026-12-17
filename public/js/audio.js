// Microphone (or an audio file) to 16 kHz Int16 frames of 100 ms, plus helpers to package them.

/**
 * Starts capturing. onFrame(Int16Array, rms) gets a frame every 100 ms.
 * With `file` (a File or Blob), plays it through the same pipeline in real time instead of the mic.
 * Returns {stop(), done: Promise} where done resolves when a file finishes playing.
 */
/**
 * Makes the audio context inside the tap that starts listening: iOS and Chrome only let audio run
 * when it's made or resumed during a tap, before anything is awaited.
 */
export function primeAudio() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

export async function startCapture({ onFrame, file, ctx = primeAudio(), rate = 16000 }) {
  if (ctx.state === "suspended") await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
  await ctx.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
  const node = new AudioWorkletNode(ctx, "pcm-capture", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    processorOptions: { targetRate: rate },
  });
  node.port.onmessage = (e) => onFrame(new Int16Array(e.data.pcm), e.data.rms);
  // The worklet must be pulled by the graph; route it to a silent output.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);

  let stream = null;
  let source;
  let resolveDone;
  const done = new Promise((resolve) => (resolveDone = resolve));
  if (file) {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.onended = () => resolveDone("ended");
    source.connect(node);
    source.start();
  } else {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    source = ctx.createMediaStreamSource(stream);
    source.connect(node);
    stream.getAudioTracks()[0]?.addEventListener("ended", () => resolveDone("ended"));
  }

  return {
    done,
    async stop() {
      try {
        if (file) source.stop();
      } catch {}
      stream?.getTracks().forEach((t) => t.stop());
      node.port.onmessage = null;
      await ctx.close().catch(() => {});
      resolveDone("stopped");
    },
  };
}

export function int16ToBase64(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A WAV file (16 kHz mono 16-bit) holding the frames. */
export function framesToWav(frames) {
  const samples = frames.reduce((n, f) => n + f.length, 0);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const str = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, samples * 2, true);
  const out = new Int16Array(buffer, 44);
  let o = 0;
  for (const f of frames) {
    out.set(f, o);
    o += f.length;
  }
  return new Uint8Array(buffer);
}

/**
 * Cuts a stream of frames into utterances by loudness: a chunk starts at speech (with 300 ms
 * before it) and ends after `silenceMs` of quiet, or at `maxMs`. onChunk(frames) gets each.
 */
export function createChunker({ onChunk, silenceMs = 700, maxMs = 12000, minSpeechMs = 400 }) {
  let floor = 0.004;
  let chunk = null;
  let speechFrames = 0;
  let quietFrames = 0;
  const preroll = [];
  return {
    push(frame, rms) {
      // Track the noise floor slowly, and only from quiet frames.
      if (!chunk) floor = floor * 0.95 + Math.min(rms, floor * 2) * 0.05;
      const loud = rms > Math.max(0.012, floor * 3);
      if (!chunk) {
        preroll.push(frame);
        if (preroll.length > 3) preroll.shift();
        if (loud) {
          chunk = [...preroll];
          preroll.length = 0;
          speechFrames = 1;
          quietFrames = 0;
        }
        return;
      }
      chunk.push(frame);
      if (loud) {
        speechFrames++;
        quietFrames = 0;
      } else quietFrames++;
      if (quietFrames * 100 >= silenceMs || chunk.length * 100 >= maxMs) this.flush();
    },
    flush() {
      if (chunk && speechFrames * 100 >= minSpeechMs) onChunk(chunk);
      chunk = null;
      speechFrames = 0;
      quietFrames = 0;
    },
  };
}

/** Plays 24 kHz Int16 PCM chunks back to back (Gemini Live's spoken output). */
export function createPlayer() {
  let ctx = null;
  let at = 0;
  return {
    play(base64) {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      const bin = atob(base64);
      const pcm = new Int16Array(bin.length / 2);
      for (let i = 0; i < pcm.length; i++) {
        const lo = bin.charCodeAt(i * 2);
        const hi = bin.charCodeAt(i * 2 + 1);
        pcm[i] = (hi << 8) | lo;
      }
      const buf = ctx.createBuffer(1, pcm.length, 24000);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      at = Math.max(at, ctx.currentTime + 0.05);
      src.start(at);
      at += buf.duration;
    },
    interrupt() {
      if (ctx) {
        ctx.close().catch(() => {});
        ctx = null;
        at = 0;
      }
    },
  };
}
