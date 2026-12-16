import type { SupabaseClient } from '@supabase/supabase-js';

export function withinWindow(sentAt: string, now = Date.now()) {
  const elapsed = now - Date.parse(sentAt);
  return elapsed >= 0 && elapsed < 86_400_000;
}

/** Call only after checking tenant and recipient. Browser agents cannot
 * insert customer messages (migration 066), even if they edit a preview. */
export async function hasOpenWindow(
  db: SupabaseClient,
  conversationId: string
) {
  const { data, error } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return !error && !!data && withinWindow(data.created_at);
}
