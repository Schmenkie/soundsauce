// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseLiveSet, SCALE_NAMES } from '../../helper/liveSet.mjs';

/**
 * The shape Live 12.4 writes, trimmed to what the parser looks at. The per-clip
 * <ScaleInformation> blocks come first on purpose — the song-level one is the one
 * after </Grid>, and picking the first match would be wrong.
 */
const setXml = ({ bpm = '131.999908', root = 11, name = 1, inKey = 'true' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12402" Creator="Ableton Live 12.4.16">
  <LiveSet>
    <Tracks>
      <AudioTrack Id="8">
        <AudioClip Id="1">
          <ScaleInformation>
            <Root Value="5" />
            <Name Value="4" />
          </ScaleInformation>
          <IsInKey Value="true" />
        </AudioClip>
      </AudioTrack>
    </Tracks>
    <MainTrack>
      <DeviceChain><Mixer>
        <Tempo>
          <LomId Value="0" />
          <Manual Value="${bpm}" />
          <MidiControllerRange><Min Value="60" /><Max Value="200" /></MidiControllerRange>
        </Tempo>
      </Mixer></DeviceChain>
    </MainTrack>
    <Grid>
      <FixedNumerator Value="1" />
      <SnapToGrid Value="true" />
    </Grid>
    <ScaleInformation>
      <Root Value="${root}" />
      <Name Value="${name}" />
    </ScaleInformation>
    <InKey Value="${inKey}" />
  </LiveSet>
</Ableton>`;

describe('parseLiveSet', () => {
  it('reads the tempo and the song scale, not a clip scale', () => {
    const s = parseLiveSet(setXml());
    // The clip above is F Lydian; the song is B minor.
    expect(s).toMatchObject({
      bpm: 132, root: 11, scaleIndex: 1, scaleName: 'Minor',
      key: 'B', mode: 'minor', keyIsDefault: false, inKey: true,
    });
    expect(s.creator).toBe('Ableton Live 12.4.16');
  });

  it('rounds the tempo Live stores but keeps real precision', () => {
    expect(parseLiveSet(setXml({ bpm: '131.999908' })).bpm).toBe(132);
    expect(parseLiveSet(setXml({ bpm: '129.999817' })).bpm).toBe(130);
    expect(parseLiveSet(setXml({ bpm: '128.5' })).bpm).toBe(128.5);
    expect(parseLiveSet(setXml({ bpm: '144' })).bpm).toBe(144);
  });

  it('flags C major, because an untouched set looks exactly like one', () => {
    const s = parseLiveSet(setXml({ root: 0, name: 0 }));
    expect(s).toMatchObject({ key: 'C', mode: 'major', keyIsDefault: true });
  });

  it('a set genuinely in another key is never flagged as default', () => {
    expect(parseLiveSet(setXml({ root: 0, name: 1 })).keyIsDefault).toBe(false); // C minor
    expect(parseLiveSet(setXml({ root: 9, name: 0 })).keyIsDefault).toBe(false); // A major
  });

  it('maps every pitch class', () => {
    const names = Array.from({ length: 12 }, (_, i) => parseLiveSet(setXml({ root: i })).key);
    expect(names).toEqual(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);
  });

  it('reads a modal scale as the triad it is built on', () => {
    expect(parseLiveSet(setXml({ root: 2, name: 2 }))).toMatchObject({
      key: 'D', scaleName: 'Dorian', mode: 'minor',
    });
    expect(parseLiveSet(setXml({ root: 7, name: 3 }))).toMatchObject({
      key: 'G', scaleName: 'Mixolydian', mode: 'major',
    });
  });

  it('names a scale past the end of the list by its number and leaves the mode open', () => {
    const s = parseLiveSet(setXml({ name: 99 }));
    expect(s.scaleName).toBe('scale 99');
    expect(s.mode).toBeNull();
    expect(SCALE_NAMES[0]).toBe('Major');
    expect(SCALE_NAMES[1]).toBe('Minor');
  });

  it('a set from before Live 12 has a tempo and no scale', () => {
    const xml = `<Ableton Creator="Ableton Live 11.3.21"><LiveSet>
      <Tempo><Manual Value="126" /></Tempo>
      <Grid><SnapToGrid Value="true" /></Grid>
    </LiveSet></Ableton>`;
    expect(parseLiveSet(xml)).toMatchObject({
      bpm: 126, key: null, mode: null, root: null, keyIsDefault: false,
    });
  });

  it('survives a file with nothing it recognises', () => {
    expect(parseLiveSet('<Ableton><LiveSet /></Ableton>')).toMatchObject({
      bpm: null, key: null, mode: null, keyIsDefault: false, inKey: null,
    });
  });
});
