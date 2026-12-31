import { describe, expect, it } from 'vitest';
import { googleErrorMessage, googleSignInUrl } from '../lib/google';

describe('google sign-in helpers', () => {
  it('picks the message from the list, never from the URL', () => {
    expect(googleErrorMessage(null)).toBeNull();
    expect(googleErrorMessage('cancelled')).toMatch(/cancelled/);
    expect(googleErrorMessage('Call this number')).toBe(
      'Could not sign you in with Google. Please try again.',
    );
  });

  it('encodes the destination', () => {
    expect(googleSignInUrl()).toMatch(/\/api\/auth\/google$/);
    expect(googleSignInUrl('/board?a=1')).toMatch(/\?next=%2Fboard%3Fa%3D1$/);
  });
});
