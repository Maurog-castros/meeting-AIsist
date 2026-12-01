// Audio thread: turns the mono Float32 input into ready-to-send Int16 frames
// (~200 ms, transferred without copying) plus a level reading every ~100 ms.
// The engine calls process() every 128 samples; posting each of those blocks
// woke the page ~125 times a second per source and kept the CPU busy (slow
// Macs during long meetings).
//
// Microphone only: a second input carries the system audio (the interviewer).
// Chromium's echo canceller only knows what this page plays, not Zoom/Meet,
// so the interviewer coming out of the speakers leaks into the mic. EchoGate
// mutes the mic while the interviewer talks unless the mic is clearly louder
// than the echo expected from them (you talking over them).

// One block = 128 samples (8 ms at 16 kHz).
const GATE = {
  windowBlocks: 60, // ~480 ms peak window: covers speaker + Bluetooth latency and room reverb
  refMin: 0.004, // system audio below this (~-48 dBFS) is silence
  initialCoupling: 0.3, // assumed mic/system level ratio until learned
  couplingDown: 0.02, // learns a lower echo level fast (~0.4 s)
  couplingUp: 0.0005, // and a higher one slowly (~16 s), so your voice does not teach it
  minCoupling: 0.002,
  maxCoupling: 4,
  talkFactor: 3, // mic ~10 dB above the expected echo = you are speaking
  noiseFactor: 3, // and well above the mic's own noise floor
  holdBlocks: 40, // keep the mic open ~320 ms after your voice
  closedGain: 0, // gain while only the interviewer is heard
  openStep: 1 / 40, // per sample: opens in ~2.5 ms
  closeStep: 1 / 480, // closes in ~30 ms
};

function rms(chs, n) {
  let s = 0;
  let c = 0;
  for (const ch of chs) {
    if (!ch) continue;
    for (let i = 0; i < n; i++) s += ch[i] * ch[i];
    c += n;
  }
  return c ? Math.sqrt(s / c) : 0;
}

class PeakWindow {
  constructor(size) {
    this.buf = new Float32Array(size);
    this.i = 0;
  }
  push(v) {
    this.buf[this.i] = v;
    this.i = (this.i + 1) % this.buf.length;
    let m = 0;
    for (let k = 0; k < this.buf.length; k++) if (this.buf[k] > m) m = this.buf[k];
    return m;
  }
}

class EchoGate {
  constructor(opts) {
    this.o = Object.assign({}, GATE, opts || {});
    this.ref = new PeakWindow(this.o.windowBlocks);
    this.mic = new PeakWindow(this.o.windowBlocks >> 2); // ~120 ms: reacts quickly to your voice
    this.coupling = this.o.initialCoupling;
    this.noise = 0.001;
    this.hold = 0;
    this.gain = 1;
    this.closedBlocks = 0;
  }
  // mic: Float32Array (modified in place); refChannels: array of Float32Array or empty.
  // Returns true when the block was (at least partly) muted.
  process(mic, refChannels) {
    const o = this.o;
    const n = mic.length;
    const micRms = rms([mic], n);
    // Noise floor: follows quiet moments fast, loud ones slowly.
    this.noise += (micRms - this.noise) * (micRms < this.noise ? 0.05 : 0.0005);
    if (this.noise < 1e-5) this.noise = 1e-5;
    const refEnv = this.ref.push(refChannels && refChannels.length ? rms(refChannels, n) : 0);
    const micEnv = this.mic.push(micRms);
    let target = 1;
    if (refEnv >= o.refMin) {
      const expected = this.coupling * refEnv;
      const talking = micEnv > expected * o.talkFactor && micEnv > this.noise * o.noiseFactor;
      if (talking) this.hold = o.holdBlocks;
      else {
        // Learn how loud the interviewer is in the mic (only while you are silent).
        const ratio = micEnv / refEnv;
        this.coupling += (ratio - this.coupling) * (ratio < this.coupling ? o.couplingDown : o.couplingUp);
        if (this.coupling < o.minCoupling) this.coupling = o.minCoupling;
        if (this.coupling > o.maxCoupling) this.coupling = o.maxCoupling;
      }
      if (this.hold > 0) this.hold--;
      else target = o.closedGain;
    } else if (this.hold > 0) this.hold--;
    let g = this.gain;
    for (let i = 0; i < n; i++) {
      if (g < target) g = Math.min(target, g + o.openStep);
      else if (g > target) g = Math.max(target, g - o.closeStep);
      mic[i] *= g;
    }
    this.gain = g;
    const muted = target < 1;
    if (muted) this.closedBlocks++;
    return muted;
  }
}

if (typeof registerProcessor === 'function') {
  class RecorderWorklet extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.frame = o.frameSamples || 3200;
      this.levelEvery = o.levelSamples || 1600;
      this.gate = o.echoGate ? new EchoGate() : null;
      this.scratch = new Float32Array(128);
      this.buf = new Int16Array(this.frame);
      this.n = 0;
      this.sum = 0;
      this.count = 0;
      this.port.onmessage = (ev) => {
        if (ev.data && 'echoGate' in ev.data) this.gate = ev.data.echoGate ? this.gate || new EchoGate() : null;
      };
    }
    process(inputs) {
      let ch = inputs[0] && inputs[0][0];
      if (!ch) return true;
      if (this.gate) {
        if (this.scratch.length !== ch.length) this.scratch = new Float32Array(ch.length);
        this.scratch.set(ch);
        ch = this.scratch;
        this.gate.process(ch, inputs[1] || []);
      }
      for (let i = 0; i < ch.length; i++) {
        let v = ch[i];
        v = v < -1 ? -1 : v > 1 ? 1 : v;
        this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        this.sum += v * v;
        if (this.n === this.frame) {
          const out = this.buf.buffer;
          this.port.postMessage({ pcm: out }, [out]);
          this.buf = new Int16Array(this.frame);
          this.n = 0;
        }
      }
      this.count += ch.length;
      if (this.count >= this.levelEvery) {
        this.port.postMessage({ level: Math.sqrt(this.sum / this.count) });
        this.sum = 0;
        this.count = 0;
      }
      return true;
    }
  }
  registerProcessor('recorder-worklet', RecorderWorklet);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { EchoGate, GATE };
