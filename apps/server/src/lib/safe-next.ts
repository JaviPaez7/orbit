const FALLBACK = '/issues';

/**
 * Where to land after signing in. Only paths inside the app: a browser reads
 * `//other.com` and `/\other.com` as another site, so the value is resolved the
 * way a browser would and rejected if it leaves the origin.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return FALLBACK;
  try {
    const url = new URL(value, 'http://orbit.invalid');
    if (url.origin !== 'http://orbit.invalid' || url.pathname.startsWith('//')) return FALLBACK;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return FALLBACK;
  }
}
