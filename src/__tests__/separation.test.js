// @vitest-environment node
/* global process */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectiveQuality, qualityCaption, QUALITY_OPTIONS } from '../utils/stemFiles';
import { expectedSeconds } from '../../api/check-stems.js';

describe('quality options', () => {
  it('6-stem always runs its one model; unknown values fall back to Best', () => {
    expect(QUALITY_OPTIONS.map(q => q.id)).toEqual(['best', 'fast']);
    expect(effectiveQuality('fast', 'vocals')).toBe('fast');
    expect(effectiveQuality('fast', 'stems6')).toBe('best');
    expect(effectiveQuality('studio', 'vocals')).toBe('best');
    expect(qualityCaption('best', 'vocals')).toMatch(/4 passes/);
    expect(qualityCaption('best', 'stems6')).toMatch(/weakest vocals/);
  });
});

describe('progress estimate', () => {
  it('scales with the model and the number of shifts', () => {
    const one = expectedSeconds({ model_name: 'htdemucs_ft', shifts: 1 });
    const four = expectedSeconds({ model_name: 'htdemucs_ft', shifts: 4 });
    expect(four - 25).toBe(4 * (one - 25));
    expect(expectedSeconds({ model_name: 'htdemucs', shifts: 1 })).toBeLessThan(one);
    expect(expectedSeconds(undefined)).toBeGreaterThan(0);
  });
});

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = () => {};
  return res;
}

describe('separate-stems → Replicate input', () => {
  const realFetch = globalThis.fetch;
  let sent;
  let handler;
  let issueToken;

  beforeEach(async () => {
    process.env.LAB_PASSWORD = 'pw';
    process.env.REPLICATE_API_TOKEN = 'r8_test';
    vi.resetModules(); // the route reads REPLICATE_API_TOKEN at import
    ({ issueToken } = await import('../../api/_auth.js'));
    ({ default: handler } = await import('../../api/separate-stems.js'));
    sent = null;
    globalThis.fetch = vi.fn(async (_url, init) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: 'abcdefghijklmnopqrstu', status: 'starting', created_at: new Date().toISOString() }), { status: 201 });
    });
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  const run = async (body) => {
    const res = mockRes();
    await handler({
      method: 'POST',
      headers: { authorization: `Bearer ${issueToken().token}`, 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 250)}` },
      body: { audioUrl: 'https://a.public.blob.vercel-storage.com/s.flac', ...body },
    }, res);
    return res;
  };

  it('Best vocals = htdemucs_ft, two-stem, 4 shifts, FLAC', async () => {
    const res = await run({ mode: 'vocals', quality: 'best' });
    expect(res.statusCode).toBe(200);
    expect(sent.input).toMatchObject({ model_name: 'htdemucs_ft', stem: 'vocals', shifts: 4, output_format: 'flac' });
  });

  it('Fast stays a single pass', async () => {
    await run({ mode: 'stems4', quality: 'fast' });
    expect(sent.input).toMatchObject({ model_name: 'htdemucs', shifts: 1 });
    expect(sent.input.stem).toBeUndefined();
  });

  it('6 stems runs htdemucs_6s', async () => {
    await run({ mode: 'stems6', quality: 'fast' });
    expect(sent.input.model_name).toBe('htdemucs_6s');
  });
});
