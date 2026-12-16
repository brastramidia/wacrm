import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { authorize, settings, DirectError } from '@/lib/instagram/api';

export async function GET(request: NextRequest) {
  const config = settings();
  if (!config) return new Response(null, { status: 503 });
  const finish = (result: string) => {
    const response = NextResponse.redirect(
      new URL('/settings?tab=whatsapp&instagram=' + result, config.redirect)
    );
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.delete('__Host-ig-state');
    return response;
  };
  const state = request.nextUrl.searchParams.get('state');
  if (!state || state !== request.cookies.get('__Host-ig-state')?.value)
    return finish('state');
  try {
    const ctx = await requireRole('admin');
    const { data } = await supabaseAdmin()
      .from('instagram_oauth')
      .delete()
      .eq('state_hash', createHash('sha256').update(state).digest('hex'))
      .eq('user_id', ctx.userId)
      .eq('account_id', ctx.accountId)
      .gt('expires_at', new Date().toISOString())
      .select('account_id')
      .maybeSingle();
    if (!data) return finish('state');
    const code = request.nextUrl.searchParams.get('code');
    if (!code) return finish('cancelled');
    await authorize(ctx.accountId, code);
    return finish('connected');
  } catch (error) {
    return finish(error instanceof DirectError ? error.message : 'state');
  }
}
