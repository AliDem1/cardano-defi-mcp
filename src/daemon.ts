#!/usr/bin/env node
/**
 * cardano-defi-mcp trigger daemon.
 * Evaluates armed price triggers, builds action transactions when conditions fire
 * (multi-source + wick-guarded), and queues them for human approval. v1 NEVER
 * auto-signs — pre-authorized execution is a Phase-5+, red-team-gated feature.
 *
 * Run directly:        node dist/daemon.js [--once]
 * Or via main entry:   cardano-defi-mcp --daemon [--once]
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { SERVER_NAME, SERVER_VERSION } from './server/server.js';

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 = liveness probe only
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // exists but not ours to signal
  }
}

/**
 * Single-instance guard (round-8 audit-chain race fix): two daemons on one config dir
 * used to interleave audit writes and duplicate trigger evaluation. Claims
 * `<dir>/daemon.lock` atomically ('wx'); refuses to start if a live pid holds it,
 * reclaims the lock if the holder is dead. The lock is released on process exit
 * (only if we still own it).
 */
function claimDaemonLock(dir: string): void {
  const lockPath = join(dir, 'daemon.lock');
  for (;;) {
    try {
      writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let holder: number | null = null;
      try { holder = Number.parseInt(readFileSync(lockPath, 'utf8'), 10); } catch { /* vanished */ }
      if (holder !== null && Number.isInteger(holder) && holder > 0 && pidAlive(holder)) {
        process.stderr.write(
          `fatal: another daemon (pid ${holder}) is already running for this config dir — refusing to start a second one\n`,
        );
        process.exit(1);
      }
      // recursive+force: a corrupted lock (stale file, garbage, or even a directory
      // left by an external actor) must be reclaimable — force alone throws EISDIR on dirs.
      rmSync(lockPath, { recursive: true, force: true });
    }
  }
  process.on('exit', () => {
    try {
      if (readFileSync(lockPath, 'utf8') === String(process.pid)) rmSync(lockPath, { force: true });
    } catch { /* lock already gone */ }
  });
}

export async function runDaemon(): Promise<void> {
  const once = process.argv.includes('--once');
  const deps = createApp();
  claimDaemonLock(deps.loaded.dir);
  deps.audit.log({
    event: 'daemon_start',
    version: SERVER_VERSION,
    intervalSeconds: deps.cfg.daemonIntervalSeconds,
    once,
    network: deps.cfg.network,
    mode: deps.cfg.mode,
  });
  process.stderr.write(
    `${SERVER_NAME} daemon v${SERVER_VERSION} — interval ${deps.cfg.daemonIntervalSeconds}s${once ? ' (single tick)' : ''}, network=${deps.cfg.network} mode=${deps.cfg.mode}\n`,
  );

  const tick = async (): Promise<void> => {
    try {
      const r = await deps.triggerEngine.tick();
      deps.audit.log({ event: 'daemon_tick', checked: r.checked, fired: r.fired, errorCount: r.errors.length });
      if (r.fired.length > 0 || r.errors.length > 0) {
        process.stderr.write(`[tick] checked=${r.checked} fired=${JSON.stringify(r.fired)} errors=${JSON.stringify(r.errors)}\n`);
      }
    } catch (e) {
      const msg = e instanceof Error ? (e.stack ?? e.message) : String(e);
      deps.audit.log({ event: 'daemon_tick_error', error: msg });
      process.stderr.write(`[tick error] ${msg}\n`);
    }
  };

  await tick();
  if (once) return;

  const timer = setInterval(() => void tick(), deps.cfg.daemonIntervalSeconds * 1000);
  const shutdown = (): void => {
    clearInterval(timer);
    deps.audit.log({ event: 'daemon_stop' });
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Direct execution (node dist/daemon.js). When imported (index.ts --daemon branch),
// the caller invokes runDaemon() — this guard prevents double-start.
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  runDaemon().catch((e: unknown) => {
    process.stderr.write(`fatal: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exit(1);
  });
}