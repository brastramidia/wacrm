import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { GET, POST } from './route';

const fake = vi.hoisted(() => ({
  rpc: vi.fn(),
  automation: vi.fn(),
  ai: vi.fn(),
  jobs: [] as (() => Promise<void>)[],
}));
vi.mock('next/server', () => ({
  after: (job: () => Promise<void>) => fake.jobs.push(job),
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ rpc: fake.rpc }),
}));
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: fake.automation,
}));
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: fake.ai }));

const url = 'https://app.test/api/instagram/webhook';
function inbound(secret: string) {
  const body = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: '123',
        messaging: [
          {
            sender: { id: '321' },
            recipient: { id: '123' },
            timestamp: Date.now(),
            message: { text: 'Olá', mid: 'ig-mid' },
          },
        ],
      },
    ],
  });
  return new Request(url, {
    method: 'POST',
    body,
    headers: {
      'x-hub-signature-256':
        'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
    },
  });
}

beforeEach(() => {
  fake.jobs.length = 0;
  vi.stubEnv('INSTAGRAM_WEBHOOK_SECRET', 'signature');
  vi.stubEnv('INSTAGRAM_VERIFY_TOKEN', 'verify');
});
afterEach(() => vi.unstubAllEnvs());

describe('Direct webhook', () => {
  it('validates the challenge and rejects unsigned data before persistence', async () => {
    const check =
      url + '?hub.mode=subscribe&hub.challenge=challenge&hub.verify_token=';
    expect((await GET(new Request(check + 'bad'))).status).toBe(403);
    expect(await (await GET(new Request(check + 'verify'))).text()).toBe(
      'challenge'
    );
    expect((await POST(inbound('wrong'))).status).toBe(403);
    expect(fake.rpc).not.toHaveBeenCalled();
  });
  it('requests redelivery after a storage failure and schedules work only on a new receipt', async () => {
    fake.rpc
      .mockResolvedValueOnce({ error: { code: 'unavailable' } })
      .mockResolvedValueOnce({
        data: {
          latest: true,
          first: true,
          created: true,
          accountId: 'tenant',
          contactId: 'contact',
          conversationId: 'thread',
          userId: 'owner',
        },
      })
      .mockResolvedValueOnce({ data: null });
    expect((await POST(inbound('signature'))).status).toBe(503);
    expect((await POST(inbound('signature'))).status).toBe(200);
    expect((await POST(inbound('signature'))).status).toBe(200);
    expect(fake.jobs).toHaveLength(1);
    await fake.jobs[0]();
    expect(fake.automation.mock.calls.map(([arg]) => arg.triggerType)).toEqual([
      'new_contact_created',
      'first_inbound_message',
      'new_message_received',
      'keyword_match',
    ]);
    expect(fake.ai).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'instagram',
        accountId: 'tenant',
        inboundMessageId: 'ig-mid',
      })
    );
  });
});
