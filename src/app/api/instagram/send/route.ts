import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { DirectError } from '@/lib/instagram/api';
import { sendDirect } from '@/lib/instagram/messages';
import { getT } from '@/lib/i18n/translate';

export async function POST(request: Request) {
  const ctx = await requireRole('agent').catch(toErrorResponse);
  if (ctx instanceof Response) return ctx;
  const body = await request.json().catch(() => null);
  if (
    typeof body?.conversation_id !== 'string' ||
    typeof body.content_text !== 'string' ||
    body.message_type !== 'text'
  )
    return Response.json({ error: 'Invalid message' }, { status: 400 });
  try {
    const id = await sendDirect({
      accountId: ctx.accountId,
      userId: ctx.userId,
      conversationId: body.conversation_id,
      text: body.content_text,
    });
    return Response.json({ message_id: id });
  } catch (error) {
    const code = error instanceof DirectError ? error.message : 'network';
    return Response.json(
      { error: getT('Direct')(code) },
      { status: code === 'window' ? 403 : 422 }
    );
  }
}
