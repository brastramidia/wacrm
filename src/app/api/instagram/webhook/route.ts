import { after } from 'next/server';
import { readCappedBody } from '@/lib/whatsapp/webhook-body';
import {
  signatureMatches,
  verifyTokenMatches,
} from '@/lib/whatsapp/webhook-signature';
import { withinWindow } from '@/lib/conversations/window';
import {
  loadProfile,
  parseDirectEvent,
  recordDirect,
} from '@/lib/instagram/messages';
import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply';
import type { AutomationTriggerType } from '@/types';

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = process.env.INSTAGRAM_VERIFY_TOKEN;
  if (
    !token ||
    params.get('hub.mode') !== 'subscribe' ||
    !verifyTokenMatches(token, params.get('hub.verify_token') ?? '')
  )
    return new Response(null, { status: 403 });
  return new Response(params.get('hub.challenge'), {
    headers: { 'Content-Type': 'text/plain' },
  });
}

export async function POST(request: Request) {
  const raw = await readCappedBody(request);
  if (raw === null) return new Response(null, { status: 413 });
  const secret =
    process.env.INSTAGRAM_WEBHOOK_SECRET || process.env.INSTAGRAM_APP_SECRET;
  if (
    !secret ||
    !signatureMatches(
      raw,
      request.headers.get('x-hub-signature-256') ?? '',
      secret
    )
  )
    return new Response(null, { status: 403 });
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (payload?.object !== 'instagram' || !Array.isArray(payload.entry))
    return new Response(null, { status: 400 });
  try {
    for (const entry of payload.entry) {
      if (!Array.isArray(entry?.messaging)) continue;
      for (const item of entry.messaging) {
        const event = parseDirectEvent(entry.id, item);
        if (!event) continue;
        const { text, ...message } = event;
        const receipt = await recordDirect(message);
        if (!receipt) continue;
        after(async () => {
          const { accountId, conversationId, contactId, userId } = receipt;
          if (receipt.needsProfile)
            await loadProfile(receipt, event.professional, event.peer).catch(
              () => {}
            );
          if (!receipt.latest || !withinWindow(event.sent_at)) return;
          const triggers: AutomationTriggerType[] = [];
          if (receipt.created) triggers.push('new_contact_created');
          if (receipt.first) triggers.push('first_inbound_message');
          triggers.push('new_message_received');
          if (text) triggers.push('keyword_match');
          for (const triggerType of triggers) {
            await runAutomationsForTrigger({
              accountId,
              contactId,
              triggerType,
              context: { conversation_id: conversationId, message_text: text },
            });
          }
          if (text)
            await dispatchInboundToAiReply({
              accountId,
              conversationId,
              contactId,
              configOwnerUserId: userId,
              inboundMessageId: event.mid,
              channel: 'instagram',
            });
        });
      }
    }
  } catch {
    return new Response(null, { status: 503 });
  }
  return new Response('EVENT_RECEIVED');
}
