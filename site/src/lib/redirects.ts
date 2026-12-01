import type { Redirect } from '@tvb/schema';

/** Cloudflare Pages `_redirects` file: one permanent redirect per line; empty without redirects. */
export function renderRedirects(redirects: readonly Redirect[]): string {
  return redirects.map((redirect) => `${redirect.from} ${redirect.to} 301\n`).join('');
}
