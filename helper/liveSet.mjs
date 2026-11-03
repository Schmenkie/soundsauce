/**
 * Reading an Ableton Live set.
 *
 * A .als is gzipped XML. Two things in it are worth having: the project tempo and,
 * since Live 12, the song scale from the control bar. Both sit directly under
 * <LiveSet>, the scale as a sibling of <Grid> and <InKey>:
 *
 *   <Tempo> … <Manual Value="131.999908" /> … </Tempo>
 *   <Grid> … </Grid>
 *   <ScaleInformation>
 *     <Root Value="11" />     pitch class, 0 = C
 *     <Name Value="1" />      index into Live's scale list, 0 = Major, 1 = Minor
 *   </ScaleInformation>
 *   <InKey Value="true" />
 *
 * There are more <ScaleInformation> blocks further in — one per clip. The song-level
 * one is identified by following </Grid>, which is why the regex spans both.
 *
 * Verified on 27 of Spencer's sets (Live 12.4.x): 10 of the 16 most recent carry a
 * scale other than the default. **Root 0 / Name 0 is both "C major" and "never
 * touched"**, so it is reported as `keyIsDefault` and the Lab leaves the key alone.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

/** Where Live keeps its projects on this Mac. ~/Music/Ableton holds packs, not sets. */
export const LIVE_PROJECTS_DIR = process.env.REMIX_LIVE_PROJECTS_DIR
  || path.join(os.homedir(), 'Downloads', 'Ableton', 'Projects');

const PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Live 12's scale list, in the order the control bar shows it — which is what <Name>
 * indexes. Only 0 and 1 are confirmed against real sets (every one of Spencer's uses
 * Major or Minor); the rest are for display, and anything past the end is reported
 * by its number.
 */
export const SCALE_NAMES = [
  'Major', 'Minor', 'Dorian', 'Mixolydian', 'Lydian', 'Phrygian', 'Locrian',
  'Whole Tone', 'Half-whole Dim.', 'Whole-half Dim.', 'Minor Blues',
  'Minor Pentatonic', 'Major Pentatonic', 'Harmonic Minor', 'Harmonic Major',
  'Dorian #4', 'Phrygian Dominant', 'Melodic Minor', 'Lydian Augmented',
  'Super Locrian', '8-Tone Spanish',
];

/**
 * Which of the two modes the Lab's Camelot maths should treat a scale as. The modal
 * scales map to the triad they are built on, so D Dorian reads as D minor — close
 * enough to pick samples by, and the scale's real name is reported alongside.
 */
const SCALE_MODE = {
  0: 'major', 1: 'minor', 2: 'minor', 3: 'major', 4: 'major', 5: 'minor',
  6: 'minor', 10: 'minor', 11: 'minor', 12: 'major', 13: 'minor', 14: 'major',
  16: 'major', 17: 'minor', 18: 'major',
};

const TEMPO_RE = /<Tempo>[\s\S]*?<Manual Value="([0-9.]+)"/;
const SONG_SCALE_RE = /<\/Grid>\s*<ScaleInformation>\s*<Root Value="(-?\d+)"\s*\/>\s*<Name Value="(-?\d+)"\s*\/>/;
const IN_KEY_RE = /<\/ScaleInformation>\s*<InKey Value="(true|false)"/;
const CREATOR_RE = /Creator="([^"]+)"/;

/**
 * Pull tempo and song scale out of a decompressed .als.
 *
 * @param {string} xml
 * @returns {{bpm: number|null, root: number|null, scaleIndex: number|null,
 *            scaleName: string|null, key: string|null, mode: string|null,
 *            keyIsDefault: boolean, inKey: boolean|null, creator: string|null}}
 */
export function parseLiveSet(xml) {
  const tempo = TEMPO_RE.exec(xml);
  const scale = SONG_SCALE_RE.exec(xml);
  const inKey = IN_KEY_RE.exec(xml);
  const creator = CREATOR_RE.exec(xml);

  // Live writes 131.999908 for a set the user typed 132 into; two decimals is as much
  // as any readout wants, and the lock gets the raw number.
  const bpm = tempo ? Math.round(Number(tempo[1]) * 100) / 100 : null;

  if (!scale) {
    return {
      bpm, root: null, scaleIndex: null, scaleName: null, key: null, mode: null,
      keyIsDefault: false, inKey: inKey ? inKey[1] === 'true' : null,
      creator: creator ? creator[1] : null,
    };
  }

  const root = ((Number(scale[1]) % 12) + 12) % 12;
  const scaleIndex = Number(scale[2]);
  // C major is what an untouched set reports, so it cannot be told apart from a set
  // genuinely in C major. The caller fills in the tempo and leaves the key to Spencer.
  const keyIsDefault = root === 0 && scaleIndex === 0;

  return {
    bpm,
    root,
    scaleIndex,
    scaleName: SCALE_NAMES[scaleIndex] || `scale ${scaleIndex}`,
    key: PITCH_CLASSES[root],
    mode: SCALE_MODE[scaleIndex] || null,
    keyIsDefault,
    inKey: inKey ? inKey[1] === 'true' : null,
    creator: creator ? creator[1] : null,
  };
}

/** Decompress and parse one .als. A Live set is always gzipped; a plain XML one is not. */
export function readLiveSet(file) {
  const raw = fs.readFileSync(file);
  const xml = (raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw).toString('utf8');
  return {
    name: path.basename(file, '.als'),
    path: file,
    modifiedAt: fs.statSync(file).mtime.toISOString(),
    ...parseLiveSet(xml),
  };
}

/**
 * Every .als under `dir`, newest first. Live's own backups and the per-project
 * Backup folders are skipped — they are the same set from an hour ago.
 *
 * @param {string} [dir]
 * @param {object} [options]
 * @param {number} [options.limit=12]  how many to return
 * @param {number} [options.depth=3]   how far down to walk
 */
export function findLiveSets(dir = LIVE_PROJECTS_DIR, { limit = 12, depth = 3 } = {}) {
  const found = [];

  const walk = (current, left) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return; // unreadable or gone — not an error, there is just nothing here
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (left > 0 && entry.name !== 'Backup' && !entry.name.startsWith('.')) walk(full, left - 1);
      } else if (entry.isFile() && entry.name.endsWith('.als') && !entry.name.startsWith('.')) {
        try {
          found.push({ path: full, mtime: fs.statSync(full).mtimeMs });
        } catch { /* vanished between readdir and stat */ }
      }
    }
  };

  walk(dir, depth);
  return found
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
    .map(f => f.path);
}

/**
 * The sets Spencer has touched most recently, parsed. A set that will not parse is
 * reported with an `error` rather than dropped, so a corrupt file is visible instead
 * of silently shifting the list.
 */
export function recentLiveSets(dir = LIVE_PROJECTS_DIR, { limit = 8 } = {}) {
  return findLiveSets(dir, { limit }).map((file) => {
    try {
      return readLiveSet(file);
    } catch (err) {
      return { name: path.basename(file, '.als'), path: file, error: err.message };
    }
  });
}
