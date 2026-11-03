// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  DETECTOR_VERSIONS,
  staleFields,
  isStale,
  indexStats,
  MAX_ATTEMPTS,
} from '../../helper/library.mjs';

/** A row as the batch writes it today. */
const fresh = (over = {}) => ({
  id: 'a', bpm: 128, camelot: '8A', key: 'A', mode: 'minor',
  detector: { ...DETECTOR_VERSIONS }, ...over,
});

describe('detector versions', () => {
  it('a row with no detector field came from the first of everything', () => {
    // The 541 rows analysed on Oct 27 look exactly like this.
    const row = { bpm: 100, camelot: '10B', key: 'D', mode: 'major' };
    expect(staleFields(row)).toEqual(['bpm']);
    expect(isStale(row)).toBe(true);
  });

  it('a freshly analysed row is not stale', () => {
    expect(staleFields(fresh())).toEqual([]);
    expect(isStale(fresh())).toBe(false);
  });

  it('a never-analysed row is pending, not stale', () => {
    const row = { id: 'x', artist: 'Nine Inch Nails', title: 'Copy of A' };
    expect(staleFields(row)).toEqual(['bpm', 'key']);
    expect(isStale(row)).toBe(false);
  });

  it('bumping a version makes every older row stale without touching the file', () => {
    const behind = fresh({ detector: { bpm: DETECTOR_VERSIONS.bpm - 1, key: DETECTOR_VERSIONS.key } });
    expect(staleFields(behind)).toEqual(['bpm']);
    const ahead = fresh({ detector: { bpm: DETECTOR_VERSIONS.bpm + 1, key: DETECTOR_VERSIONS.key + 1 } });
    expect(staleFields(ahead)).toEqual([]);
  });

  it('a key corrected by ear is never stale, whatever the key version says', () => {
    const manual = { bpm: 128, camelot: '8A', keySource: 'manual', detector: { bpm: 1, key: 0 } };
    expect(staleFields(manual)).toEqual(['bpm']);
    expect(staleFields({ ...manual, detector: { ...DETECTOR_VERSIONS } })).toEqual([]);
  });

  it('a manual key on a row with no key number still is not asked for', () => {
    expect(staleFields({ bpm: 128, keySource: 'manual', detector: { ...DETECTOR_VERSIONS } })).toEqual([]);
  });
});

describe('indexStats', () => {
  it('counts stale rows inside analysed, and sums the work left as todo', () => {
    const index = { tracks: [
      fresh({ id: '1' }),                                   // done
      { id: '2', bpm: 100, camelot: '10B' },                // analysed, stale bpm
      { id: '3' },                                          // pending
      { id: '4', attempts: MAX_ATTEMPTS, error: 'age-gated' }, // given up
    ] };
    expect(indexStats(index)).toEqual({
      total: 4, analysed: 2, stale: 1, pending: 1, failed: 1, todo: 2,
    });
  });

  it('an empty index is all zeroes', () => {
    expect(indexStats({ tracks: [] })).toEqual({
      total: 0, analysed: 0, stale: 0, pending: 0, failed: 0, todo: 0,
    });
  });
});
