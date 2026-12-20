import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Notifier } from '../../src/triggers/notifier.js';
import { AuditLogger } from '../../src/audit/logger.js';
import { cleanupTmpDirs, tmpDir } from '../helpers.js';

/**
 * Notifier delivery — real local HTTP server (no fetch mocks): proves the
 * trigger-notification path actually POSTs kind+payload, audits every attempt,
 * and NEVER breaks the pipeline on delivery failure.
 */
describe('Notifier', () => {
  let server: Server;
  let port = 0;
  const received: { body: string; contentType: string | undefined }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        received.push({ body, contentType: req.headers['content-type'] });
        if (req.url === '/fail') { res.writeHead(500); res.end('boom'); return; }
        res.writeHead(200);
        res.end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    cleanupTmpDirs();
  });

  it('posts kind+payload to the webhook (JSON) and audits the attempt', async () => {
    const dir = tmpDir('cdmcp-notify-');
    const audit = new AuditLogger(dir);
    const n = new Notifier(`http://127.0.0.1:${port}/hook`, audit);
    await n.notify('trigger_fired', { jobId: 'j1', price: 0.5 });

    expect(received.length).toBe(1);
    expect(received[0].contentType).toBe('application/json');
    const sent = JSON.parse(received[0].body) as Record<string, unknown>;
    expect(sent.kind).toBe('trigger_fired');
    expect(sent.jobId).toBe('j1');
    expect(sent.price).toBe(0.5);
    expect(typeof sent.asOf).toBe('string');

    const events = audit.recent(10).map((e) => String(e.event));
    expect(events).toContain('notify');
    expect(events).not.toContain('notify_failed');
  });

  it('never throws on delivery failure — audits notify_failed instead', async () => {
    const dir = tmpDir('cdmcp-notify-');
    const audit = new AuditLogger(dir);
    const n = new Notifier('http://127.0.0.1:1/hook', audit); // port 1 → connection refused
    await expect(n.notify('trigger_fired', { jobId: 'j2' })).resolves.toBeUndefined();
    const events = audit.recent(10).map((e) => String(e.event));
    expect(events).toContain('notify');
    expect(events).toContain('notify_failed');
  });

  it('audits notify_failed when the webhook responds non-2xx (round-12 fix)', async () => {
    const dir = tmpDir('cdmcp-notify-');
    const audit = new AuditLogger(dir);
    const n = new Notifier(`http://127.0.0.1:${port}/fail`, audit);
    await expect(n.notify('trigger_fired', { jobId: 'j3' })).resolves.toBeUndefined();
    const events = audit.recent(10).map((e) => String(e.event));
    expect(events).toContain('notify');
    expect(events).toContain('notify_failed'); // 500 must not pass silently
  });

  it('audits but no-ops without a webhook URL', async () => {
    const dir = tmpDir('cdmcp-notify-');
    const audit = new AuditLogger(dir);
    const n = new Notifier(undefined, audit);
    await expect(n.notify('x', {})).resolves.toBeUndefined();
    const events = audit.recent(5).map((e) => String(e.event));
    expect(events).toContain('notify');
    expect(events).not.toContain('notify_failed');
  });
});