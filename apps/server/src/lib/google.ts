import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * The conversation with Google: OAuth 2.0 authorization code with `state`,
 * `nonce` and PKCE. Which Orbit account a person gets is decided in
 * `signInWithGoogle` (auth.service.ts).
 *
 * Only `openid email profile` is requested and no token is stored: once the
 * person is signed in there is nothing left to ask Google for.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
/** Tolerance for a server clock that runs slightly ahead. */
const CLOCK_SKEW_SECONDS = 60;

/** What has to be remembered between leaving for Google and coming back. */
export interface GoogleAttempt {
  state: string;
  nonce: string;
  verifier: string;
}

export interface GoogleProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export class GoogleAuthError extends Error {}

const random = () => randomBytes(32).toString('base64url');

export function newGoogleAttempt(): GoogleAttempt {
  return { state: random(), nonce: random(), verifier: random() };
}

export function googleAuthUrl(attempt: GoogleAttempt, loginHint?: string): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.googleRedirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Without this, someone with a single open Google session signs in without
    // ever seeing which account is being used.
    prompt: 'select_account',
  });
  if (loginHint) params.set('login_hint', loginHint);
  return `${AUTH_URL}?${params.toString()}`;
}

function decodeClaims(idToken: string): Record<string, unknown> {
  try {
    const payload = idToken.split('.')[1] ?? '';
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new GoogleAuthError('unreadable id_token');
  }
}

/**
 * Exchanges the code for the person's identity. The id_token signature is not
 * checked because the token comes straight from Google over TLS and never
 * through the browser (OpenID Connect Core, 3.1.3.7, item 6). Everything else is.
 */
export async function exchangeGoogleCode(
  code: string,
  attempt: GoogleAttempt,
): Promise<GoogleProfile> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: attempt.verifier,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.googleRedirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!response.ok || !data.id_token) {
    // Only Google's error code: the response body never reaches the logs.
    throw new GoogleAuthError(
      `Google answered ${response.status} (${data.error ?? 'no id_token'})`,
    );
  }

  const claims = decodeClaims(data.id_token);
  if (!ISSUERS.has(String(claims.iss))) throw new GoogleAuthError('unexpected issuer');
  if (claims.aud !== env.GOOGLE_CLIENT_ID) throw new GoogleAuthError('id_token for another client');
  if (!(Number(claims.exp) + CLOCK_SKEW_SECONDS > Date.now() / 1000)) {
    throw new GoogleAuthError('expired id_token');
  }
  if (!claims.nonce || claims.nonce !== attempt.nonce) throw new GoogleAuthError('nonce mismatch');
  if (!claims.sub) throw new GoogleAuthError('id_token without sub');

  return {
    googleId: String(claims.sub),
    email: String(claims.email ?? ''),
    emailVerified: claims.email_verified === true,
    name: String(claims.name ?? ''),
  };
}
