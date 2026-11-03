import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The worker has no imports precisely so it can be evaluated like this (see scripts/key-bench.mjs).
const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../workers/audio.worker.js'), 'utf8');
const { detectBPM, foldBpm } = new Function('self', `${src.slice(0, src.indexOf('self.onmessage'))}\nreturn { detectBPM, foldBpm };`)({ postMessage() {} });

const SR = 22050;
/** A kick-ish click track: a decaying 60 Hz thump on every beat, a hat on the off-beats. */
function clickTrack(bpm, seconds = 40) {
  const x = new Float32Array(SR * seconds);
  const period = 60 / bpm;
  for (let t = 0; t < seconds; t += period) {
    const k = Math.round(t * SR);
    for (let i = 0; i < SR * 0.12 && k + i < x.length; i++) {
      x[k + i] += Math.sin(2 * Math.PI * 60 * i / SR) * Math.exp(-i / (SR * 0.03));
    }
    const h = Math.round((t + period / 2) * SR);
    for (let i = 0; i < SR * 0.02 && h + i < x.length; i++) {
      x[h + i] += 0.2 * (Math.random() * 2 - 1) * Math.exp(-i / (SR * 0.004));
    }
  }
  return x;
}

describe('detectBPM', () => {
  it('reads tempos between the old autocorrelation steps (the 132 that came out as 130)', () => {
    for (const bpm of [124, 128, 132, 142.86]) {
      expect(detectBPM(clickTrack(bpm), SR).bpm).toBeCloseTo(bpm, 0);
    }
  });

  it('never reports house at half time', () => {
    const r = detectBPM(clickTrack(128), SR);
    expect(r.bpm).toBeGreaterThanOrEqual(90);
    expect(r.halfTempo).toBeCloseTo(r.bpm / 2, 1);
  });

  it('returns null for silence', () => {
    expect(detectBPM(new Float32Array(SR * 10), SR)).toBeNull();
  });
});

describe('foldBpm', () => {
  it('folds into [90, 180)', () => {
    expect(foldBpm(64)).toBe(128);
    expect(foldBpm(71.5)).toBe(143);
    expect(foldBpm(256)).toBe(128);
    expect(foldBpm(93)).toBe(93);
    expect(foldBpm(0)).toBe(0);
  });
});
