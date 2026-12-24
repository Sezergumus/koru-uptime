// Finds where a site's plain address leads, because checks never follow redirects.
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 5_000;

const siteOf = (url: URL) => url.hostname.replace(/^www\./, '');

// Only a change of protocol, www, port, or path on the same site is accepted. A redirect with a
// query is often a one-time or sign-in address, which would be wrong to check from then on.
export async function resolveAddress(address: string): Promise<string> {
  const start = new URL(address);
  let current = start;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
      const response = await fetch(current, {
        signal,
        redirect: 'manual',
        headers: { 'user-agent': 'koru/0.1' },
      });
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (response.status < 300 || response.status > 399 || !location) {
        return current.href;
      }
      const next = new URL(location, current);
      if (
        !['http:', 'https:'].includes(next.protocol) ||
        siteOf(next) !== siteOf(start) ||
        next.username ||
        next.password ||
        next.search !== start.search
      ) {
        return address;
      }
      current = next;
    }
  } catch {
    // An address that does not answer yet is still worth monitoring as it was typed.
  }
  return address;
}
