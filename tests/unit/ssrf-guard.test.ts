import { describe, expect, it } from 'vitest';
import {
  followRedirectsSafely,
  readResponseWithByteLimit,
  resolveAndValidatePublicHost,
  SsrfBlockedError,
  validatePublicTargetWithDns,
} from '@/lib/security/ssrf-guard';

describe('SSRF DNS guard', () => {
  it('allows hostnames whose resolved A/AAAA records are all public', async () => {
    const res = await resolveAndValidatePublicHost('example.com', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);
    expect(res.valid).toBe(true);
    expect(res.resolvedAddresses).toHaveLength(2);
  });

  it('blocks DNS rebinding when ANY returned record points to private or metadata IP', async () => {
    const res1 = await validatePublicTargetWithDns('https://rebind.example.com', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    expect(res1.valid).toBe(false);
    expect(res1.errorCode).toBe('DNS_PRIVATE_IP_BLOCKED');

    const res2 = await validatePublicTargetWithDns('https://internal.example.com', async () => [
      { address: '::1', family: 6 },
    ]);
    expect(res2.valid).toBe(false);
    expect(res2.errorCode).toBe('DNS_PRIVATE_IP_BLOCKED');
  });

  it('blocks empty or failed DNS resolution', async () => {
    const empty = await resolveAndValidatePublicHost('empty.example.com', async () => []);
    expect(empty.valid).toBe(false);
    expect(empty.errorCode).toBe('DNS_EMPTY');

    const failed = await resolveAndValidatePublicHost('broken.example.com', async () => {
      throw new Error('ENOTFOUND');
    });
    expect(failed.valid).toBe(false);
    expect(failed.errorCode).toBe('DNS_LOOKUP_FAILED');
  });
});

describe('followRedirectsSafely', () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

  it('follows valid public redirects and records the chain', async () => {
    const responses = new Map<string, Response>([
      [
        'https://example.com/',
        new Response(null, { status: 301, headers: { location: 'https://www.example.com/' } }),
      ],
      ['https://www.example.com/', new Response(null, { status: 200 })],
    ]);
    const result = await followRedirectsSafely({
      startUrl: 'https://example.com/',
      dnsLookup: publicDns,
      fetchFn: async (url) => responses.get(String(url)) ?? new Response(null, { status: 404 }),
    });
    expect(result.finalUrl).toBe('https://www.example.com/');
    expect(result.redirectChain).toEqual(['https://www.example.com/']);
    expect(result.statusCode).toBe(200);
  });

  it('blocks redirects targeting private/metadata IPs or disallowed schemes', async () => {
    await expect(
      followRedirectsSafely({
        startUrl: 'https://example.com/',
        dnsLookup: publicDns,
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          }),
      })
    ).rejects.toBeInstanceOf(SsrfBlockedError);

    await expect(
      followRedirectsSafely({
        startUrl: 'https://example.com/',
        dnsLookup: publicDns,
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'file:///etc/passwd' },
          }),
      })
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('blocks redirect loops and excessive hops', async () => {
    await expect(
      followRedirectsSafely({
        startUrl: 'https://example.com/a',
        dnsLookup: publicDns,
        fetchFn: async (url) =>
          new Response(null, {
            status: 302,
            headers: {
              location: String(url).endsWith('/a')
                ? 'https://example.com/b'
                : 'https://example.com/a',
            },
          }),
      })
    ).rejects.toMatchObject({ code: 'REDIRECT_LOOP' });

    let count = 0;
    await expect(
      followRedirectsSafely({
        startUrl: 'https://example.com/0',
        maxRedirects: 2,
        dnsLookup: publicDns,
        fetchFn: async () => {
          count += 1;
          return new Response(null, {
            status: 302,
            headers: { location: `https://example.com/${count}` },
          });
        },
      })
    ).rejects.toMatchObject({ code: 'REDIRECT_LIMIT_EXCEEDED' });
  });
});

describe('readResponseWithByteLimit', () => {
  it('reads responses within budget and rejects oversized bodies', async () => {
    const ok = new Response('hello world', { status: 200 });
    expect(await readResponseWithByteLimit(ok, 100)).toBe('hello world');

    const tooBig = new Response('x'.repeat(200), { status: 200 });
    await expect(readResponseWithByteLimit(tooBig, 50)).rejects.toThrow(/maximum allowed size/);
  });
});
