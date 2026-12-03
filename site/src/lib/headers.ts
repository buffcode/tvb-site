/** Content of Cloudflare's `_headers` file; empty when the build needs no extra header. */
export function renderHeaders(noindex: boolean): string {
  return noindex ? '/*\n  X-Robots-Tag: noindex\n' : '';
}
