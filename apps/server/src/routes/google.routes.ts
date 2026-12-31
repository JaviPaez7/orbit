import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, env } from '../config/env.js';
import { safeEqual } from '../lib/crypto.js';
import {
  exchangeGoogleCode,
  googleAuthUrl,
  newGoogleAttempt,
  type GoogleAttempt,
} from '../lib/google.js';
import { safeNext } from '../lib/safe-next.js';
import {
  GoogleSignInError,
  destroySession,
  issueSession,
  signInWithGoogle,
} from '../services/auth.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { sessionCookieOptions } from './auth.routes.js';

const ATTEMPT_COOKIE = 'orbit_google';

/**
 * Lives as long as it takes to pick an account and only travels to these two
 * routes. `lax`, not `strict`: the way back is a navigation started by Google.
 */
const attemptCookieOptions = { ...sessionCookieOptions, path: '/api/auth/google' };

function readAttempt(request: FastifyRequest): (GoogleAttempt & { next: string }) | null {
  try {
    const attempt = JSON.parse(request.cookies[ATTEMPT_COOKIE] ?? 'null') as
      (GoogleAttempt & { next: string }) | null;
    return attempt?.state && attempt.nonce && attempt.verifier ? attempt : null;
  } catch {
    return null;
  }
}

/**
 * These routes are opened by navigating, so failures go back to the sign-in
 * page with a code instead of a JSON body. The texts are in
 * `apps/web/src/lib/google.ts`.
 */
function backToLogin(reply: FastifyReply, code: string, next?: string) {
  const params = new URLSearchParams({ google: code });
  if (next && safeNext(next) !== '/issues') params.set('next', safeNext(next));
  return reply.redirect(`${env.APP_URL}/login?${params.toString()}`);
}

export async function googleRoutes(app: FastifyInstance): Promise<void> {
  const options = {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    errorHandler: (error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
      if (error.statusCode === 429) return backToLogin(reply, 'rate-limited');
      request.log.error({ err: error }, 'google sign-in failed');
      return backToLogin(reply, 'failed');
    },
  };

  app.get('/auth/google', options, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const next = safeNext((request.query as { next?: string }).next);
    if (!env.googleEnabled) return backToLogin(reply, 'unavailable', next);

    const attempt = newGoogleAttempt();
    reply.setCookie(ATTEMPT_COOKIE, JSON.stringify({ ...attempt, next }), {
      ...attemptCookieOptions,
      maxAge: 600,
    });
    // Someone already signed in comes here to confirm a sensitive step
    // (see `changePassword`), so the same account is suggested.
    return reply.redirect(googleAuthUrl(attempt, request.currentUser?.email));
  });

  app.get('/auth/google/callback', options, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = request.query as { code?: string; state?: string; error?: string };
    const attempt = readAttempt(request);
    // Single use, whatever the outcome.
    reply.clearCookie(ATTEMPT_COOKIE, attemptCookieOptions);
    if (!env.googleEnabled) return backToLogin(reply, 'unavailable');

    // `state` goes first: without it anyone could send a link that signs the
    // victim in to somebody else's account.
    if (!attempt || !safeEqual(String(query.state ?? ''), attempt.state)) {
      return backToLogin(reply, 'expired', attempt?.next);
    }
    if (query.error) {
      return backToLogin(
        reply,
        query.error === 'access_denied' ? 'cancelled' : 'failed',
        attempt.next,
      );
    }

    try {
      const profile = await exchangeGoogleCode(String(query.code ?? ''), attempt);
      const { userId, outcome } = await signInWithGoogle(profile);
      if (outcome === 'claimed') realtimeHub.closeUser(userId);

      // The session this browser had is replaced, not piled up.
      await destroySession(request.cookies[SESSION_COOKIE]);
      const session = await issueSession(userId, {
        userAgent: request.headers['user-agent'],
        ip: request.ip,
      });
      reply.setCookie(SESSION_COOKIE, session.token, {
        ...sessionCookieOptions,
        expires: session.expiresAt,
      });
      // Removing a password is something the person has to be told about.
      const target =
        outcome === 'claimed'
          ? '/settings/profile?notice=password-removed'
          : safeNext(attempt.next);
      return reply.redirect(`${env.APP_URL}${target}`);
    } catch (error) {
      if (error instanceof GoogleSignInError) return backToLogin(reply, error.code, attempt.next);
      request.log.error({ err: error }, 'google sign-in failed');
      return backToLogin(reply, 'failed', attempt.next);
    }
  });
}
