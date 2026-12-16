import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { authorize, withInstagram, disconnect } from './api';
import { sendDirect } from './messages';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  rpc: vi.fn(),
  rows: {} as Record<string, unknown>,
}));
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: fake.fetch,
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: fake.rpc,
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        update: (patch: unknown) => {
          fake.update(patch);
          return builder;
        },
        delete: () => {
          fake.remove();
          return builder;
        },
        insert: fake.insert,
        single: async () => ({ data: fake.rows[table], error: null }),
        maybeSingle: async () => ({ data: fake.rows[table], error: null }),
      };
      return builder;
    },
  }),
}));
const token = { access_token: 'long-secret', expires_in: 5184000 };
const input = {
  accountId: 'tenant',
  conversationId: 'thread',
  userId: 'seller',
  text: 'Oi',
};
function link(days: number) {
  return {
    professional_id: '123',
    encrypted_token: encrypt('old-secret'),
    revision: 'original',
    expires_at: new Date(Date.now() + days * 86400000).toISOString(),
  };
}
beforeEach(() => {
  vi.stubEnv('INSTAGRAM_APP_ID', '456');
  vi.stubEnv('INSTAGRAM_APP_SECRET', 'app-secret');
  vi.stubEnv('INSTAGRAM_GRAPH_VERSION', 'v25.0');
  vi.stubEnv('INSTAGRAM_VERIFY_TOKEN', 'verify');
  vi.stubEnv(
    'INSTAGRAM_REDIRECT_URI',
    'https://crm.example.org/api/instagram/callback'
  );
  fake.fetch.mockReset();
  fake.insert.mockResolvedValue({ error: null });
  fake.rows = {
    instagram_connections: link(30),
    messages: { created_at: new Date(Date.now() - 60000).toISOString() },
    conversations: {
      contact_id: 'person',
      contact: {
        account_id: 'tenant',
        instagram_id: '321',
        instagram_account_id: '123',
      },
    },
  };
});
afterEach(() => vi.unstubAllEnvs());
describe('official Direct transport', () => {
  it('subscribes to messages and stores only encrypted credentials', async () => {
    fake.rows.instagram_connections = null;
    for (const response of [
      { access_token: 'short' },
      token,
      { user_id: '123', username: 'shop' },
      { success: true },
    ])
      fake.fetch.mockResolvedValueOnce(Response.json(response));
    await authorize('tenant', 'oauth-code');
    const saved = fake.insert.mock.calls[0][0];
    expect(saved.professional_id).toBe('123');
    expect(JSON.stringify(saved)).not.toContain(token.access_token);
    expect(decrypt(saved.encrypted_token)).toBe(token.access_token);
    expect(fake.fetch.mock.calls[3][0]).toContain(
      '/123/subscribed_apps?subscribed_fields=messages'
    );
  });
  it('refuses expired credentials, refreshes expiring tokens and removes the local link on disconnect', async () => {
    fake.rows.instagram_connections = link(-1);
    await expect(withInstagram('tenant', async () => true)).rejects.toThrow(
      'expired'
    );
    expect(fake.fetch).not.toHaveBeenCalled();
    fake.rows.instagram_connections = link(3);
    fake.fetch.mockResolvedValueOnce(Response.json(token));
    expect(await withInstagram('tenant', async (_, fresh) => fresh)).toBe(
      token.access_token
    );
    expect(decrypt(fake.update.mock.calls.at(-1)![0].encrypted_token)).toBe(
      token.access_token
    );
    fake.fetch.mockRejectedValueOnce(new Error('private-url'));
    expect(await disconnect('tenant')).toBe(false);
    expect(fake.remove).toHaveBeenCalled();
  });
  it('blocks expired follow-ups, mismatched contacts and a replaced professional profile', async () => {
    fake.rows.messages = {
      created_at: new Date(Date.now() - 86400000).toISOString(),
    };
    await expect(sendDirect({ ...input, bot: true })).rejects.toThrow('window');
    await expect(sendDirect({ ...input, contactId: 'other' })).rejects.toThrow(
      'offline'
    );
    fake.rows.instagram_connections = { ...link(40), professional_id: '456' };
    await expect(sendDirect(input)).rejects.toThrow('offline');
    expect(fake.fetch).not.toHaveBeenCalled();
  });
  it('uses the scoped peer, records the outbound id and sanitizes network errors', async () => {
    fake.fetch.mockResolvedValueOnce(Response.json({ message_id: 'mid' }));
    fake.rpc.mockResolvedValue({ data: { id: 'local-id' } });
    expect(await sendDirect(input)).toBe('local-id');
    const [url, opts] = fake.fetch.mock.calls[0];
    expect(url).toBe('https://graph.instagram.com/v25.0/123/messages');
    expect(JSON.parse(opts.body)).toEqual({
      recipient: { id: '321' },
      message: { text: 'Oi' },
    });
    expect(fake.rpc).toHaveBeenCalledWith(
      'record_direct_message',
      expect.objectContaining({
        workspace: 'tenant',
        mid: 'mid',
        agent: 'seller',
      })
    );
    fake.fetch.mockRejectedValueOnce(new Error('url including old-secret'));
    await expect(sendDirect(input)).rejects.toThrow(/^network$/);
  });
});
