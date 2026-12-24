import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { trustedProxy } from '../packages/server-common/clientAddress';

const seenAs = async (forwarded: string, hops = 1) => {
  const app = Fastify({ trustProxy: (a: string, hop: number) => trustedProxy(a, hop, hops) });
  app.get('/', async (req) => req.ip);
  return (await app.inject({ url: '/', headers: { 'x-forwarded-for': forwarded } })).body;
};

describe('the visitor address behind Cloudflare and the host', () => {
  it('is the visitor, not a Cloudflare server', async () => {
    expect(await seenAs('203.0.113.7, 172.70.1.2')).toBe('203.0.113.7');
    expect(await seenAs('203.0.113.7, 172.70.1.2, 10.20.1.1')).toBe('203.0.113.7');
    expect(await seenAs('2001:db8::5, 2606:4700::1')).toBe('2001:db8::5');
  });
  it('ignores addresses the visitor writes', async () => {
    expect(await seenAs('1.2.3.4, 203.0.113.7, 172.70.1.2')).toBe('203.0.113.7');
    expect(await seenAs('172.70.9.9, 10.0.0.1, 203.0.113.7, 172.70.1.2')).toBe('203.0.113.7');
    expect(await seenAs('1.2.3.4, 203.0.113.7')).toBe('203.0.113.7');
    expect(await seenAs('garbage, 203.0.113.7')).toBe('203.0.113.7');
  });
  it('reads nothing when no proxy is expected', async () => {
    expect(await seenAs('1.2.3.4', 0)).toBe('127.0.0.1');
  });
});
