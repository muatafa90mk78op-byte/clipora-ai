import net from 'node:net';

/**
 * Who may tell us the visitor's real address (X-Forwarded-For). The host puts Cloudflare in front of the site, so the
 * chain is "visitor, Cloudflare, host". Reading it from our end, everything up to the first address that is neither
 * internal nor Cloudflare's is trusted; that first one is the visitor, and whatever they wrote before it is ignored.
 * Without this, the limits counted Cloudflare's servers instead of people: strangers shared one limit.
 * Ranges: https://www.cloudflare.com/ips/
 */
const PROXIES = new net.BlockList();
for (const range of [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '127.0.0.0/8',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32', 'fc00::/7', '::1/128',
]) {
  const [address, bits] = range.split('/');
  PROXIES.addSubnet(address, Number(bits), net.isIPv6(address) ? 'ipv6' : 'ipv4');
}
/** The visitor's own entry is never further than this from our end. */
const MOST_HOPS = 4;

export function trustedProxy(address: string, hop: number, hops: number): boolean {
  if (hops === 0) return false;
  if (hop < hops) return true;
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  return hop < MOST_HOPS && net.isIP(ip) > 0 && PROXIES.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}
