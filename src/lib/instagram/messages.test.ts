import { describe, it, expect, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { withinWindow } from '@/lib/conversations/window';
import { parseDirectEvent } from './messages';
import { signatureMatches } from '@/lib/whatsapp/webhook-signature';
import { settings, scopes } from './api';

describe('Instagram Direct', () => {
  const now = Date.parse('2026-09-01T12:00:00Z');
  const event = {
    sender: { id: '99999999999999999' },
    recipient: { id: '123' },
    timestamp: now,
    message: { mid: 'abc', text: 'hello' },
  };
  it('keeps scoped ids lossless and rejects mismatched recipients, echoes and invalid timestamps', () => {
    expect(parseDirectEvent('123', event, now)?.peer).toBe(event.sender.id);
    expect(parseDirectEvent('234', event, now)).toBeNull();
    expect(
      parseDirectEvent(
        '123',
        { ...event, message: { ...event.message, is_echo: true } },
        now
      )
    ).toBeNull();
    expect(
      parseDirectEvent('123', { ...event, timestamp: now + 100000 }, now)
    ).toBeNull();
  });
  it('closes at exactly 24 hours and fails closed on invalid timestamps', () => {
    const allowed = (ms: number) =>
      withinWindow(new Date(now - ms).toISOString(), now);
    expect(allowed(86399999)).toBe(true);
    expect(allowed(86400000)).toBe(false);
    expect(allowed(-1)).toBe(false);
    expect(withinWindow('bad', now)).toBe(false);
  });
  it('validates the exact raw body with a separate signing secret', () => {
    const sig =
      'sha256=' + createHmac('sha256', 'secret').update('abc').digest('hex');
    expect(signatureMatches('abc', sig, 'secret')).toBe(true);
    expect(signatureMatches('abd', sig, 'secret')).toBe(false);
    expect(signatureMatches('abc', sig, 'other')).toBe(false);
  });
  it('requires a fixed https callback and only the two messaging scopes', () => {
    vi.stubEnv(
      'INSTAGRAM_REDIRECT_URI',
      'http://example.org/api/instagram/callback'
    );
    expect(settings()).toBeNull();
    vi.unstubAllEnvs();
    expect(scopes).toEqual([
      'instagram_business_basic',
      'instagram_business_manage_messages',
    ]);
  });
});
