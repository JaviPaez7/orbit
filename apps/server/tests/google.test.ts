import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_EMAIL_DOMAIN } from '../src/config/demo';
import { env } from '../src/config/env';
import { prisma } from '../src/db/client';
import { safeNext } from '../src/lib/safe-next';
import { realtimeHub } from '../src/services/realtime.service';
import { closeApp, createUser, getApp, resetDatabase, TEST_PASSWORD } from './helpers/api';

/**
 * The whole Google sign-in over the real routes and database. Google is fake but
 * checks what the real one does: the code is its own and single use, the
 * redirect_uri matches and the PKCE verifier answers the challenge.
 */
type Person = Record<string, unknown>;

const APP = 'http://localhost:5173';
const NEXT_PASSWORD = `${TEST_PASSWORD}-2`;
const ADA: Person = {
  sub: 'google-ada',
  email: 'Ada@Orbit.test',
  email_verified: true,
  name: 'Ada Lovelace',
};

const google = {
  codes: new Map<string, { params: URLSearchParams; person: Person }>(),
  issued: 0,
  requests: 0,
  /** The person picks an account: Google keeps the challenge and hands out a code. */
  approve(location: string, person: Person): string {
    const params = new URL(location).searchParams;
    const code = `code-${++google.issued}`;
    google.codes.set(code, { params, person });
    return `?${new URLSearchParams({ code, state: params.get('state')! }).toString()}`;
  },
  token(body: URLSearchParams): Response {
    google.requests += 1;
    const grant = google.codes.get(body.get('code') ?? '');
    google.codes.delete(body.get('code') ?? '');
    const challenge = createHash('sha256')
      .update(body.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      !grant ||
      body.get('client_secret') !== 'test-secret' ||
      body.get('redirect_uri') !== grant.params.get('redirect_uri') ||
      grant.params.get('code_challenge_method') !== 'S256' ||
      challenge !== grant.params.get('code_challenge')
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    const claims = {
      iss: 'https://accounts.google.com',
      aud: grant.params.get('client_id'),
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce: grant.params.get('nonce'),
      ...grant.person,
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return Response.json({ id_token: `x.${payload}.x` });
  },
};

let ip = 0;

/** A browser: keeps its cookies and does not follow redirects on its own. */
function browser() {
  const cookies = new Map<string, string>();
  const from = `10.1.0.${++ip}`;
  const request = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const app = await getApp();
    const response = await app.inject({
      method,
      url: `/api${url}`,
      headers: {
        'x-forwarded-for': from,
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      },
      payload,
    });
    for (const cookie of response.cookies) {
      if (cookie.value) cookies.set(cookie.name, encodeURIComponent(cookie.value));
      else cookies.delete(cookie.name);
    }
    return response;
  };
  return {
    cookies,
    request,
    start: (query = '') => request('GET', `/auth/google${query}`),
    async callback(query: string) {
      const response = await request('GET', `/auth/google/callback${query}`);
      expect(response.statusCode).toBe(302);
      return new URL(String(response.headers.location));
    },
    async enter(person: Person, query = '') {
      const start = await this.start(query);
      return this.callback(google.approve(String(start.headers.location), person));
    },
    login: (email: string, password: string) => request('POST', '/auth/login', { email, password }),
    async me() {
      return JSON.parse((await request('GET', '/auth/me')).body) as {
        user: { id: string; email: string; name: string } | null;
        signIn?: { password: boolean; google: boolean };
        workspaces?: { name: string; role: string }[];
      };
    },
  };
}

describe('Google sign-in', () => {
  beforeAll(async () => {
    await getApp();
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        return google.token(options.body as URLSearchParams);
      }
      throw new Error(`unexpected request to ${url}`);
    });
  });

  beforeEach(async () => {
    await resetDatabase();
    google.requests = 0;
    env.GOOGLE_CLIENT_ID = 'test-client';
    env.GOOGLE_CLIENT_SECRET = 'test-secret';
    env.googleEnabled = true;
    env.DEMO_MODE = false;
  });

  afterAll(async () => {
    env.googleEnabled = false;
    env.DEMO_MODE = false;
    vi.unstubAllGlobals();
    await closeApp();
  });

  it('leaves for Google with state, nonce and PKCE, keeping the verifier here', async () => {
    const response = await browser().start();
    const url = new URL(String(response.headers.location));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(`${APP}/api/auth/google/callback`);
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const cookie = response.cookies.find((entry) => entry.name === 'orbit_google')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/auth/google' });
    const attempt = JSON.parse(cookie.value) as { state: string; verifier: string };
    expect(url.searchParams.get('state')).toBe(attempt.state);
    expect(url.href).not.toContain(attempt.verifier);
  });

  it('offers nothing when the server has no credentials', async () => {
    const visitor = browser();
    expect(JSON.parse((await visitor.request('GET', '/meta')).body)).toMatchObject({
      google: true,
    });
    env.googleEnabled = false;
    expect(JSON.parse((await visitor.request('GET', '/meta')).body)).toMatchObject({
      google: false,
    });
    expect((await visitor.start()).headers.location).toBe(`${APP}/login?google=unavailable`);
    expect((await visitor.callback('?code=x&state=x')).search).toBe('?google=unavailable');
  });

  it('creates an account with its workspace and recognises it by id, not email', async () => {
    const first = browser();
    expect((await first.enter(ADA)).href).toBe(`${APP}/issues`);
    const me = await first.me();
    expect(me.user).toMatchObject({ email: 'ada@orbit.test', name: 'Ada Lovelace' });
    expect(me.signIn).toEqual({ password: false, google: true });
    expect(me.workspaces).toMatchObject([{ name: "Ada's Workspace", role: 'owner' }]);
    expect(first.cookies.has('orbit_google')).toBe(false);

    const second = browser();
    await second.enter({ ...ADA, email: 'ada.new@orbit.test' });
    expect((await second.me()).user).toMatchObject({ id: me.user!.id, email: 'ada@orbit.test' });
    expect(await prisma.user.count()).toBe(1);

    // No password means no password works, the empty string included.
    for (const password of ['x', TEST_PASSWORD]) {
      expect((await browser().login('ada@orbit.test', password)).statusCode).toBe(401);
    }
  });

  it('two first sign-ins at once end up in the same account', async () => {
    const tabs = [browser(), browser(), browser()];
    await Promise.all(tabs.map((tab) => tab.enter(ADA)));
    const ids = await Promise.all(tabs.map(async (tab) => (await tab.me()).user?.id));
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBeTruthy();
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.workspace.count()).toBe(1);
  });

  it('takes over an existing account and closes every other way in', async () => {
    const existing = await createUser({ email: 'ada@orbit.test', name: 'Whoever' });
    await prisma.passwordResetToken.create({
      data: { tokenHash: 'pending', userId: existing.id, expiresAt: new Date(Date.now() + 60_000) },
    });
    const intruder = browser();
    expect((await intruder.login('ada@orbit.test', TEST_PASSWORD)).statusCode).toBe(200);
    const socket = { send: vi.fn(), close: vi.fn(), readyState: 1 };
    realtimeHub.register({
      userId: existing.id,
      userName: 'Whoever',
      workspaceIds: [],
      activeWorkspaceId: '',
      socket,
    });

    const owner = browser();
    const landed = await owner.enter(ADA, '?next=/board');
    expect(landed.pathname + landed.search).toBe('/settings/profile?notice=password-removed');
    expect(await owner.me()).toMatchObject({
      user: { id: existing.id },
      signIn: { password: false, google: true },
    });

    expect((await intruder.me()).user).toBeNull();
    expect((await intruder.login('ada@orbit.test', TEST_PASSWORD)).statusCode).toBe(401);
    expect(socket.close).toHaveBeenCalled();
    expect(await prisma.passwordResetToken.count()).toBe(0);
    expect(await prisma.user.count()).toBe(1);
  });

  it('keeps the password created after linking', async () => {
    const ada = browser();
    await ada.enter(ADA);
    const created = await ada.request('POST', '/users/me/password', { newPassword: NEXT_PASSWORD });
    expect(created.statusCode).toBe(200);
    expect((await browser().enter(ADA)).pathname).toBe('/issues');
    expect((await browser().login('ada@orbit.test', NEXT_PASSWORD)).statusCode).toBe(200);
  });

  it('refuses an account linked to another Google account', async () => {
    await browser().enter(ADA);
    const other = browser();
    expect((await other.enter({ ...ADA, sub: 'google-other' })).search).toBe(
      '?google=other-account',
    );
    expect((await other.me()).user).toBeNull();
  });

  it.each([false, 'true', undefined])('refuses email_verified = %s', async (value) => {
    await createUser({ email: 'ada@orbit.test' });
    const visitor = browser();
    expect((await visitor.enter({ ...ADA, email_verified: value })).search).toBe(
      '?google=unverified',
    );
    expect((await visitor.me()).user).toBeNull();
    expect((await browser().login('ada@orbit.test', TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('refuses deactivated accounts, linked or not', async () => {
    const user = await createUser({ email: 'ada@orbit.test' });
    await prisma.user.update({ where: { id: user.id }, data: { deactivatedAt: new Date() } });
    expect((await browser().enter(ADA)).search).toBe('?google=deactivated');
    await prisma.user.update({ where: { id: user.id }, data: { googleId: 'google-ada' } });
    expect((await browser().enter(ADA)).search).toBe('?google=deactivated');
  });

  it('never hands over a shared demo account', async () => {
    const demo = await createUser({ email: `javi@${DEMO_EMAIL_DOMAIN}` });
    env.DEMO_MODE = true;
    const visitor = browser();
    const landed = await visitor.enter({ ...ADA, email: `Javi@${DEMO_EMAIL_DOMAIN}` });
    expect(landed.search).toBe('?google=demo-account');
    expect((await visitor.me()).user).toBeNull();
    const after = await prisma.user.findUniqueOrThrow({ where: { id: demo.id } });
    expect(after.googleId).toBeNull();
    expect(after.passwordHash).toBeTruthy();
  });

  it('does not talk to Google without the state of this browser', async () => {
    const start = await browser().start();
    const link = google.approve(String(start.headers.location), ADA);
    const victim = browser();
    expect((await victim.callback(link)).search).toBe('?google=expired');
    await victim.start();
    expect((await victim.callback(link)).search).toBe('?google=expired');
    expect((await victim.me()).user).toBeNull();
    expect(google.requests).toBe(0);
  });

  it('accepts each attempt only once', async () => {
    const visitor = browser();
    const start = await visitor.start();
    const link = google.approve(String(start.headers.location), ADA);
    await visitor.callback(link);
    expect((await visitor.callback(link)).search).toBe('?google=expired');
  });

  it.each([
    ['from another issuer', { iss: 'https://other.test' }],
    ['for another client', { aud: 'other' }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['with another nonce', { nonce: 'other' }],
    ['without sub', { sub: '' }],
  ])('refuses an id_token %s', async (_name, claims) => {
    expect((await browser().enter({ ...ADA, ...claims })).search).toBe('?google=failed');
    expect(await prisma.user.count()).toBe(0);
  });

  it('returns to the sign-in page, with the destination, when cancelled', async () => {
    const visitor = browser();
    const start = await visitor.start('?next=/board');
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    const landed = await visitor.callback(`?error=access_denied&state=${state}`);
    expect(Object.fromEntries(landed.searchParams)).toEqual({
      google: 'cancelled',
      next: '/board',
    });
  });

  it('only lands inside the app', async () => {
    expect((await browser().enter(ADA, '?next=/board')).href).toBe(`${APP}/board`);
    expect((await browser().enter(ADA, '?next=//other.test')).href).toBe(`${APP}/issues`);
    for (const value of [
      '//other.test',
      '/\\other.test',
      '/\t/other.test',
      'https://other.test',
      '',
    ])
      expect(safeNext(value), value).toBe('/issues');
    expect(safeNext('/issues/OLX-1?tab=x#c')).toBe('/issues/OLX-1?tab=x#c');
  });

  it('limits attempts per address without showing JSON', async () => {
    const visitor = browser();
    for (let i = 0; i < 20; i += 1) await visitor.start();
    expect((await visitor.start()).headers.location).toBe(`${APP}/login?google=rate-limited`);
  });

  it('needs a recent sign-in to create the first password', async () => {
    const ada = browser();
    await ada.enter(ADA);
    await prisma.session.updateMany({ data: { createdAt: new Date(Date.now() - 11 * 60_000) } });
    const stale = await ada.request('POST', '/users/me/password', { newPassword: NEXT_PASSWORD });
    expect(stale.statusCode).toBe(403);
    expect(JSON.parse(stale.body)).toMatchObject({ error: { code: 'reauth_required' } });

    // Going through Google again renews the session, for the same account.
    const again = await ada.start('?next=/settings/profile');
    expect(new URL(String(again.headers.location)).searchParams.get('login_hint')).toBe(
      'ada@orbit.test',
    );
    await ada.callback(google.approve(String(again.headers.location), ADA));
    const fresh = await ada.request('POST', '/users/me/password', { newPassword: NEXT_PASSWORD });
    expect(fresh.statusCode).toBe(200);

    // From then on the current password is required.
    const missing = await ada.request('POST', '/users/me/password', {
      newPassword: `${NEXT_PASSWORD}x`,
    });
    expect(missing.statusCode).toBe(400);
  });

  it('does not let a linked account move to an email nobody confirmed', async () => {
    const ada = browser();
    await ada.enter(ADA);
    const moved = await ada.request('PATCH', '/users/me', { email: 'victim@orbit.test' });
    expect(moved.statusCode).toBe(403);
    const same = await ada.request('PATCH', '/users/me', { email: 'ada@orbit.test', name: 'Ada' });
    expect(same.statusCode).toBe(200);
  });
});
