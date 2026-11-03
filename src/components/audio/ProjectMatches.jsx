import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import { rankSamples, formatPercent, formatSemitones } from '../../utils/sampleMatch';
import { formatDuration } from '../../lib/helper';
import { displayKeyName } from '../../utils/stemFiles';

const TOLERANCES = [
  { pct: 0.03, label: '±3%' },
  { pct: 0.06, label: '±6%' },
  { pct: 0.08, label: '±8%' },
  { pct: 0.12, label: '±12%' },
];

/**
 * Tracks from the library that fit the project, grouped by how much work each needs:
 * the ones that drop straight in, then a semitone of pitching, then two, and so on.
 *
 * The shift is reported against **the track**, not the project — in this flow the
 * project is already committed and the song is what gets pitched to meet it.
 */
export function ProjectMatches({ target, tracks, loading, onPick, picking, theme, t }) {
  const isDark = theme === 'dark';
  const [tolerance, setTolerance] = useState(0.08);
  const [maxSemitones, setMaxSemitones] = useState(2);

  const groups = useMemo(() => {
    if (!target?.bpm || !tracks?.length) return [];
    const rows = rankSamples(tracks, target, {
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
  }, [target, tracks, tolerance, maxSemitones]);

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
                <li key={row.id || `${row.artist}-${row.title}`}>
                  <MatchRow row={row} onPick={onPick} picking={picking} isDark={isDark} t={t} />
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      <p className={`font-mono text-[11px] mt-2 ${t.textDimmed}`}>
        Click one to grab it. The full view, with playlist syncing and the analysis batch, is{' '}
        <Link to="/sample" className="underline hover:text-ember-500">find a sample</Link>.
      </p>
    </div>
  );
}

function MatchRow({ row, onPick, picking, isDark, t }) {
  const busy = picking === (row.id || `${row.artist}-${row.title}`);
  const keyName = row.key
    ? `${displayKeyName({ key: row.key, mode: row.mode })}${row.mode === 'minor' ? 'm' : ''}`
    : row.camelot;

  return (
    <button
      type="button"
      disabled={!!picking}
      onClick={() => onPick(row)}
      className={`group w-full text-left grid grid-cols-[1fr_auto] gap-3 items-center p-2.5 rounded-md border transition-colors disabled:opacity-60 ${
        isDark ? 'border-[#1C2027] hover:border-[#2A3039] hover:bg-[#14171C]' : 'border-[#D9DDE3] hover:border-[#B8BEC7] hover:bg-white'
      }`}
    >
      <span className="min-w-0">
        <span className={`block font-display font-bold uppercase tracking-wide text-[12px] truncate ${t.text}`}>
          {row.title}
        </span>
        <span className={`block font-mono text-[11px] truncate ${t.textMuted}`}>
          {row.artist || 'unknown artist'}
          {row.year ? ` · ${row.year}` : ''}
          {row.duration ? ` · ${formatDuration(row.duration)}` : ''}
          {row.playCount ? ` · played ${row.playCount}×` : ''}
        </span>
      </span>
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
          : <Download className={`w-4 h-4 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'text-ember-500' : 'text-ember-600'}`} aria-hidden="true" />}
      </span>
    </button>
  );
}

export default ProjectMatches;
