import { spawn } from 'node:child_process';
import type { FastifyBaseLogger } from 'fastify';
import { serverRoot } from '../config/env.js';

const RETRY_DELAY_MS = 5 * 60_000;

/** The next occurrence of `hourUtc`:00 strictly after `from`. */
export function nextResetAt(hourUtc: number, from = new Date()): Date {
  const next = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), hourUtc, 0, 0, 0),
  );
  if (next.getTime() <= from.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/**
 * Re-runs the deterministic seed (`prisma/seed.ts`) in a child process. The
 * seed is relative to "now", so a daily run keeps the public demo current —
 * active cycle, burndown, due dates, inbox — and undoes whatever visitors did.
 */
function runSeed(log: FastifyBaseLogger): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
      cwd: serverRoot,
      env: process.env,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', (error) => {
      log.error({ err: error }, 'demo reset could not start');
      resolve(false);
    });
    child.on('exit', (code) => {
      if (code === 0) {
        log.info('demo data reset');
        resolve(true);
      } else {
        log.error({ code, stderr }, 'demo reset failed');
        resolve(false);
      }
    });
  });
}

/** Schedules the reset every day at `hourUtc`. Returns a function that stops it. */
export function scheduleDemoReset(log: FastifyBaseLogger, hourUtc: number): () => void {
  let timer: NodeJS.Timeout | undefined;

  const arm = (at: Date) => {
    timer = setTimeout(() => void fire(), at.getTime() - Date.now());
    timer.unref();
    log.info({ at: at.toISOString() }, 'demo reset scheduled');
  };

  const fire = async () => {
    const ok = (await runSeed(log)) || (await retryLater());
    if (!ok) log.error('demo reset failed twice; next attempt tomorrow');
    arm(nextResetAt(hourUtc));
  };

  // One retry, a few minutes later, so a transient failure does not leave the
  // demo half-seeded for a whole day.
  const retryLater = () =>
    new Promise<boolean>((resolve) => {
      const retry = setTimeout(() => void runSeed(log).then(resolve), RETRY_DELAY_MS);
      retry.unref();
    });

  arm(nextResetAt(hourUtc));
  return () => clearTimeout(timer);
}
