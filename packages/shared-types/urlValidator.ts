import { lookup } from 'node:dns/promises';
import net from 'node:net';

export type SupportedProvider = 'youtube' | 'instagram' | 'facebook';

export interface ValidatedMediaSource {
  provider: SupportedProvider;
  videoId: string;
  canonicalUrl: string;
  resolvedIps: string[];
}

const ALLOWED_HOSTS: Record<string, SupportedProvider> = {
  'youtube.com': 'youtube',
  'www.youtube.com': 'youtube',
  'm.youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'instagram.com': 'instagram',
  'www.instagram.com': 'instagram',
  'facebook.com': 'facebook',
  'www.facebook.com': 'facebook',
  'm.facebook.com': 'facebook',
  'fb.watch': 'facebook',
};

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function inIpv4Cidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_IPV4_CIDRS: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local / cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast + reserved + broadcast
];

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return BLOCKED_IPV4_CIDRS.some(([base, bits]) => inIpv4Cidr(ip, base, bits));
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    // IPv4-mapped / translated addresses (::ffff:10.0.0.1, 64:ff9b::a00:1) must be checked as IPv4.
    const mapped = normalized.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateOrReservedIp(mapped[1]);
    if (normalized.startsWith('::ffff:') || normalized.startsWith('64:ff9b:')) return true;
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      /^fe[89ab]/.test(normalized) || // link-local fe80::/10
      normalized.startsWith('ff') || // multicast
      normalized.startsWith('2001:db8') // documentation
    );
  }
  return true;
}

function extractVideoId(provider: SupportedProvider, url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const pathParts = url.pathname.split('/').filter(Boolean);

  if (provider === 'youtube') {
    if (host === 'youtu.be' && pathParts[0] && /^[a-zA-Z0-9_-]{11}$/.test(pathParts[0])) {
      return pathParts[0];
    }
    if (url.pathname.replace(/\/$/, '') === '/watch') {
      const v = url.searchParams.get('v');
      return v && /^[a-zA-Z0-9_-]{11}$/.test(v) ? v : null;
    }
    if ((pathParts[0] === 'shorts' || pathParts[0] === 'live') && pathParts[1] && /^[a-zA-Z0-9_-]{11}$/.test(pathParts[1])) {
      return pathParts[1];
    }
    return null;
  }

  if (provider === 'instagram') {
    if ((pathParts[0] === 'reel' || pathParts[0] === 'p' || pathParts[0] === 'tv') && pathParts[1] && /^[a-zA-Z0-9_-]+$/.test(pathParts[1])) {
      return pathParts[1];
    }
    return null;
  }

  if (provider === 'facebook') {
    if (host === 'fb.watch' && pathParts[0] && /^[a-zA-Z0-9_-]+$/.test(pathParts[0])) {
      return pathParts[0];
    }
    if (pathParts[0] === 'reel' && pathParts[1] && /^[0-9]+$/.test(pathParts[1])) {
      return pathParts[1];
    }
    if (url.pathname.replace(/\/$/, '') === '/watch' && url.searchParams.get('v') && /^[0-9]+$/.test(url.searchParams.get('v')!)) {
      return url.searchParams.get('v')!;
    }
    return null;
  }

  return null;
}

export type DnsLookup = (hostname: string) => Promise<{ address: string }[]>;

const defaultLookup: DnsLookup = (hostname) => lookup(hostname, { all: true });

export async function validateAndResolveMediaUrl(
  rawInput: string,
  dnsLookup: DnsLookup = defaultLookup
): Promise<ValidatedMediaSource> {
  if (!rawInput || rawInput.length > 2048) throw new Error('INVALID_URL_LENGTH');

  let parsed: URL;
  try {
    parsed = new URL(rawInput.trim());
  } catch {
    throw new Error('MALFORMED_URL');
  }

  if (parsed.protocol !== 'https:') throw new Error('HTTPS_REQUIRED');
  if (parsed.username || parsed.password) throw new Error('USERINFO_NOT_ALLOWED');
  if (parsed.port && parsed.port !== '443') throw new Error('UNEXPECTED_PORT');

  const hostname = parsed.hostname.toLowerCase();
  const provider = ALLOWED_HOSTS[hostname];
  if (!provider) throw new Error('UNSUPPORTED_PROVIDER');

  const videoId = extractVideoId(provider, parsed);
  if (!videoId) throw new Error('UNSUPPORTED_URL_PATTERN');

  const records = await dnsLookup(hostname);
  if (!records.length) throw new Error('DNS_RESOLUTION_FAILED');

  const resolvedIps = records.map((r) => r.address);
  if (resolvedIps.some(isPrivateOrReservedIp)) throw new Error('BLOCKED_INTERNAL_IP');

  const canonicalUrl =
    provider === 'youtube'
      ? `https://www.youtube.com/watch?v=${videoId}`
      : provider === 'instagram'
      ? `https://www.instagram.com/reel/${videoId}/`
      : `https://www.facebook.com/watch/?v=${videoId}`;

  return { provider, videoId, canonicalUrl, resolvedIps };
}
