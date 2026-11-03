/**
 * Previews — twenty seconds of a track, already at the project's tempo and key, before
 * a penny of GPU is spent on separating it.
 *
 * Everything here runs on the Mac: yt-dlp pulls just the section (`--download-sections`,
 * about 3 s), rubberband R3 does the pitch and the stretch (about 2 s for 20 s of audio),
 * ffmpeg writes a small MP3. Six seconds cold, instant once it's cached.
 *
 *   POST /preview { url | query, start, seconds, semitones, tempoRatio }  -> { id, ready }
 *   GET  /preview/:id        -> { status, phase, progress, error }
 *   GET  /preview/:id/audio  -> audio/mpeg
 *
 * The cache key is the whole request, so changing the project tempo re-renders but going
 * back to a preview you've already heard does not.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const RUBBERBAND = process.env.RUBBERBAND_PATH || 'rubberband';

const CACHE_DIR = path.join(os.tmpdir(), 'remix-lab-previews');
/** Each preview is ~300 KB; this is a cap in files, pruned oldest-first. */
const CACHE_MAX = 240;
/** Previews are a nicety — never let them crowd out the analysis batch. */
const MAX_CONCURRENT = 2;

const DEFAULTS = { start: 45, seconds: 20, semitones: 0, tempoRatio: 1 };

const jobs = new Map();   // id -> { status, phase, progress, error, startedAt }
let running = 0;
const queue = [];

function log(...args) {
  console.log('[preview]', ...args);
}

/** The request, normalised — this is both the cache key and what actually gets rendered. */
export function previewParams(body = {}) {
  const clamp = (n, lo, hi, dflt) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
  };
  const url = typeof body.url === 'string' && /^https?:\/\/\S+$/.test(body.url) ? body.url : null;
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  return {
    url,
    query: url ? '' : query,
    start: Math.round(clamp(body.start, 0, 3600, DEFAULTS.start)),
    seconds: Math.round(clamp(body.seconds, 5, 45, DEFAULTS.seconds)),
    // Past a few semitones it stops sounding like the record, and the Lab never offers more.
    semitones: clamp(body.semitones, -7, 7, DEFAULTS.semitones),
    // 0.5–2 covers half to double time; anything wider is a mis-read tempo, not a remix.
    tempoRatio: clamp(body.tempoRatio, 0.5, 2, DEFAULTS.tempoRatio),
    formant: body.formant !== false,
  };
}

export function previewId(params) {
  const key = [
    params.url || `search:${params.query}`,
    params.start, params.seconds,
    params.semitones.toFixed(3), params.tempoRatio.toFixed(5),
    params.formant ? 'F' : '-',
  ].join('|');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

export function previewFile(id) {
  return path.join(CACHE_DIR, `${id}.mp3`);
}

export function previewReady(id) {
  try {
    return fs.statSync(previewFile(id)).size > 0;
  } catch {
    return false;
  }
}

export function previewState(id) {
  if (previewReady(id)) return { status: 'done', phase: 'ready', progress: 100, error: null };
  const job = jobs.get(id);
  if (!job) return { status: 'unknown', phase: null, progress: 0, error: null };
  return { status: job.status, phase: job.phase, progress: job.progress, error: job.error };
}

function run(cmd, args, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args);
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`${path.basename(cmd)} timed out`)); }, timeoutMs);
    child.stderr.on('data', d => { err += d.toString().slice(0, 2000); });
    child.on('error', e => { clearTimeout(timer); reject(new Error(`${path.basename(cmd)} not found: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(Object.assign(new Error(`${path.basename(cmd)} failed`), { detail: err.trim().split('\n').slice(-3).join(' ') }));
    });
  });
}

/** Drop the oldest previews once there are too many. They cost 6 s to make again. */
function prune() {
  try {
    const files = fs.readdirSync(CACHE_DIR)
      .filter(f => f.endsWith('.mp3'))
      .map(f => ({ f, t: fs.statSync(path.join(CACHE_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(CACHE_MAX)) {
      fs.rmSync(path.join(CACHE_DIR, f), { force: true });
    }
  } catch { /* the cache is disposable; a failure to tidy it is not an error */ }
}

async function render(id, params) {
  const job = jobs.get(id);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'remix-preview-'));
  const set = (phase, progress) => { if (job) { job.phase = phase; job.progress = progress; } };

  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });

    // 1. just the section we want. --force-keyframes-at-cuts makes the start exact.
    set('fetching', 10);
    const target = params.url || `ytsearch1:${params.query}`;
    const end = params.start + params.seconds;
    await run(YTDLP, [
      '--no-update', '--no-warnings', '--no-playlist', '--no-mtime',
      '--no-write-playlist-metafiles', '--no-progress',
      '-f', 'bestaudio/best',
      '--download-sections', `*${params.start}-${end}`,
      '--force-keyframes-at-cuts',
      '-o', path.join(work, 'clip.%(ext)s'),
      target,
    ], { timeoutMs: 120000 });

    const got = fs.readdirSync(work).find(f => f.startsWith('clip.'));
    if (!got) throw new Error('nothing came back for that track');

    // 2. decode to wav — rubberband wants PCM in
    set('decoding', 40);
    const wav = path.join(work, 'in.wav');
    await run(FFMPEG, ['-v', 'error', '-y', '-i', path.join(work, got), '-ac', '2', '-ar', '44100', wav]);

    // 3. pitch and stretch. R3, formants preserved by default — the point of the preview
    //    is judging a pitched vocal, and -F keeps it sounding like a person.
    set('pitching', 60);
    let shifted = wav;
    if (Math.abs(params.semitones) > 0.001 || Math.abs(params.tempoRatio - 1) > 0.0005) {
      shifted = path.join(work, 'shift.wav');
      const args = ['-3'];
      if (params.formant) args.push('-F');
      args.push('-p', String(params.semitones), '-t', String(params.tempoRatio), wav, shifted);
      await run(RUBBERBAND, args, { timeoutMs: 120000 });
    }

    // 4. a small mp3 — this is a listen, not a master
    set('encoding', 85);
    const tmpOut = path.join(work, 'out.mp3');
    await run(FFMPEG, ['-v', 'error', '-y', '-i', shifted, '-c:a', 'libmp3lame', '-b:a', '128k', tmpOut]);
    fs.copyFileSync(tmpOut, previewFile(id));
    prune();

    if (job) { job.status = 'done'; job.phase = 'ready'; job.progress = 100; }
    log(`${id} ready (${params.semitones >= 0 ? '+' : ''}${params.semitones} st, ×${params.tempoRatio.toFixed(3)})`);
  } catch (err) {
    if (job) {
      job.status = 'error';
      job.error = err.detail || err.message;
    }
    log(`${id} failed: ${err.detail || err.message}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    running--;
    const next = queue.shift();
    if (next) next();
  }
}

/**
 * Start a preview, or report that it's already made.
 * @returns {{ id: string, ready: boolean, status: string }}
 */
export function startPreview(body) {
  const params = previewParams(body);
  if (!params.url && !params.query) {
    throw Object.assign(new Error('a url or a query is required'), { code: 'NO_TARGET' });
  }
  const id = previewId(params);

  if (previewReady(id)) {
    // Touch it so the cache prunes the least recently heard, not the oldest made.
    try { fs.utimesSync(previewFile(id), new Date(), new Date()); } catch { /* ignore */ }
    return { id, ready: true, status: 'done' };
  }

  const existing = jobs.get(id);
  if (existing && existing.status === 'running') return { id, ready: false, status: 'running' };

  jobs.set(id, { status: 'running', phase: 'queued', progress: 0, error: null, startedAt: Date.now() });
  const go = () => { running++; render(id, params); };
  if (running < MAX_CONCURRENT) go(); else queue.push(go);

  return { id, ready: false, status: 'running' };
}

export function previewCacheInfo() {
  try {
    const files = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.mp3'));
    const bytes = files.reduce((n, f) => n + fs.statSync(path.join(CACHE_DIR, f)).size, 0);
    return { dir: CACHE_DIR, count: files.length, bytes };
  } catch {
    return { dir: CACHE_DIR, count: 0, bytes: 0 };
  }
}
