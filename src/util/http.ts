/**
 * Shared HTTP layer: timeout, retry with backoff (429/5xx), in-memory GET cache,
 * secret redaction. Every adapter goes through here (docs/03 §4).
 */
import { createHash } from 'node:crypto';
import { TypedError } from './errors.js';

export interface HttpOptions {
  timeoutMs?: number;
  retries?: number;        // extra attempts on 429/5xx/network errors (default 2)
  retry5xx?: boolean;      // set false for APIs that return 500 on validation errors (e.g. Surf) — docs/02 §5
  cacheTtlMs?: number;     // in-memory GET cache TTL (default 0 = off)
  headers?: Record<string, string>;
  label?: string;          // adapter name used in error messages
  secrets?: string[];      // secret values to redact from captured error bodies
}

interface CacheEntry { at: number; body: string }
const cache = new Map<string, CacheEntry>();

export function clearHttpCache(): void {
  cache.clear();
}

export function redact(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length > 3) out = out.split(s).join('***');
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function backoffMs(retryAfter: string | null, attempt: number): number {
  const ra = retryAfter ? Number(retryAfter) * 1000 : NaN;
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra, 10_000);
  return Math.min(500 * 2 ** attempt, 5_000);
}

export async function httpJson<T = unknown>(
  url: string,
  init: RequestInit = {},
  opts: HttpOptions = {},
): Promise<T> {
  const {
    timeoutMs = 20_000,
    retries = 2,
    retry5xx = true,
    cacheTtlMs = 0,
    label = 'http',
    secrets = [],
  } = opts;
  const method = (init.method ?? 'GET').toUpperCase();
  const cacheKey = createHash('sha256').update(`${method} ${url} ${String(init.body ?? '')}`).digest('hex');

  if (method === 'GET' && cacheTtlMs > 0) {
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < cacheTtlMs) {
      try { return JSON.parse(hit.body) as T; } catch { cache.delete(cacheKey); }
    }
  }

  let lastErr: TypedError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        method,
        headers: {
          Accept: 'application/json',
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.headers ?? {}),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: ctrl.signal,
      });
      const text = await res.text();
      clearTimeout(timer);

      if (res.status === 429 || res.status >= 500) {
        const retryable = res.status === 429 || retry5xx;
        lastErr = new TypedError(
          res.status === 429 ? 'RATE_LIMITED' : retry5xx ? 'NETWORK_DOW' : 'UPSTREAM_ERROR',
          `${label}: HTTP ${res.status} on ${method} ${url}`,
          {
            status: res.status,
            retryAfter: res.headers.get('retry-after') ?? undefined,
            body: redact(text.slice(0, 300), secrets),
          },
        );
        if (retryable && attempt < retries) {
          await sleep(backoffMs(res.headers.get('retry-after'), attempt));
          continue;
        }
        throw lastErr;
      }

      if (!res.ok) {
        throw new TypedError('UPSTREAM_ERROR', `${label}: HTTP ${res.status} on ${method} ${url}`, {
          status: res.status,
          body: redact(text.slice(0, 500), secrets),
        });
      }

      if (method === 'GET' && cacheTtlMs > 0) {
        cache.set(cacheKey, { at: Date.now(), body: text });
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new TypedError('UPSTREAM_ERROR', `${label}: non-JSON response from ${url}`, {
          body: redact(text.slice(0, 200), secrets),
        });
      }
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof TypedError) throw e;
      const isAbort = e instanceof Error && e.name === 'AbortError';
      lastErr = new TypedError(
        'NETWORK_DOW',
        `${label}: ${isAbort ? `timeout after ${timeoutMs}ms` : (e instanceof Error ? e.message : String(e))} on ${method} ${url}`,
        { cause: String(e) },
      );
      if (attempt < retries) {
        await sleep(backoffMs(null, attempt));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr ?? new TypedError('NETWORK_DOW', `${label}: request failed`);
}

/** POST JSON and expect JSON back (convenience wrapper). */
export function httpPost<T = unknown>(url: string, body: unknown, opts: HttpOptions = {}): Promise<T> {
  return httpJson<T>(url, { method: 'POST', body: JSON.stringify(body) }, opts);
}