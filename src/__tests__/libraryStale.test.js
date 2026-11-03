// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  DETECTOR_VERSIONS,
  staleFields,
  isStale,
  indexStats,
  usableUrl,
  needsSource,
  outstanding,
  MAX_ATTEMPTS,
} from '../../helper/library.mjs';

/** A row as the batch writes it today. */
const fresh = (over = {}) => ({
  id: 'a', bpm: 128, camelot: '8A', key: 'A', mode: 'minor',
  sourceUrl: 'https://www.youtube.com/watch?v=PVp8raI5v1M',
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
  it('counts the two reasons for a redo separately, and rows once', () => {
    const index = { tracks: [
      fresh({ id: '1' }),                                        // done
      { id: '2', bpm: 100, camelot: '10B', sourceUrl: 'https://youtu.be/abc' }, // old detector only
      fresh({ id: '3', sourceUrl: null }),                       // missing link only
      { id: '4', bpm: 100, camelot: '10B' },                     // both
      { id: '5' },                                               // never analysed
      { id: '6', attempts: MAX_ATTEMPTS, error: 'age-gated' },   // given up
    ] };
    expect(indexStats(index)).toEqual({
      total: 6, analysed: 4, stale: 2, needSource: 2, pending: 1, failed: 1,
      // one pending + three rows due a redo, counting row 4 once for its two reasons
      todo: 4,
    });
  });

  it('an empty index is all zeroes', () => {
    expect(indexStats({ tracks: [] })).toEqual({
      total: 0, analysed: 0, stale: 0, needSource: 0, pending: 0, failed: 0, todo: 0,
    });
  });
});

describe('the link to what was measured', () => {
  it('rejects the search string yt-dlp used to hand us', () => {
    // Every row written before Nov 3 2026 looked like this.
    expect(usableUrl('https://www.youtube.com/watch?v=The Smiths Back to the Old House')).toBe(false);
    expect(usableUrl('ytsearch1:Lamb overkill')).toBe(false);
    expect(usableUrl(null)).toBe(false);
    expect(usableUrl('')).toBe(false);
  });

  it('accepts a real one', () => {
    expect(usableUrl('https://www.youtube.com/watch?v=PVp8raI5v1M')).toBe(true);
    expect(usableUrl('https://soundcloud.com/artist/track')).toBe(true);
  });

  it('an analysed row without a usable link is not finished', () => {
    expect(needsSource(fresh())).toBe(false);
    expect(needsSource(fresh({ sourceUrl: null }))).toBe(true);
    expect(needsSource(fresh({ sourceUrl: 'https://www.youtube.com/watch?v=a b c' }))).toBe(true);
    // Nothing is owed on a row that was never analysed — it is simply pending.
    expect(needsSource({ id: 'x' })).toBe(false);
  });

  it('outstanding covers both reasons', () => {
    expect(outstanding(fresh())).toBe(false);
    expect(outstanding(fresh({ sourceUrl: null }))).toBe(true);
    expect(outstanding({ bpm: 100, camelot: '10B', sourceUrl: 'https://youtu.be/abc' })).toBe(true);
    expect(outstanding({ id: 'never analysed' })).toBe(true);
  });
});
