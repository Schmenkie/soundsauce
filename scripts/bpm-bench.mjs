#!/usr/bin/env node
/**
 * Score tempo detection against Rekordbox's BPMs.
 *
 *   node scripts/bpm-bench.mjs [--dir "~/Desktop/Mixing Mersic"] [--truth scripts/key-truth.json]
 *                              [--seconds 360] [--jobs 4] [--only bpm,beats] [--verbose] [--out r.json]
 *                              [--budget 160]
 *
 * With --out the run is resumable: rows already in the file are kept and skipped, every finished
 * track is written straight away, and --budget (seconds) stops starting new tracks after that long.
 * Re-run the same command until it reports every track.
 *
 * key-truth.json carries Rekordbox's grid tempo for every track (`bpm`, pulled from the Rekordbox 6
 * database with pyrekordbox alongside the keys). Each track is decoded with ffmpeg to mono 44.1k —
 * the first 360 s, which is what the Lab hands detectBPM — and run through every detector named in
 * --only. Buckets, per detector:
 *   exact   |Δ| ≤ 0.5 BPM on the raw reading
 *   close   |Δ| ≤ 1.5
 *   octave  right after halving / doubling (what canonicalBpm() in sampleMatch.js would fix)
 *   wrong   anything else
 * "within 0.5 folded" is the figure that matters for filenames and the sample finder.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const dir = opt('dir', '~/Desktop/Mixing Mersic').replace(/^~/, os.homedir());
const truthPath = opt('truth', 'scripts/key-truth.json');
const seconds = Number(opt('seconds', 360));
const jobs = Number(opt('jobs', 4));
const only = opt('only', 'bpm,beats').split(',');
const verbose = args.includes('--verbose');
const outPath = opt('out', null);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerSrc = fs.readFileSync(path.join(__dirname, '../src/workers/audio.worker.js'), 'utf8');
const fnBody = workerSrc.slice(0, workerSrc.indexOf('self.onmessage')) + '\nreturn { detectBPM, detectBeats };';
const W = new Function('self', fnBody)({ postMessage() {} });

const DETECTORS = {
  bpm: (pcm, sr) => { const r = W.detectBPM(pcm, sr); return r ? { bpm: r.bpm, conf: r.confidence } : null; },
  beats: (pcm, sr) => { const r = W.detectBeats(pcm, sr); return r && r.bpm ? { bpm: r.bpm, conf: r.confidence } : null; },
};

const truth = JSON.parse(fs.readFileSync(truthPath, 'utf8'))
  .filter(t => t.bpm && fs.existsSync(path.join(dir, t.file)));

function decode(file) {
  return new Promise((resolve, reject) => {
    const ffArgs = ['-v', 'error', '-i', file];
    if (seconds) ffArgs.push('-t', String(seconds));
    ffArgs.push('-ac', '1', '-ar', '44100', '-f', 'f32le', '-');
    execFile('ffmpeg', ffArgs, { encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      resolve(new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4));
    });
  });
}

function bucket(got, want) {
  if (!got) return 'wrong';
  const d = Math.abs(got - want);
  if (d <= 0.5) return 'exact';
  if (d <= 1.5) return 'close';
  if (Math.abs(got * 2 - want) <= 1.5 || Math.abs(got / 2 - want) <= 1.5) return 'octave';
  return 'wrong';
}
const foldedErr = (got, want) => Math.min(Math.abs(got - want), Math.abs(got * 2 - want), Math.abs(got / 2 - want));

const budget = Number(opt('budget', 0));
const started = Date.now();
const results = outPath && fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : [];
const done = new Set(results.filter(r => only.every(n => r[n])).map(r => r.file));
const todo = truth.filter(t => !done.has(t.file));
let next = 0;
async function runOne() {
  while (next < todo.length) {
    if (budget && (Date.now() - started) / 1000 > budget) return;
    const t = todo[next++];
    try {
      const pcm = await decode(path.join(dir, t.file));
      const row = { file: t.file, want: t.bpm };
      for (const name of only) {
        const t0 = Date.now();
        const r = DETECTORS[name](pcm, 44100);
        row[name] = { got: r?.bpm ?? null, conf: r?.conf ?? null, bucket: bucket(r?.bpm, t.bpm), ms: Date.now() - t0 };
      }
      const i = results.findIndex(r => r.file === t.file);
      if (i >= 0) results[i] = row; else results.push(row);
      if (outPath) fs.writeFileSync(outPath, JSON.stringify(results));
      if (verbose) console.log(only.map(n => `${n} ${String(row[n].got?.toFixed?.(2) ?? '--').padStart(7)} ${row[n].bucket.padEnd(6)}`).join('  '), ` want ${t.bpm}  ${t.file}`);
    } catch (e) {
      console.error(`decode failed: ${t.file}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: jobs }, runOne));

const remaining = truth.length - results.filter(r => only.every(n => r[n])).length;
console.log(`\n${results.length} tracks (first ${seconds || 'all'} s)${remaining ? ` — ${remaining} still to run, re-run to resume` : ''}`);
for (const name of only) {
  const c = { exact: 0, close: 0, octave: 0, wrong: 0 };
  let folded05 = 0, ms = 0;
  for (const r of results) {
    c[r[name].bucket]++; ms += r[name].ms;
    if (r[name].got && foldedErr(r[name].got, r.want) <= 0.5) folded05++;
  }
  const pct = v => `${(100 * v / results.length).toFixed(1)}%`;
  console.log(`${name.padEnd(6)} exact ${pct(c.exact)}  close ${pct(c.close)}  octave ${pct(c.octave)}  wrong ${pct(c.wrong)}  | within 0.5 folded ${pct(folded05)}  | ${(ms / results.length).toFixed(0)} ms/track`);
}
