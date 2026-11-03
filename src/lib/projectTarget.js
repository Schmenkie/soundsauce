/**
 * The project you're working on — one tempo and key, shared by the Lab, the Calculator
 * and Find a sample.
 *
 * It lives under the Calculator's old key so an existing target carries over. /calc
 * stores a `trackId` alongside it, so writes merge rather than replace.
 */

import { camelotOf } from '../utils/remixMath';

export const TARGET_KEY = 'soundsauce_calc_target';

export const DEFAULT_TARGET = { bpm: 128, key: 'C', mode: 'minor' };

function readRaw() {
  try {
    return JSON.parse(localStorage.getItem(TARGET_KEY) || 'null') || {};
  } catch {
    return {};
  }
}

/** The project's tempo and key, with the defaults filled in. */
export function readProjectTarget() {
  const saved = readRaw();
  return {
    bpm: Number(saved.bpm) || DEFAULT_TARGET.bpm,
    key: saved.key || DEFAULT_TARGET.key,
    mode: saved.mode === 'major' ? 'major' : 'minor',
  };
}

/**
 * Merge a change in, leaving anything else stored under the key alone.
 * @param {{bpm?: number, key?: string, mode?: string}} patch
 */
export function writeProjectTarget(patch) {
  const next = { ...readRaw(), ...patch };
  try {
    localStorage.setItem(TARGET_KEY, JSON.stringify(next));
  } catch { /* private window, quota — the target is a convenience, not state */ }
  return next;
}

/** The Camelot code the matching actually runs on. */
export function targetCamelot(target) {
  return camelotOf(target) || null;
}

/** "128 BPM · C minor · 5A" — the one-line readout. */
export function describeTarget(target) {
  if (!target) return '—';
  const code = targetCamelot(target);
  return `${Math.round(target.bpm)} BPM · ${target.key} ${target.mode}${code ? ` · ${code}` : ''}`;
}
