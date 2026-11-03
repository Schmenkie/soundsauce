#!/usr/bin/env node
/**
 * fit-bench — "make it fit my project", measured.
 *
 * Landing a track on a project's tempo AND key means paying for one of them somewhere,
 * because resampling moves both together. There are two places to put the cost, and this
 * renders a file both ways and measures what each one actually did:
 *
 *   pitch     resample for the tempo, then rubberband -p for the leftover pitch
 *   resample  resample by the whole key distance, time-map the tempo that creates
 *
 * For each it reports the stretch the plan asked for, then beat-tracks the rendered file
 * and reports the tempo it really came out at and how far its beats sit from an exact
 * grid — the same measurement the Oct 26 tempo-lock work was judged on.
 *
 *   node scripts/fit-bench.mjs "<file.flac>" --bpm 132 --key Am [--seconds 90] [--keep]
 *
 * --keep leaves the rendered files so they can be compared by ear, which is the half of
 * the question no number here answers.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

// src/utils/* import each other without a file extension, which Vite resolves and bare
// Node does not. (key-bench sidesteps this by eval'ing the worker, which has no imports.)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && !path.extname(specifier)) {
      try { return nextResolve(`${specifier}.js`, context); } catch { /* not a .js either */ }
    }
    return nextResolve(specifier, context);
  },
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SR = 44100;

// The worker has no imports precisely so it can be evaluated like this (see key-bench).
const workerSrc = fs.readFileSync(path.join(HERE, '..', 'src', 'workers', 'audio.worker.js'), 'utf8');
const { detectBeats, detectKey } = new Function('self', `${workerSrc.slice(0, workerSrc.indexOf('self.onmessage'))}
  return { detectBeats, detectKey };`)({ postMessage() {} });

const { planProjectFit, formatTimeMap } = await import(path.join(HERE, '..', 'src', 'utils', 'tempoLock.js'));

function run(cmd, args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'] });
    let out = '', err = '';
    child.stdout?.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d.toString().slice(0, 4000); });
    child.on('error', reject);
    child.on('close', code => code === 0
      ? resolve({ out, err })
      : reject(new Error(`${path.basename(cmd)} failed: ${err.trim().split('\n').slice(-3).join(' ')}`)));
  });
}

/** Decode to mono float32 at SR, optionally only the first `seconds`. */
async function decode(file, seconds) {
  const args = ['-v', 'error'];
  if (seconds) args.push('-t', String(seconds));
  args.push('-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-');
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks = [];
  let err = '';
  child.stdout.on('data', d => chunks.push(d));
  child.stderr.on('data', d => { err += d.toString().slice(0, 2000); });
  const code = await new Promise(r => child.on('close', r));
  if (code !== 0) throw new Error(`decode failed: ${err}`);
  const buf = Buffer.concat(chunks);
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
}

/**
 * How far a rendered file's beats sit from a perfect grid at `bpm`.
 * The grid is anchored on the first beat, so this measures evenness, not placement.
 */
function gridError(beats, bpm) {
  if (beats.length < 4) return null;
  const period = 60 / bpm;
  const first = beats[0];
  const errs = beats.map((t, i) => Math.abs((t - first) - i * period));
  // A dropped or doubled beat would show up as a ramp; report the median too so one
  // tracking slip does not swamp the picture.
  const sorted = [...errs].sort((a, b) => a - b);
  return {
    meanMs: (errs.reduce((a, b) => a + b, 0) / errs.length) * 1000,
    medianMs: sorted[sorted.length >> 1] * 1000,
    maxMs: Math.max(...errs) * 1000,
  };
}

/** The sample rate a file is actually stored at — these sources are 48k, not 44.1k. */
async function probeSampleRate(file) {
  const { out } = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file,
  ], { capture: true });
  const rate = Number(out.trim().split(/\s+/)[0]);
  if (!(rate > 0)) throw new Error(`could not read the sample rate of ${file}`);
  return rate;
}

/** The helper's render pipeline, exactly: varispeed → time map (+ pitch) → pad → flac. */
async function render(srcFile, plan, outFile, workDir) {
  const mapFile = path.join(workDir, 'map.txt');
  fs.writeFileSync(mapFile, formatTimeMap(plan.timeMap));

  // asetrate scales the FILE's own rate, so it has to be probed — hardcoding 44100 on a
  // 48 kHz source silently slows the track instead of speeding it up.
  const inRate = await probeSampleRate(srcFile);
  const pitched = path.join(workDir, 'pitched.wav');
  await run('ffmpeg', [
    '-v', 'error', '-i', srcFile,
    '-af', `asetrate=${Math.round(inRate * plan.resampleRatio)},aresample=${SR}:filter_size=128`,
    '-c:a', 'pcm_s24le', '-y', pitched,
  ]);

  const locked = path.join(workDir, 'locked.wav');
  const rbArgs = ['-3', '-D', String(plan.outputDuration), '-M', mapFile];
  // The whole question: a residual pitch move applied in the same pass as the time map.
  if (Math.abs(plan.pitchSemitones || 0) > 0.001) {
    rbArgs.push('-p', String(plan.pitchSemitones));
    rbArgs.push('-F');   // keep formants — these are vocals as often as not
  }
  rbArgs.push(pitched, locked);
  const started = Date.now();
  await run('rubberband', rbArgs);
  const renderSeconds = (Date.now() - started) / 1000;

  const encodeArgs = ['-v', 'error', '-i', locked];
  if (plan.padFrames > 0) encodeArgs.push('-af', `adelay=${plan.padFrames}S:all=1`);
  encodeArgs.push('-c:a', 'flac', '-y', outFile);
  await run('ffmpeg', encodeArgs);

  for (const f of [pitched, locked]) fs.rmSync(f, { force: true });
  return { renderSeconds };
}

function parseKey(text) {
  const m = /^([A-G][#b]?)\s*(m|min|minor|maj|major)?$/i.exec((text || '').trim());
  if (!m) throw new Error(`not a key: ${text}`);
  const mode = /^m(in(or)?)?$/i.test(m[2] || '') ? 'minor' : 'major';
  return { key: m[1][0].toUpperCase() + m[1].slice(1), mode };
}

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--'));
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const keep = argv.includes('--keep');
const targetBpm = Number(flag('bpm', 132));
const targetKey = parseKey(flag('key', 'Am'));
const seconds = Number(flag('seconds', 0)) || 0;

if (!file) {
  console.error('usage: node scripts/fit-bench.mjs "<file>" --bpm 132 --key Am [--seconds 90] [--keep]');
  process.exit(1);
}

const outDir = keep ? path.join(os.tmpdir(), 'remix-fit-bench') : fs.mkdtempSync(path.join(os.tmpdir(), 'fit-'));
fs.mkdirSync(outDir, { recursive: true });
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fit-work-'));

console.log(`\n${path.basename(file)}`);
console.log(`target: ${targetBpm} BPM · ${targetKey.key} ${targetKey.mode}\n`);

// Trim first if asked, so every stage works on the same audio.
let srcFile = file;
if (seconds) {
  srcFile = path.join(workDir, 'src.flac');
  await run('ffmpeg', ['-v', 'error', '-t', String(seconds), '-i', file, '-c:a', 'flac', '-y', srcFile]);
}

process.stdout.write('beat-tracking the source… ');
const samples = await decode(srcFile);
const duration = samples.length / SR;
const tracked = detectBeats(samples, SR);
const detectedKey = detectKey(samples, SR);
console.log(`${tracked.bpm.toFixed(2)} BPM, confidence ${tracked.confidence}, ${tracked.beats.length} beats`);
console.log(`source key: ${detectedKey.key} ${detectedKey.mode} (${detectedKey.camelot}, confidence ${detectedKey.confidence})\n`);

if (tracked.confidence < 40) {
  console.log('⚠︎  confidence under 40 — the beat grid is probably wrong, so treat everything below with suspicion\n');
}

const results = [];
for (const strategy of ['pitch', 'resample']) {
  const plan = planProjectFit({
    beats: tracked.beats,
    targetBpm,
    targetKey,
    key: { key: detectedKey.key, mode: detectedKey.mode },
    duration,
    sampleRate: SR,
    downbeatIndex: tracked.downbeatIndex,
    strategy,
  });

  const outFile = path.join(outDir, `${path.basename(file, path.extname(file))} — ${strategy}.flac`);
  process.stdout.write(`${strategy.padEnd(9)} rendering… `);
  const { renderSeconds } = await render(srcFile, plan, outFile, workDir);

  const outSamples = await decode(outFile);
  const outBeats = detectBeats(outSamples, SR);
  // Measure the KEY of the render too, not just its timing. A pitch move that silently
  // does not happen still produces a perfectly gridded file, so timing alone cannot tell
  // you the render was right.
  const outKey = detectKey(outSamples, SR);
  const err = gridError(outBeats.beats, targetBpm);
  console.log('done');

  results.push({ strategy, plan, outFile, outBeats, outKey, err, renderSeconds });
}

const pct = n => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const warp = (n) => {
  const a = Math.abs(n);
  return a <= 5 ? 'clean' : a <= 10 ? 'fine' : a <= 18 ? 'audible' : 'past Re-Pitch';
};

console.log('\n' + '─'.repeat(74));
for (const r of results) {
  const p = r.plan;
  console.log(`\n${r.strategy.toUpperCase()}`);
  console.log(`  resample         ${p.semitones >= 0 ? '+' : ''}${p.semitones} st   (varispeed, no artefact)`);
  console.log(`  rubberband -p    ${(p.pitchSemitones || 0) >= 0 ? '+' : ''}${(p.pitchSemitones || 0).toFixed(2)} st`);
  console.log(`  stretch          ${pct(p.stretch.min)} … ${pct(p.stretch.max)}  (median ${pct(p.stretch.median)}) — ${warp(p.stretch.median)}`);
  console.log(`  lands in         ${p.resultKey?.key} ${p.resultKey?.mode} (${p.resultKey?.camelot})`);
  console.log(`  measured tempo   ${r.outBeats.bpm.toFixed(3)} BPM  (asked for ${targetBpm}, off by ${(r.outBeats.bpm - targetBpm).toFixed(3)})`);
  if (r.err) {
    console.log(`  grid error       ${r.err.meanMs.toFixed(1)} ms mean · ${r.err.medianMs.toFixed(1)} ms median · ${r.err.maxMs.toFixed(1)} ms max`);
  }
  console.log(`  beat confidence  ${r.outBeats.confidence}`);
  const wanted = p.resultKey?.camelot;
  const got = r.outKey.camelot;
  const keyOk = wanted && got === wanted;
  console.log(`  measured key     ${r.outKey.key} ${r.outKey.mode} (${got}, confidence ${r.outKey.confidence})` +
    (wanted ? `  ${keyOk ? '✓ as planned' : `✗ EXPECTED ${wanted} — the pitch move did not land`}` : ''));
  console.log(`  render           ${r.renderSeconds.toFixed(1)} s for ${duration.toFixed(0)} s of audio`);
}
console.log('\n' + '─'.repeat(74));

if (keep) {
  console.log(`\nBoth renders kept — listen to them and judge the artefacts by ear:\n  ${outDir}\n`);
} else {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.rmSync(workDir, { recursive: true, force: true });
