import { isIP } from 'net';

/** Loopback, private, link-local and unspecified hosts (literal IPs and localhost names). */
export function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const kind = isIP(h);
  if (kind === 4) {
    const [a, b] = h.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (kind === 6) {
    return h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  }
  return false;
}

/** Exact host or sub-domain of an allowed suffix, e.g. media.plivo.com for "plivo.com". */
export function isAllowedHost(hostname: string, allowed: string[]): boolean {
  const h = hostname.toLowerCase();
  return allowed.some((a) => {
    const s = a.trim().toLowerCase();
    return !!s && (h === s || h.endsWith(`.${s}`));
  });
}
