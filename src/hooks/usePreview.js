import { useState, useRef, useCallback, useEffect } from 'react';
import { helperStartPreview, helperPreviewState, helperPreviewAudioUrl } from '../lib/helper';

const POLL_MS = 700;

/**
 * Twenty seconds of a track, pitched and stretched into the project, played in the page.
 *
 * The helper does the work locally — no GPU, no Blob, nothing kept — and caches by the
 * whole request, so the first listen takes about six seconds and every repeat is instant.
 * One preview plays at a time: starting another stops the one before it.
 */
export function usePreview() {
  const [current, setCurrent] = useState(null); // { key, id, status, phase, error }
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef(null);
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(false);
    setCurrent(null);
  }, []);

  /**
   * @param {string} key    which row this is, so the UI can mark it
   * @param {object} params { url, query, start, seconds, semitones, tempoRatio }
   */
  const play = useCallback(async (key, params) => {
    // Clicking the row that's already playing is a stop.
    if (current?.key === key && playing) { stop(); return; }

    const token = ++tokenRef.current;
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(false);
    setCurrent({ key, id: null, status: 'running', phase: 'queued', error: null });

    try {
      const { id, ready } = await helperStartPreview(params);
      if (token !== tokenRef.current || !mountedRef.current) return;

      if (!ready) {
        for (;;) {
          await new Promise(r => setTimeout(r, POLL_MS));
          if (token !== tokenRef.current || !mountedRef.current) return;
          const state = await helperPreviewState(id);
          if (token !== tokenRef.current || !mountedRef.current) return;
          setCurrent(c => (c && c.key === key ? { ...c, id, phase: state.phase, status: state.status } : c));
          if (state.status === 'done') break;
          if (state.status === 'error') throw new Error(state.error || 'preview failed');
          if (state.status === 'unknown') throw new Error('the helper lost that preview');
        }
      }

      const audio = new Audio(helperPreviewAudioUrl(id));
      audio.addEventListener('ended', () => {
        if (token === tokenRef.current && mountedRef.current) setPlaying(false);
      });
      audioRef.current = audio;
      await audio.play();
      if (token !== tokenRef.current || !mountedRef.current) { audio.pause(); return; }
      setCurrent({ key, id, status: 'done', phase: 'playing', error: null });
      setPlaying(true);
    } catch (err) {
      if (token !== tokenRef.current || !mountedRef.current) return;
      setCurrent({ key, id: null, status: 'error', phase: null, error: err.message });
      setPlaying(false);
    }
  }, [current, playing, stop]);

  return {
    play,
    stop,
    /** Which row is loading or playing, and what it's doing. */
    current,
    playing,
    isActive: key => current?.key === key,
  };
}
