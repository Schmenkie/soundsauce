import { useMemo, useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download, Loader2, Play, Square, Volume2, Check } from 'lucide-react';
import { rankSamples, formatPercent, formatSemitones } from '../../utils/sampleMatch';
import { formatDuration, helperSetLibraryKey } from '../../lib/helper';
import { displayKeyName } from '../../utils/stemFiles';
import { relativeKey } from '../../utils/remixMath';
import { playKeyReference } from '../../utils/keyReference';
import { usePreview } from '../../hooks';
import { useToast } from '../ui/Toast';

const TOLERANCES = [
  { pct: 0.03, label: '±3%' },
  { pct: 0.06, label: '±6%' },
  { pct: 0.08, label: '±8%' },
  { pct: 0.12, label: '±12%' },
];

/** Where in a track to start a preview when we know nothing about its sections. */
const PREVIEW_START = 45;
const PREVIEW_SECONDS = 20;

const rowKey = row => row.id || `${row.artist}-${row.title}`;

/**
 * Tracks from the library that fit the project, grouped by how much work each needs:
 * the ones that drop straight in, then a semitone of pitching, then two, and so on.
 *
 * The shift is reported against **the track**, not the project — in this flow the
 * project is already committed and the song is what gets pitched to meet it.
 *
 * Each row can be heard at the project's tempo and key before a penny of GPU is spent.
 */
export function ProjectMatches({ target, tracks, loading, onPick, picking, theme, t }) {
  const isDark = theme === 'dark';
  const [tolerance, setTolerance] = useState(0.08);
  const [maxSemitones, setMaxSemitones] = useState(2);
  const [keyFixes, setKeyFixes] = useState({}); // id -> { key, mode } corrected by ear
  const preview = usePreview();

  const groups = useMemo(() => {
    if (!target?.bpm || !tracks?.length) return [];
    const corrected = tracks.map(tr => (keyFixes[tr.id] ? { ...tr, ...keyFixes[tr.id] } : tr));
    const rows = rankSamples(corrected, target, {
      tolerancePct: tolerance,
      maxSemitones,
      direction: 'track',
    });

    // "How much work is this?" — nothing, then one semitone, then two…
    const byWork = new Map();
    for (const row of rows) {
      const work = row.bucket === 'drop-in' ? 0 : Math.abs(row.semitones);
      if (!byWork.has(work)) byWork.set(work, []);
      byWork.get(work).push(row);
    }
    return [...byWork.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([work, items]) => ({
        work,
        label: work === 0 ? 'drops straight in' : `${work} semitone${work > 1 ? 's' : ''} of pitching`,
        items,
      }));
  }, [target, tracks, tolerance, maxSemitones, keyFixes]);

  const total = groups.reduce((n, g) => n + g.items.length, 0);

  if (loading) {
    return (
      <p className={`font-mono text-[12px] flex items-center gap-2 mb-4 ${t.textMuted}`}>
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> reading your library…
      </p>
    );
  }
  if (!tracks?.length) return null;

  return (
    <div className="mb-4">
      <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
        <h3 className={`font-display font-bold uppercase tracking-wide text-[13px] ${t.text}`}>
          from your library <span className={t.textDimmed}>{total}</span>
        </h3>
        <div className="flex items-end gap-3">
          <span className="flex flex-col gap-1">
            <span className={`font-mono text-[10px] uppercase tracking-wider ${t.textDimmed}`}>tempo tolerance</span>
            <span className="flex gap-1">
              {TOLERANCES.map(opt => (
                <button
                  key={opt.pct}
                  type="button"
                  onClick={() => setTolerance(opt.pct)}
                  className={`px-2 py-1 rounded-md font-mono text-[11px] ${
                    tolerance === opt.pct ? 'ring-1 ring-ember-500 ' : ''
                  }${t.button}`}
                >
                  {opt.label}
                </button>
              ))}
            </span>
          </span>
          <label className="flex flex-col gap-1">
            <span className={`font-mono text-[10px] uppercase tracking-wider ${t.textDimmed}`}>pitch the track up to</span>
            <select
              value={maxSemitones}
              onChange={(e) => setMaxSemitones(Number(e.target.value))}
              className={`px-2 py-1.5 rounded-md border font-mono text-[12px] ${
                isDark ? 'bg-[#0D0F12] border-[#1C2027] text-[#E6E9EE]' : 'bg-white border-[#D9DDE3] text-[#111827]'
              }`}
            >
              <option value={0}>not at all</option>
              <option value={1}>1 semitone</option>
              <option value={2}>2 semitones</option>
              <option value={3}>3 semitones</option>
            </select>
          </label>
        </div>
      </div>

      {total === 0 ? (
        <p className={`font-mono text-[12px] ${t.textMuted}`}>
          Nothing in the library sits that close. Widen the tempo tolerance, or allow a
          semitone or two of pitching.
        </p>
      ) : (
        groups.map(group => (
          <div key={group.work} className="mb-3">
            <p className={`font-mono text-[11px] uppercase tracking-wider mb-1.5 ${t.textDimmed}`}>
              {group.label} <span className={t.textMuted}>{group.items.length}</span>
            </p>
            <ul className="grid gap-1.5">
              {group.items.slice(0, 40).map(row => (
                <li key={rowKey(row)}>
                  <MatchRow
                    row={row}
                    target={target}
                    onPick={onPick}
                    picking={picking}
                    preview={preview}
                    onKeyFixed={(fix) => setKeyFixes(prev => ({ ...prev, [row.id]: fix }))}
                    isDark={isDark}
                    t={t}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      <p className={`font-mono text-[11px] mt-2 ${t.textDimmed}`}>
        Press play to hear 20 seconds at your tempo and key — that costs nothing. Clicking
        the row grabs the track. The full view, with playlist syncing and the analysis
        batch, is <Link to="/sample" className="underline hover:text-ember-500">find a sample</Link>.
      </p>
    </div>
  );
}

function MatchRow({ row, target, onPick, picking, preview, onKeyFixed, isDark, t }) {
  const key = rowKey(row);
  const busy = picking === key;
  const active = preview.isActive(key);
  const rendering = active && preview.current?.status === 'running';
  const failed = active && preview.current?.status === 'error';
  const keyName = row.key
    ? `${displayKeyName({ key: row.key, mode: row.mode })}${row.mode === 'minor' ? 'm' : ''}`
    : row.camelot;

  const startPreview = () => {
    preview.play(key, {
      url: row.sourceUrl || undefined,
      query: `${row.artist || ''} ${row.title || ''}`.trim(),
      start: PREVIEW_START,
      seconds: PREVIEW_SECONDS,
      // rankSamples already reports the shift against the track in this flow.
      semitones: row.bucket === 'shift' ? row.semitones : 0,
      // Below 1 the preview plays faster: the track is slower than the project.
      tempoRatio: target?.bpm ? row.bpm / target.bpm : 1,
    });
  };

  return (
    <div
      className={`rounded-md border transition-colors ${
        active
          ? (isDark ? 'border-ember-500/60 bg-[#14171C]' : 'border-ember-500/60 bg-white')
          : (isDark ? 'border-[#1C2027] hover:border-[#2A3039]' : 'border-[#D9DDE3] hover:border-[#B8BEC7]')
      }`}
    >
      <div className="grid grid-cols-[auto_1fr_auto] gap-2 items-center p-2.5">
        <button
          type="button"
          onClick={startPreview}
          disabled={!!picking}
          title={rendering ? 'rendering the preview…' : active && preview.playing ? 'stop' : 'hear it at your tempo and key (free)'}
          aria-label={active && preview.playing ? `Stop preview of ${row.title}` : `Preview ${row.title}`}
          className={`w-8 h-8 shrink-0 rounded-md flex items-center justify-center disabled:opacity-50 ${t.button}`}
        >
          {rendering
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
            : active && preview.playing
              ? <Square className="w-3 h-3 text-ember-500" />
              : <Play className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          disabled={!!picking}
          onClick={() => onPick(row)}
          className="group min-w-0 text-left disabled:opacity-60"
          title="grab this track"
        >
          <span className={`block font-display font-bold uppercase tracking-wide text-[12px] truncate ${t.text}`}>
            {row.title}
          </span>
          <span className={`block font-mono text-[11px] truncate ${t.textMuted}`}>
            {row.artist || 'unknown artist'}
            {row.year ? ` · ${row.year}` : ''}
            {row.duration ? ` · ${formatDuration(row.duration)}` : ''}
            {row.playCount ? ` · played ${row.playCount}×` : ''}
          </span>
        </button>

        <span className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
          <span className="text-right">
            <span className={`block ${t.text}`}>
              {row.lowConfidence && <span className={t.textDimmed} title={`key confidence ${row.confidence}`}>~</span>}
              {keyName} <span className={t.textDimmed}>{row.camelot}</span>
            </span>
            <span className={`block ${t.textMuted}`}>
              {row.stale && <span title="Measured by the old tempo detector — being re-done.">~</span>}
              {Math.round(row.bpm)} BPM
            </span>
          </span>
          <span className="text-right w-[92px]">
            <span className={`block ${t.text}`}>
              {row.bucket === 'shift' ? `pitch ${formatSemitones(row.semitones)}` : 'in key'}
            </span>
            <span className={`block ${t.textMuted}`}>tempo {formatPercent(row.percent)}</span>
          </span>
          {row.durationMismatch && (
            <AlertTriangle
              className="w-3.5 h-3.5 text-[#EF4444] shrink-0"
              title="What we analysed was a very different length from the library track — probably an extended mix or the wrong upload."
            />
          )}
          {busy
            ? <Loader2 className="w-4 h-4 shrink-0 animate-spin text-ember-500" />
            : <Download className={`w-4 h-4 shrink-0 ${isDark ? 'text-ember-500/40' : 'text-ember-600/40'}`} aria-hidden="true" />}
        </span>
      </div>

      {active && (
        <div className={`px-2.5 pb-2.5 pt-0 ${isDark ? 'text-[#9AA4B0]' : 'text-[#4B5563]'}`}>
          {failed
            ? <p className="font-mono text-[11px] text-[#EF4444]">{preview.current.error}</p>
            : rendering
              ? <p className="font-mono text-[11px]">{preview.current?.phase === 'fetching' ? 'fetching 20 seconds…' : preview.current?.phase === 'pitching' ? 'pitching and stretching…' : 'preparing…'}</p>
              : <KeyCheck row={row} onKeyFixed={onKeyFixed} t={t} />}
        </div>
      )}
    </div>
  );
}

/**
 * The key is the weakest number here — 65% exact, and confidence doesn't separate right
 * from wrong. While the preview plays, offer the detected key and its relative (the most
 * common confusion by far) with a triad to play against the record. Picking one writes it
 * back to the library as a manual key, which the batch will never overwrite.
 */
function KeyCheck({ row, onKeyFixed, t }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(null);
  const [saved, setSaved] = useState(null);
  const stopRef = useRef(null);

  useEffect(() => () => stopRef.current?.(), []);

  const candidates = useMemo(() => {
    const detected = { key: row.key, mode: row.mode };
    const list = [detected];
    const rel = relativeKey(detected);
    if (rel) list.push(rel);
    // Anything the detector itself offered, if the row was analysed recently enough to have it.
    for (const alt of row.keyAlternatives || []) {
      if (!list.some(c => c.key === alt.key && c.mode === alt.mode)) list.push(alt);
    }
    return list.slice(0, 3);
  }, [row]);

  if (!row.key) return null;

  const label = c => `${displayKeyName(c)}${c.mode === 'minor' ? 'm' : ''}`;

  const hear = (c) => {
    stopRef.current?.();
    stopRef.current = playKeyReference(c, { seconds: 2.5 });
  };

  const choose = async (c) => {
    if (!row.id) return;
    setSaving(label(c));
    try {
      await helperSetLibraryKey(row.id, c.key, c.mode);
      onKeyFixed({ key: c.key, mode: c.mode, confidence: 100, keySource: 'manual' });
      setSaved(label(c));
      toast.success(`${row.title} is ${label(c)} — saved, and the batch won't overwrite it.`);
    } catch (err) {
      toast.error(err.message || 'Could not save that key');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="font-mono text-[11px]">does it sound like</span>
      {candidates.map((c) => {
        const isSaved = saved === label(c);
        const isCurrent = c.key === row.key && c.mode === row.mode;
        return (
          <span key={label(c)} className="flex items-center">
            <button
              type="button"
              onClick={() => hear(c)}
              className={`px-2 py-1 rounded-l-md font-mono text-[11px] flex items-center gap-1 ${t.button}`}
              title={`play a ${label(c)} chord over it`}
            >
              <Volume2 className="w-3 h-3" /> {label(c)}
            </button>
            <button
              type="button"
              onClick={() => choose(c)}
              disabled={!!saving || !row.id || (isCurrent && row.keySource === 'manual')}
              className={`px-1.5 py-1 rounded-r-md border-l-0 font-mono text-[11px] disabled:opacity-40 ${t.button}`}
              title={isCurrent ? 'confirm this key' : `save ${label(c)} as the key`}
            >
              {saving === label(c)
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Check className={`w-3 h-3 ${isSaved ? 'text-[#34D399]' : ''}`} />}
            </button>
          </span>
        );
      })}
      {saved && <span className="font-mono text-[11px] text-[#34D399]">saved {saved}</span>}
    </div>
  );
}

export default ProjectMatches;
