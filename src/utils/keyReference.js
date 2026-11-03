/**
 * A reference chord, for checking a key by ear.
 *
 * The key detector is right about 65% of the time and in the right neighbourhood 87%,
 * and confidence doesn't reliably separate the two — so the cheapest way to catch a
 * wrong key is to play its triad against the record and listen.
 *
 * Deliberately plain: a soft triad, no attack, so it sits under the track rather than
 * competing with it.
 */

import { noteIndex } from './remixMath';

/** C3 as MIDI, which puts a triad under most vocals without muddying the bass. */
const ROOT_MIDI = 48;

const midiToHz = m => 440 * Math.pow(2, (m - 69) / 12);

/** Root, third (minor or major) and fifth. */
export function triadMidi({ key, mode }) {
  const pc = noteIndex(key);
  if (pc < 0) return null;
  const root = ROOT_MIDI + pc;
  return [root, root + (mode === 'minor' ? 3 : 4), root + 7];
}

/**
 * Play the triad. Returns a function that stops it early; it also fades out on its own.
 *
 * @param {{key: string, mode: string}} keyInfo
 * @param {{seconds?: number, gain?: number}} [options]
 * @returns {() => void}
 */
export function playKeyReference(keyInfo, { seconds = 2.5, gain = 0.12 } = {}) {
  const notes = triadMidi(keyInfo);
  if (!notes) return () => {};

  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return () => {};
  const ctx = new Ctx();
  const now = ctx.currentTime;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, now);
  master.gain.linearRampToValueAtTime(gain, now + 0.08);
  master.gain.setValueAtTime(gain, now + seconds - 0.4);
  master.gain.linearRampToValueAtTime(0, now + seconds);
  master.connect(ctx.destination);

  const oscs = notes.map((midi, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToHz(midi), now);
    const voice = ctx.createGain();
    // The root carries; the upper voices sit back so the chord reads as one sound.
    voice.gain.setValueAtTime(i === 0 ? 1 : 0.6, now);
    osc.connect(voice);
    voice.connect(master);
    osc.start(now);
    osc.stop(now + seconds + 0.05);
    return osc;
  });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ctx.close().catch(() => {});
  };
  setTimeout(close, (seconds + 0.2) * 1000);

  return () => {
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + 0.06);
      oscs.forEach(o => o.stop(t + 0.08));
    } catch { /* already stopped */ }
    setTimeout(close, 150);
  };
}
