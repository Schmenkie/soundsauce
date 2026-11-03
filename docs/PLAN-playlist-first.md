# Plan — playlist-first Remix Lab

Written 2026-11-03 (planning chat → handed to a Claude Code session in this folder).
Spencer's goal, in his words: *"at the start of the workflow, I can give the remix lab a key and
bpm, and it can suggest or pull up all the songs on my playlist that would work, even songs that
could be pitched up or down a couple semitones."* So he remixes songs he actually listens to,
without hunting for one that fits his project.

**Most of the engine exists already** — `/sample` ("Find a sample", Oct 27 2026): Apple Music
playlist ingest (`helper/library.mjs`), a resumable BPM/key batch, and `rankSamples()` in
`src/utils/sampleMatch.js`. This plan is about making it the front door of the Lab, finishing the
data, and closing the loop to stems that land in Live already in key and on tempo.

Read `CLAUDE.md` first (workflow rules, gotchas, "don't re-litigate" decisions). Single user, Intel
Mac, Ableton Live 12 Standard, no analytics. Update `CLAUDE.md` and `src/data/helperGuide.js` as
each phase lands. Keep `npm run test:run`, `npm run lint` (4 known errors) and `npm run build` green.

---

## State on 2026-11-03 (verify, don't trust)

- Uncommitted in the working tree: the 4-pass Best separation (Nov 2) and the beat-tracker
  `detectBPM` + `scripts/bpm-bench.mjs` + `src/__tests__/tempoDetect.test.js` (Nov 3). Suggest
  committing those first as two commits, before any of this.
- Live site is still `07b2be6`. Nothing below needs new env vars.
- Library: one playlist ("Comp", 2,289 rows) synced; ~541 analysed as of Oct 27. **Every analysed
  row's BPM came from the old autocorrelation detector** (26.5% within 0.5 BPM of Rekordbox vs
  90.6% now — see the BPM section in `CLAUDE.md`). They need re-analysing.

---

## Phase 0 — Make the library data trustworthy  *(do first; everything ranks on it)*

1. **Re-analyse.** Add a way to mark rows stale by detector version — store `detector: { bpm: 2,
   key: N }` on each row in `library.json`; the batch treats a row as unanalysed when its version
   is behind. Better than a one-off wipe: the next detector change is free. Keep the existing
   resumable/stop semantics and "delete every download".
2. **Batch speed.** The new `detectBPM` costs ~2.2 s per 6-minute track (was ~90 ms). Measure the
   batch at concurrency 2 and 3 on this Mac; only cap the decode (e.g. first 360 s, matching the
   Lab) if per-track time gets worse than ~6 s. `/health` must stay under 1 s during the batch.
3. **Run it.** Finish "Comp" (≈2–3 h). Then `node scripts/library-check.mjs` and record the
   new end-to-end numbers in `CLAUDE.md` (the old ones: key 6/7 usable, BPM 7/7 within 2 on n=7).
4. **More playlists + overnight refresh.** Let `/sample` sync several playlists (the ingest
   already keys by persistent ID). Add an optional nightly re-sync + analyse — a LaunchAgent
   calendar interval run by the menubar app, or a menu item "Analyse new tracks tonight". New rows
   only; never re-download analysed ones.

Done when: the whole playlist is analysed with the new detector, `library-check` re-measured.

## Phase 1 — "What are you making?" as the Lab's first screen

1. **Project target** — BPM + key (+ mode), shown at the top of the Lab with nothing loaded,
   remembered (reuse `localStorage['soundsauce_calc_target']` so `/calc` and the Lab share one
   target). Every later step reads it.
2. **Read it from Live (spike first, 1 hour max).** A Live set is gzipped XML. Tempo is definitely
   in there (`<Tempo>…<Manual Value=…>`). **Unverified:** whether Live 12 writes the set's
   Scale/Root Note into the `.als` — open one of Spencer's real sets (`gunzip -c x.als | grep -i
   -E 'scale|root'`) and confirm before building. Helper endpoint `GET /live/recent` → most
   recently modified `.als` under a configurable folder (ask Spencer where his projects live) →
   `{ name, bpm, key?, mode? }`. Button: "Use my latest Live set". If the key isn't there, fill BPM
   only and leave key for him.
3. **Matches under the target** — `rankSamples()` results inline in the Lab (not a separate page;
   `/sample` can stay as the full view or be folded in). Group by work needed:
   **drop-in** → **±1 st** → **±2 st** … up to the max-shift control, then by tempo change.
   Each row: artwork, artist – title, its BPM/key, "pitch +1 st · tempo −3.1%", key `~` when
   confidence < 60, the existing length-mismatch triangle.
4. **Flip the semitone direction.** `rankSamples()` currently reports `semitones` as how far to
   move *the project*. In this flow the *song* is pitched to the project — same magnitude, opposite
   sign. Add an option (`direction: 'track' | 'project'`) rather than changing the default under
   `/sample`'s feet, and test both.
5. **Clicking a match** = today's `/?find=` handoff, but straight into grab (helper `/resolve` →
   best YouTube hit → `/jobs`), without making him pick from a result list unless the first hit's
   length is off by > 10% from the library row.

Done when: open Lab → type (or import) 125 / A minor → a ranked list of his own tracks → one click
starts the grab.

## Phase 2 — Hear it before paying for it

1. **Pitched preview** — 20 s from each match, already at the project's tempo and key, *before*
   any separation (no GPU spend). Helper endpoint `POST /preview {url, start, seconds, semitones,
   tempoRatio}` → yt-dlp a section (`--download-sections`), ffmpeg + rubberband (`-p`/`-t`, R3) →
   a short FLAC/MP3 served from `/files`. Cache by (url, params). Start point: the library row has
   no sections, so take 0:45 or let him scrub.
2. **Over his project, optionally** — let him drop a 4–8 bar loop bounce of his project (or pick
   one from `~/Music/Remix Lab/`) and play the preview on top, beat-aligned. This is the parked
   "mashup preview"; the Stem Player engine (`useStemPlayer`) already does synced multi-source
   playback.
3. **Key check by ear** — under the preview, the detector's top two key guesses with a tap-to-play
   reference drone/chord for each. Key is 65% exact / 87% usable, so this catches most misses
   cheaply. If he picks the alternative, write it back to the library row as `keySource: 'manual'`
   (and never overwrite a manual key in the batch).

## Phase 3 — One click to stems in Live, in key and on tempo

Today: separate → Lock to tempo (target BPM; it *chooses* a whole-semitone resample to cover most
of the tempo move, so the key lands wherever that puts it) → To Live.

Wanted: **"Make it fit my project"** = separate → lock to the project's **BPM and key** → stems in
`~/Music/Remix Lab/Stems/<Artist - Title> - <bpm> <key>/`, bar 1 at 0:00, Warp off.

- The catch: resampling couples pitch and tempo. Forcing `planTempoLock({ semitones: keyShift })`
  works, but then the time map has to absorb the whole tempo change, which can push stretch past
  the clean range. Options: (a) forced resample + map (simple, measure the artefacts), (b) pick the
  resample for tempo as now and fix the remaining pitch with rubberband `--pitch` in the same pass
  (R3 formant handling — `-F` for vocals). Prototype both on two real tracks (the Dean Martin FLAC
  in `Sources/` is a good hard case: swung, live, ~132) and choose by ear + measured grid error,
  like the Oct 26 lock work. Record the numbers in `CLAUDE.md`.
- The Calculator's warp advice thresholds (≤5% clean, ≤10% fine, ≤18% audible) belong in the UI
  here: warn before he commits to a −15% stretch.
- Fold the Lab steps into one progress card (grab → separate → beat-track → lock → Live) with each
  step resumable; the existing hooks stay the engine.

Done when: from a match, one click ends with locked, in-key stems + notes.txt in Live's browser.

## Phase 4 — The other ideas (backlog, roughly in value order)

1. **Live set generation** (parked idea, biggest time-saver once Phase 3 works): write a `.als`
   with one audio track per stem, clips at 1|1|1, Warp off, project tempo set, **locators at each
   section** (`lockedSections()` already moves them onto the locked timeline). Start from a
   template `.als` Spencer saves from Live 12 rather than generating XML from nothing; unzip,
   template, re-gzip. Verify it opens in Live 12 Standard before calling it done.
2. **Acapella-quality hint** before separating — flag likely-poor sources: mono or near-mono
   (L/R correlation), pre-1970 / "live" / "remastered" in the title, heavy reverb, low
   bandwidth (energy above 12 kHz), dense horn/string arrangements. A heuristic badge, not a gate;
   validate against a few tracks Spencer rates by ear.
3. **Jump to the hook** — sections give drop/breakdown boundaries; add "vocals densest" from the
   vocal stem's energy once stems exist, and a "first chorus" guess on the mix before they do. Use
   it as the preview start in Phase 2 when available.
4. **Vault as a Camelot wheel** (parked) — the Vault laid out by key, coloured by tempo distance
   from the current project target.
5. **Sample-finder accuracy follow-ups** — triangle rows (length mismatch, 9%) get a "pick another
   upload" action that re-searches with `ytsearch5` and lets him choose; that also fixes the
   extended-mix-vs-radio-edit tempo misses.

---

## Ground rules that still apply

- Never beat-track a vocal stem (confidence < 40 = wrong stem). The library batch runs on the mix.
- Never run worker DSP inline in the helper — use `helper/detect-worker.mjs` (worker thread).
- rubberband time maps fail silently (see `CLAUDE.md` gotchas): derive `-D` from the map, no
  `0 0` anchor. This Mac's ffmpeg has no soxr.
- `library.json` stays local; never Vercel Blob. Blob is ~70% full.
- DRM'd SoundCloud links: don't work around yt-dlp refusing them.
- Spend: separation costs GPU money — previews (Phase 2) must not.
