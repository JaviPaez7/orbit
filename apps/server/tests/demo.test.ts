import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_EMAIL_DOMAIN, DEMO_WORKSPACE_SLUGS } from '../src/config/demo';
import { env } from '../src/config/env';
import { nextResetAt } from '../src/services/demo-reset.service';
import { USERS, WORKSPACES } from '../prisma/seed-data';
import { prisma } from '../src/db/client';
import {
  TEST_PASSWORD,
  api,
  closeApp,
  createUser,
  createWorkspace,
  getApp,
  resetDatabase,
} from './helpers/api';

/**
 * The public demo shares its seeded accounts between visitors. With DEMO_MODE
 * on, nobody can lock them (password/email) or delete the seeded workspaces;
 * everything else stays editable and is restored by the daily reset.
 */
describe('public demo', () => {
  beforeAll(async () => {
    await getApp();
    await resetDatabase();
  });

  afterEach(() => {
    env.DEMO_MODE = false;
  });

  afterAll(async () => {
    await closeApp();
  });

  it('keeps the server-side demo constants in step with the seed', () => {
    for (const user of USERS) expect(user.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`)).toBe(true);
    expect([...DEMO_WORKSPACE_SLUGS].sort()).toEqual(WORKSPACES.map((ws) => ws.slug).sort());
  });

  it('schedules the reset at the next occurrence of the hour (UTC)', () => {
    expect(nextResetAt(4, new Date('2026-12-16T03:59:00Z')).toISOString()).toBe(
      '2026-12-16T04:00:00.000Z',
    );
    expect(nextResetAt(4, new Date('2026-12-16T04:00:00Z')).toISOString()).toBe(
      '2026-12-17T04:00:00.000Z',
    );
    expect(nextResetAt(0, new Date('2026-12-31T23:30:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('refuses password and email changes on demo accounts in demo mode', async () => {
    const demo = await createUser({ email: `visitor@${DEMO_EMAIL_DOMAIN}` });
    env.DEMO_MODE = true;

    const password = await api('POST', '/users/me/password', {
      user: demo,
      payload: { currentPassword: TEST_PASSWORD, newPassword: 'Changed12345' },
    });
    expect(password.status).toBe(403);

    const email = await api('PATCH', '/users/me', {
      user: demo,
      payload: { email: 'someone@else.test' },
    });
    expect(email.status).toBe(403);

    // The rest of the profile stays editable.
    const name = await api('PATCH', '/users/me', { user: demo, payload: { name: 'Visitor' } });
    expect(name.status).toBe(200);

    // Outside demo mode the same account behaves normally.
    env.DEMO_MODE = false;
    const allowed = await api('POST', '/users/me/password', {
      user: demo,
      payload: { currentPassword: TEST_PASSWORD, newPassword: 'Changed12345' },
    });
    expect(allowed.status).toBe(200);
  });

  it('leaves regular accounts alone in demo mode', async () => {
    const regular = await createUser();
    env.DEMO_MODE = true;
    const response = await api('POST', '/users/me/password', {
      user: regular,
      payload: { currentPassword: TEST_PASSWORD, newPassword: 'Changed12345' },
    });
    expect(response.status).toBe(200);
  });

  it('refuses to delete a seeded workspace in demo mode, but not others', async () => {
    const seeded = await createWorkspace(['owner']);
    await prisma.workspace.update({
      where: { id: seeded.id },
      data: { slug: DEMO_WORKSPACE_SLUGS[0] },
    });
    const own = await createWorkspace(['owner']);
    env.DEMO_MODE = true;

    const blocked = await api('DELETE', `/workspaces/${seeded.id}`, { user: seeded.owner });
    expect(blocked.status).toBe(403);
    expect(await prisma.workspace.count({ where: { id: seeded.id } })).toBe(1);

    const deleted = await api('DELETE', `/workspaces/${own.id}`, { user: own.owner });
    expect(deleted.status).toBe(200);
  });
});
