import { describe, expect, it } from 'vitest';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

describe('validatePublicWebsiteUrl (SSRF safety)', () => {
  it('accepts valid public https and http URLs and strips fragments', () => {
    const res1 = validatePublicWebsiteUrl('https://example.com/pricing#top');
    expect(res1.valid).toBe(true);
    expect(res1.normalizedUrl).toBe('https://example.com/pricing');

    const res2 = validatePublicWebsiteUrl('http://example.org');
    expect(res2.valid).toBe(true);
    expect(res2.normalizedUrl).toBe('http://example.org/');
  });

  it('defaults bare public domain input to https://', () => {
    const res = validatePublicWebsiteUrl('example.com');
    expect(res.valid).toBe(true);
    expect(res.normalizedUrl).toBe('https://example.com/');
  });

  it('rejects empty, invalid, and non-web schemes', () => {
    expect(validatePublicWebsiteUrl('').valid).toBe(false);
    expect(validatePublicWebsiteUrl('file:///etc/passwd').errorCode).toBe('SCHEME_BLOCKED');
    expect(validatePublicWebsiteUrl('javascript:alert(1)').errorCode).toBe('SCHEME_BLOCKED');
    expect(validatePublicWebsiteUrl('ftp://example.com').errorCode).toBe('SCHEME_BLOCKED');
    expect(validatePublicWebsiteUrl('data:text/html,<h1>hi</h1>').errorCode).toBe('SCHEME_BLOCKED');
  });

  it('rejects URLs with embedded credentials or non-standard ports', () => {
    expect(validatePublicWebsiteUrl('https://user:pass@example.com').errorCode).toBe(
      'CREDENTIALS_BLOCKED'
    );
    expect(validatePublicWebsiteUrl('https://example.com:8080').errorCode).toBe('PORT_BLOCKED');
    expect(validatePublicWebsiteUrl('http://example.com:22').errorCode).toBe('PORT_BLOCKED');
  });

  it('rejects localhost, internal suffixes, and cloud metadata hostnames', () => {
    expect(validatePublicWebsiteUrl('http://localhost').valid).toBe(false);
    expect(validatePublicWebsiteUrl('http://sub.localhost').valid).toBe(false);
    expect(validatePublicWebsiteUrl('http://metadata.google.internal').valid).toBe(false);
    expect(validatePublicWebsiteUrl('http://intranet.local').valid).toBe(false);
    expect(validatePublicWebsiteUrl('http://service.internal').valid).toBe(false);
  });

  it('rejects private, loopback, link-local/metadata, CGNAT, multicast, and reserved IPv4 ranges', () => {
    const blocked = [
      'http://127.0.0.1',
      'http://10.0.0.5',
      'http://172.16.0.1',
      'http://192.168.1.1',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1',
      'http://0.0.0.0',
      'http://224.0.0.1',
      'http://2130706433',
      'http://0x7f000001',
    ];
    for (const url of blocked) {
      expect(validatePublicWebsiteUrl(url).valid, url).toBe(false);
    }
  });

  it('rejects loopback, link-local, unique-local, and mapped IPv6 addresses', () => {
    const blocked = [
      'http://[::1]/',
      'http://[::]/',
      'http://[fe80::1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456::1]/',
      'http://[::ffff:127.0.0.1]/',
    ];
    for (const url of blocked) {
      expect(validatePublicWebsiteUrl(url).valid, url).toBe(false);
    }
  });
});
