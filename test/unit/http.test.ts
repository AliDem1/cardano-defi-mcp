import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHttpCache, httpJson, httpPost, redact } from '../../src/util/http.js';
import { installFetchMock } from '../helpers.js';

beforeEach(() => clearHttpCache());
afterEach(() => {
  vi.unstubAllGlobals();
  clearHttpCache();
});

describe('httpJson — success paths', () => {
  it('parses 200 JSON', async () => {
    installFetchMock(() => ({ body: { ok: true } }));
    expect(await httpJson('https://x.test/api')).toEqual({ ok: true });
  });

  it('GET cache serves repeat calls within TTL', async () => {
    const calls = installFetchMock(() => ({ body: { n: 1 } }));
    await httpJson('https://x.test/cached', undefined, { cacheTtlMs: 60_000 });
    await httpJson('https://x.test/cached', undefined, { cacheTtlMs: 60_000 });
    expect(calls.length).toBe(1);
  });

  it('POST is never cached', async () => {
    const calls = installFetchMock(() => ({ body: {} }));
    await httpPost('https://x.test/p', { a: 1 }, {});
    await httpPost('https://x.test/p', { a: 1 }, {});
    expect(calls.length).toBe(2);
  });

  it('httpPost sends JSON body + content-type', async () => {
    const calls = installFetchMock(() => ({ body: { got: true } }));
    const r = await httpPost('https://x.test/p', { hello: 'world' }, {});
    expect(r).toEqual({ got: true });
    expect(String(calls[0].init?.body)).toBe('{"hello":"world"}');
    expect((calls[0].init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });
});

describe('httpJson — retry behavior', () => {
  it('retries 429 then succeeds', async () => {
    let n = 0;
    const calls = installFetchMock(() => {
      n += 1;
      return n === 1 ? { status: 429, body: { e: 1 } } : { body: { done: true } };
    });
    const r = await httpJson('https://x.test/api', undefined, { label: 't' });
    expect(r).toEqual({ done: true });
    expect(calls.length).toBe(2);
  }, 15_000);

  it('surfaces RATE_LIMITED after exhausting retries (with retryAfter detail)', async () => {
    const calls = installFetchMock(() => ({ status: 429, body: {}, headers: { 'retry-after': '0' } }));
    const p = httpJson('https://x.test/api', undefined, { label: 't', retries: 1 });
    await expect(p).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(calls.length).toBe(2);
  }, 15_000);

  it('persistent 5xx → NETWORK_DOW (retry5xx default true)', async () => {
    const calls = installFetchMock(() => ({ status: 503, body: {} }));
    await expect(httpJson('https://x.test/api', undefined, { label: 't', retries: 1 })).rejects.toMatchObject({
      code: 'NETWORK_DOW',
    });
    expect(calls.length).toBe(2);
  }, 15_000);

  it('retry5xx:false → UPSTREAM_ERROR on first 500, no retry (Surf quirk)', async () => {
    const calls = installFetchMock(() => ({ status: 500, body: { error: 'x' } }));
    await expect(
      httpJson('https://x.test/api', undefined, { label: 't', retry5xx: false, retries: 2 }),
    ).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(calls.length).toBe(1);
  });
});

describe('httpJson — error mapping', () => {
  it('404 → UPSTREAM_ERROR with status detail, no retry', async () => {
    const calls = installFetchMock(() => ({ status: 404, body: { message: 'not found' } }));
    await expect(httpJson('https://x.test/api')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      details: { status: 404 },
    });
    expect(calls.length).toBe(1);
  });

  it('non-JSON 200 → UPSTREAM_ERROR', async () => {
    installFetchMock(() => ({ text: '<html>nope</html>' }));
    await expect(httpJson('https://x.test/api')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('network failure → NETWORK_DOW', async () => {
    installFetchMock(() => {
      throw new Error('ECONNREFUSED');
    });
    await expect(httpJson('https://x.test/api', undefined, { retries: 0 })).rejects.toMatchObject({
      code: 'NETWORK_DOW',
    });
  });

  it('timeout → NETWORK_DOW mentioning the timeout', async () => {
    installFetchMock(() => ({ delayMs: 300, body: {} }));
    await expect(
      httpJson('https://x.test/slow', undefined, { timeoutMs: 40, retries: 0, label: 't' }),
    ).rejects.toThrow(/timeout after 40ms/);
  }, 10_000);

  it('error bodies are secret-redacted (details.body masked; message stays clean)', async () => {
    installFetchMock(() => ({ status: 400, text: 'bad token=supersecretvalue123 here' }));
    try {
      await httpJson('https://x.test/api', undefined, { secrets: ['supersecretvalue123'] });
      expect.unreachable('should throw');
    } catch (e) {
      const err = e as { message: string; details?: { body?: string } };
      expect(err.message).not.toContain('supersecretvalue123');
      expect(err.details?.body).toContain('***');
      expect(err.details?.body ?? '').not.toContain('supersecretvalue123');
    }
  });
});

describe('redact', () => {
  it('masks secret substrings longer than 3 chars', () => {
    expect(redact('key=supersecretvalue123 tail', ['supersecretvalue123'])).toBe('key=*** tail');
    expect(redact('short', ['ab'])).toBe('short'); // ≤3 chars ignored
    expect(redact('nothing here')).toBe('nothing here');
  });
});