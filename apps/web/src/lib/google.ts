import { API_BASE, buildQuery } from './api';

export function googleSignInUrl(next?: string): string {
  return `${API_BASE}/api/auth/google${buildQuery({ next })}`;
}

/**
 * Codes the API sends back to `/login?google=…`. The text is picked here and
 * never read from the URL, so nobody can craft a link that shows their message.
 */
const MESSAGES = new Map([
  ['cancelled', 'You cancelled the Google sign-in. You can try again.'],
  ['expired', 'The Google sign-in expired. Press the button again.'],
  ['unverified', 'Google has not verified that email. Use your email and password instead.'],
  ['other-account', 'Your Orbit account is linked to a different Google account. Use that one.'],
  ['deactivated', 'This account is deactivated.'],
  ['demo-account', 'Demo accounts are shared and only use their password.'],
  ['rate-limited', 'Too many attempts. Wait a minute and try again.'],
  ['unavailable', 'Google sign-in is not available right now. Use your email and password.'],
]);

export function googleErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return MESSAGES.get(code) ?? 'Could not sign you in with Google. Please try again.';
}
