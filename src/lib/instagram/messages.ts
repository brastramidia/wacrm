import { supabaseAdmin } from '@/lib/flows/admin-client';
import { DirectError, instagram, withInstagram } from './api';

import { hasOpenWindow } from '@/lib/conversations/window';

type Event = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    is_deleted?: boolean;
    is_self?: boolean;
    attachments?: unknown[];
  };
};
export function parseDirectEvent(
  professional: string,
  event: Event,
  now = Date.now()
) {
  const message = event?.message;
  const peer = event?.sender?.id;
  const time = event?.timestamp;
  if (
    !message ||
    message.is_echo ||
    message.is_deleted ||
    message.is_self ||
    !message.mid ||
    typeof message.mid !== 'string' ||
    typeof peer !== 'string' ||
    typeof professional !== 'string' ||
    !/^\d+$/.test(peer) ||
    !/^\d+$/.test(professional) ||
    peer === professional ||
    event.recipient?.id !== professional ||
    !Number.isSafeInteger(time) ||
    !time ||
    time < 1 ||
    time > now + 60000
  )
    return null;
  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!text && !message.attachments?.length) return null;
  return {
    professional,
    peer,
    mid: message.mid,
    body: text || '[Anexo do Instagram]',
    sent_at: new Date(Math.min(time, now)).toISOString(),
    text,
  };
}

export type DirectReceipt = {
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  id: string;
  needsProfile: boolean;
  first: boolean;
  created: boolean;
  latest: boolean;
};

export async function recordDirect(args: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin().rpc(
    'record_direct_message',
    args
  );
  if (error) throw new DirectError('database');
  return data as DirectReceipt | null;
}

export async function loadProfile(
  receipt: DirectReceipt,
  professional: string,
  peer: string
) {
  await withInstagram(receipt.accountId, async (id, token) => {
    if (id !== professional) throw new DirectError('offline');
    const profile = await instagram<{ username?: string }>(
      peer + '?fields=username',
      token
    );
    if (!profile.username) return;
    const db = supabaseAdmin();
    const { data } = await db
      .from('contacts')
      .select('name,instagram_username')
      .eq('account_id', receipt.accountId)
      .eq('id', receipt.contactId)
      .maybeSingle();
    if (!data) return;
    const automatic =
      data.name === 'Instagram · ' + peer.slice(-6) ||
      data.name === '@' + data.instagram_username;
    await db
      .from('contacts')
      .update({
        instagram_username: profile.username,
        ...(automatic ? { name: '@' + profile.username } : {}),
      })
      .eq('account_id', receipt.accountId)
      .eq('id', receipt.contactId)
      .eq('name', data.name);
  });
}

export async function sendDirect(args: {
  accountId: string;
  conversationId: string;
  contactId?: string;
  userId: string;
  text: string;
  bot?: boolean;
  ai?: boolean;
}) {
  const { accountId, conversationId, text } = args;
  if (!text.trim() || Buffer.byteLength(text) > 1000)
    throw new DirectError('length');
  const db = supabaseAdmin();
  const { data: thread, error } = await db
    .from('conversations')
    .select(
      'contact_id,assigned_agent_id,ai_autoreply_disabled,status,contact:contacts!inner(instagram_id,instagram_account_id,account_id)'
    )
    .eq('account_id', accountId)
    .eq('id', conversationId)
    .maybeSingle();
  const contact = Array.isArray(thread?.contact)
    ? thread.contact[0]
    : thread?.contact;
  if (
    error ||
    !thread ||
    !contact?.instagram_id ||
    contact.account_id !== accountId ||
    (args.contactId && args.contactId !== thread.contact_id)
  )
    throw new DirectError('offline');
  if (
    args.bot &&
    (thread.status === 'closed' ||
      (args.ai && (thread.assigned_agent_id || thread.ai_autoreply_disabled)))
  )
    throw new DirectError('paused');
  return withInstagram(accountId, async (professional, token) => {
    if (professional !== contact.instagram_account_id)
      throw new DirectError('offline');
    if (!(await hasOpenWindow(db, conversationId)))
      throw new DirectError('window');
    const result = await instagram<{ message_id: string }>(
      professional + '/messages',
      token,
      'POST',
      {
        recipient: { id: contact.instagram_id },
        message: { text },
      }
    );
    if (!result.message_id) throw new DirectError('network');
    const record = {
      professional,
      peer: contact.instagram_id,
      mid: result.message_id,
      body: text,
      sent_at: new Date().toISOString(),
      direction: args.bot ? 'bot' : 'agent',
      agent: args.bot ? null : args.userId,
      generated: !!args.ai,
      workspace: accountId,
    };
    // Meta has accepted this message. Retry only the idempotent database write.
    const receipt = await recordDirect(record).catch(() =>
      recordDirect(record)
    );
    if (!receipt) throw new DirectError('database');
    return receipt.id;
  });
}
