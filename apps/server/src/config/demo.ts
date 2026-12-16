import { env } from './env.js';
import { ForbiddenError } from '../lib/errors.js';

/**
 * The public demo (orbit.javistudio.dev) shares a handful of seeded accounts
 * between every visitor. These values mirror `prisma/seed-data.ts`, which runs
 * outside the compiled app; `tests/demo.test.ts` fails if the two drift apart.
 */
export const DEMO_EMAIL_DOMAIN = 'orbit.dev';
export const DEMO_WORKSPACE_SLUGS: readonly string[] = ['orbit-labs', 'northwind-studio'];

export function isDemoAccount(email: string): boolean {
  return env.DEMO_MODE && email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
}

/**
 * One visitor changing a shared account's password or email, or deleting a
 * seeded workspace, would break the demo for everyone until the next reset.
 * Everything else (issues, boards, cycles, members) stays editable: that is the
 * point of the demo, and the daily reset restores it.
 */
export function assertDemoAccountEditable(email: string, action: string): void {
  if (isDemoAccount(email)) {
    throw new ForbiddenError(
      `Demo accounts are shared, so ${action} is disabled. Create your own account to try it.`,
    );
  }
}

export function assertDemoWorkspaceDeletable(slug: string): void {
  if (env.DEMO_MODE && DEMO_WORKSPACE_SLUGS.includes(slug)) {
    throw new ForbiddenError(
      'This demo workspace is shared by every visitor, so it cannot be deleted. It resets daily.',
    );
  }
}
