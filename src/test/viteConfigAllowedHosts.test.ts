// @vitest-environment node
import { describe, it, expect } from 'vitest';
import viteConfig, { resolveAllowedHosts } from '../../vite.config';

function isHostAcceptedByAllowlist(hostHeader: string, allowedHosts: string[]): boolean {
  const normalizedHost = hostHeader.split(':')[0].trim().toLowerCase();
  return allowedHosts.some((entry) => {
    const normalizedEntry = entry.toLowerCase();
    if (normalizedEntry.startsWith('.')) {
      const suffix = normalizedEntry.slice(1);
      return normalizedHost === suffix || normalizedHost.endsWith(normalizedEntry);
    }
    return normalizedHost === normalizedEntry;
  });
}

describe('Vite server.allowedHosts hardening', () => {
  it('always includes localhost and 127.0.0.1 and fails closed when APP_URL is unset or placeholder', () => {
    expect(resolveAllowedHosts({})).toEqual(['localhost', '127.0.0.1']);
    expect(resolveAllowedHosts({ APP_URL: '' })).toEqual(['localhost', '127.0.0.1']);
    expect(resolveAllowedHosts({ APP_URL: '   ' })).toEqual(['localhost', '127.0.0.1']);
    expect(resolveAllowedHosts({ APP_URL: 'MY_APP_URL' })).toEqual(['localhost', '127.0.0.1']);
  });

  it('adds only the exact hostname from a valid APP_URL without introducing any wildcard', () => {
    const configuredHost = 'example-service-123456.asia-southeast1.run.app';
    const allowedHosts = resolveAllowedHosts({
      APP_URL: `https://${configuredHost}:443/app?source=preview`,
    });

    expect(allowedHosts).toEqual(['localhost', '127.0.0.1', configuredHost]);
    expect(allowedHosts).not.toContain('.run.app');
    expect(isHostAcceptedByAllowlist('localhost:3000', allowedHosts)).toBe(true);
    expect(isHostAcceptedByAllowlist('127.0.0.1:3000', allowedHosts)).toBe(true);
    expect(isHostAcceptedByAllowlist(configuredHost, allowedHosts)).toBe(true);
    expect(isHostAcceptedByAllowlist(`${configuredHost}:443`, allowedHosts)).toBe(true);

    // Arbitrary Cloud Run hosts and subdomains must be rejected
    expect(isHostAcceptedByAllowlist('evil.run.app', allowedHosts)).toBe(false);
    expect(isHostAcceptedByAllowlist('other-service.asia-southeast1.run.app', allowedHosts)).toBe(false);
    expect(isHostAcceptedByAllowlist(`sub.${configuredHost}`, allowedHosts)).toBe(false);
  });

  it('rejects malformed, non-HTTP, and wildcard APP_URL values', () => {
    const invalidValues = [
      'not-a-url',
      'https://.run.app',
      'https://*.run.app',
      'https://example.run.app.',
      'https://example..run.app',
      'ftp://example.run.app',
      'javascript:alert(1)',
    ];

    for (const value of invalidValues) {
      expect(resolveAllowedHosts({ APP_URL: value }), value).toEqual(['localhost', '127.0.0.1']);
    }
  });

  it('wires the exported Vite config to resolveAllowedHosts without any .run.app wildcard', () => {
    const resolved =
      typeof viteConfig === 'function'
        ? viteConfig({ command: 'serve', mode: 'development' })
        : viteConfig;

    const allowedHosts = resolved.server?.allowedHosts;
    expect(Array.isArray(allowedHosts)).toBe(true);
    expect(allowedHosts).toEqual(resolveAllowedHosts(process.env));
    expect(allowedHosts).not.toContain('.run.app');
    expect(isHostAcceptedByAllowlist('evil.run.app', allowedHosts as string[])).toBe(false);
    expect(isHostAcceptedByAllowlist('localhost', allowedHosts as string[])).toBe(true);
    expect(isHostAcceptedByAllowlist('127.0.0.1', allowedHosts as string[])).toBe(true);
  });
});
