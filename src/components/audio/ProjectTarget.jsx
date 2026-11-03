import { useState, useEffect, useCallback } from 'react';
import { Music4, ChevronDown, Loader2 } from 'lucide-react';
import { NOTE_NAMES, camelotOf } from '../../utils/remixMath';
import { helperLiveSets } from '../../lib/helper';

/**
 * "What are you making?" — the project's tempo and key, at the top of the Lab before
 * anything is loaded. Everything below it ranks against this.
 *
 * The tempo and key can come from the most recently saved Ableton set: Live writes
 * both into the .als, though a set left in C major is indistinguishable from one
 * never touched, so that case fills the tempo only.
 */
export function ProjectTarget({ target, onChange, helperOnline, theme, t }) {
  const isDark = theme === 'dark';
  const [sets, setSets] = useState(null);     // null = not looked yet, [] = none found
  const [loadingSets, setLoadingSets] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [usedSet, setUsedSet] = useState(null);

  const input = `px-2 py-1.5 rounded-md border font-mono text-[12px] ${
    isDark ? 'bg-[#0D0F12] border-[#1C2027] text-[#E6E9EE]' : 'bg-white border-[#D9DDE3] text-[#111827]'
  }`;

  const loadSets = useCallback(async () => {
    setLoadingSets(true);
    try {
      const data = await helperLiveSets(8);
      setSets(data?.sets?.filter(s => !s.error && s.bpm) || []);
    } catch {
      setSets([]);
    } finally {
      setLoadingSets(false);
    }
  }, []);

  // Look once when the helper is up, so the button can say whether there's anything.
  useEffect(() => {
    if (helperOnline && sets === null && !loadingSets) loadSets();
  }, [helperOnline, sets, loadingSets, loadSets]);

  const applySet = (set) => {
    // A set sitting at the C-major default was probably never given a scale; taking it
    // at face value would quietly point the whole page at the wrong key.
    const patch = set.keyIsDefault || !set.key
      ? { bpm: set.bpm }
      : { bpm: set.bpm, key: set.key, mode: set.mode || 'minor' };
    onChange({ ...target, ...patch });
    setUsedSet({ ...set, keyUsed: !set.keyIsDefault && !!set.key });
    setPickerOpen(false);
  };

  const latest = sets?.[0];

  return (
    <div className={`rounded-lg border p-4 mb-4 ${isDark ? 'bg-[#0D0F12] border-[#1C2027]' : 'bg-white border-[#D9DDE3]'}`}>
      <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
        <h2 className={`font-display font-bold uppercase tracking-wide text-[13px] ${t.text}`}>
          What are you making?
        </h2>
        <span className={`font-mono text-[11px] ${t.textDimmed}`}>
          camelot <span className="text-[#3B82F6]">{camelotOf(target) || '—'}</span>
        </span>
      </div>

      <div className="flex items-end gap-3 flex-wrap">
        <label className="flex flex-col gap-1">
          <span className={`font-mono text-[10px] uppercase tracking-wider ${t.textDimmed}`}>bpm</span>
          <input
            type="number"
            min="40"
            max="220"
            step="0.01"
            value={target.bpm ?? ''}
            onChange={(e) => onChange({ ...target, bpm: e.target.value === '' ? null : Number(e.target.value) })}
            className={`${input} w-[84px]`}
            aria-label="Project BPM"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className={`font-mono text-[10px] uppercase tracking-wider ${t.textDimmed}`}>key</span>
          <select
            value={target.key}
            onChange={(e) => onChange({ ...target, key: e.target.value })}
            className={input}
            aria-label="Project key"
          >
            {NOTE_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className={`font-mono text-[10px] uppercase tracking-wider ${t.textDimmed}`}>mode</span>
          <select
            value={target.mode}
            onChange={(e) => onChange({ ...target, mode: e.target.value })}
            className={input}
            aria-label="Project mode"
          >
            <option value="minor">minor</option>
            <option value="major">major</option>
          </select>
        </label>

        {helperOnline && !!sets?.length && (
          <div className="relative">
            <div className="flex">
              <button
                type="button"
                onClick={() => applySet(latest)}
                className={`px-3 py-1.5 rounded-l-md font-mono text-[11px] flex items-center gap-1.5 ${t.button}`}
                title={`${latest.name} — ${latest.bpm} BPM${latest.keyIsDefault ? '' : `, ${latest.key} ${latest.scaleName}`}`}
              >
                {loadingSets ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Music4 className="w-3.5 h-3.5" />}
                use my latest Live set
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(o => !o)}
                className={`px-1.5 py-1.5 rounded-r-md border-l-0 ${t.button}`}
                aria-label="Pick another Live set"
                aria-expanded={pickerOpen}
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>

            {pickerOpen && (
              <ul
                className={`absolute right-0 z-20 mt-1 w-[320px] max-h-[280px] overflow-auto rounded-md border py-1 ${
                  isDark ? 'bg-[#14171C] border-[#2A3039]' : 'bg-white border-[#D9DDE3]'
                }`}
              >
                {sets.map(set => (
                  <li key={set.path}>
                    <button
                      type="button"
                      onClick={() => applySet(set)}
                      className={`w-full text-left px-3 py-2 font-mono text-[11px] ${isDark ? 'hover:bg-[#1C2027]' : 'hover:bg-[#F5F6F8]'}`}
                    >
                      <span className={`block truncate ${t.text}`}>{set.name}</span>
                      <span className={`block ${t.textDimmed}`}>
                        {set.bpm} BPM
                        {set.keyIsDefault ? ' · no scale set' : ` · ${set.key} ${set.scaleName}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {usedSet && (
        <p className={`font-mono text-[11px] mt-2 ${t.textMuted}`}>
          from <span className={t.text}>{usedSet.name}</span>
          {usedSet.keyUsed
            ? ` — ${usedSet.bpm} BPM, ${usedSet.key} ${usedSet.scaleName}`
            : ` — ${usedSet.bpm} BPM. That set has no song scale (it reads as C major, which is also the untouched default), so the key is yours to set.`}
        </p>
      )}
    </div>
  );
}

export default ProjectTarget;
