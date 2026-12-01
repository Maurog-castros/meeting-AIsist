'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// Desktop worklet and the website's copy must behave the same.
const IMPLS = {
  desktop: require('../src/renderer/recorder-worklet').EchoGate,
  web: require('../website/public/assets/pcm-worklet').EchoGate,
};

const N = 128;
// Deterministic "speech-like" noise.
function noise(seed, amp) {
  let x = seed >>> 0 || 1;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    out[i] = ((x >>> 0) / 0xffffffff * 2 - 1) * amp;
  }
  return out;
}
const level = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);

// Runs `blocks` blocks; mic = echo of the reference (delayed by `delay` blocks,
// scaled by `coupling`) + own voice. Returns the mic level of the last 20 blocks.
function run(gate, { blocks, refAmp, coupling, voiceAmp = 0, delay = 10, seed = 1 }) {
  const refs = [];
  let out = 0;
  for (let b = 0; b < blocks; b++) {
    const ref = noise(seed * 7919 + b, refAmp);
    refs.push(ref);
    const past = refs[b - delay];
    const voice = voiceAmp ? noise(seed * 104729 + b, voiceAmp) : null;
    const mic = new Float32Array(N);
    for (let i = 0; i < N; i++) mic[i] = (past ? past[i] * coupling : 0) + (voice ? voice[i] : 0) + (Math.random() - 0.5) * 2e-4;
    gate.process(mic, [ref]);
    if (b >= blocks - 20) out += level(mic) / 20;
  }
  return out;
}

for (const [name, EchoGate] of Object.entries(IMPLS)) {
  test(name + ': mutes the interviewer leaking into the mic through the speakers', () => {
    const g = new EchoGate();
    const leaked = run(g, { blocks: 400, refAmp: 0.2, coupling: 0.25 });
    assert.ok(leaked < 0.002, `echo should be muted, got ${leaked}`);
  });

  test(name + ': lets your voice through when the interviewer is silent', () => {
    const g = new EchoGate();
    const v = run(g, { blocks: 200, refAmp: 0, coupling: 0.25, voiceAmp: 0.1 });
    assert.ok(v > 0.05, `voice should pass, got ${v}`);
  });

  test(name + ': lets your voice through when you talk over the interviewer', () => {
    const g = new EchoGate();
    run(g, { blocks: 400, refAmp: 0.2, coupling: 0.1 }); // learn the echo level first
    const v = run(g, { blocks: 200, refAmp: 0.2, coupling: 0.1, voiceAmp: 0.15, seed: 3 });
    assert.ok(v > 0.08, `voice over echo should pass, got ${v}`);
  });

  test(name + ': with headphones (no echo) your voice is not muted', () => {
    const g = new EchoGate();
    run(g, { blocks: 300, refAmp: 0.2, coupling: 0 });
    const v = run(g, { blocks: 200, refAmp: 0.2, coupling: 0, voiceAmp: 0.03, seed: 5 });
    assert.ok(v > 0.015, `quiet voice should pass, got ${v}`);
  });

  test(name + ': without a reference the mic is untouched', () => {
    const g = new EchoGate();
    const mic = noise(9, 0.1);
    const before = level(mic);
    for (let b = 0; b < 50; b++) g.process(mic, []);
    assert.ok(Math.abs(level(mic) - before) < 1e-6);
  });
}
