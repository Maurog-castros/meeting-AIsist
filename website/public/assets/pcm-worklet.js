// Asistente web — procesador de audio (AudioWorklet).
// Convierte cada fuente a PCM Int16 de 100 ms para el gateway STT.
//
// Micrófono: la segunda entrada lleva el audio de la llamada (pestaña
// compartida). El cancelador de eco del navegador solo conoce lo que
// reproduce esta página, no Meet/Zoom en otra pestaña o app, así que la voz
// del entrevistador sale por los parlantes y entra al micrófono. EchoGate
// silencia el micrófono mientras habla el entrevistador, salvo que tu voz
// suene claramente más fuerte que el eco esperado (hablas encima).
// Misma lógica que src/renderer/recorder-worklet.js (app de escritorio).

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
  class Pcm16 extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.gate = o.echoGate ? new EchoGate() : null;
      this.scratch = new Float32Array(128);
      this.buf = new Int16Array(1600);
      this.n = 0;
      this.sum = 0;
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
        const s = Math.max(-1, Math.min(1, ch[i]));
        this.sum += s * s;
        this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === this.buf.length) {
          this.port.postMessage({ pcm: this.buf.buffer, rms: Math.sqrt(this.sum / this.n) }, [this.buf.buffer]);
          this.buf = new Int16Array(1600);
          this.n = 0;
          this.sum = 0;
        }
      }
      return true;
    }
  }
  registerProcessor('pcm16', Pcm16);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { EchoGate, GATE };
