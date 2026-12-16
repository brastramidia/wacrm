import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  connection,
  disconnect,
  instagram,
  scopes,
  settings,
  withInstagram,
  DirectError,
} from '@/lib/instagram/api';

export async function GET(request: Request) {
  const ctx = await requireRole('admin').catch(toErrorResponse);
  if (ctx instanceof Response) return ctx;
  try {
    const config = settings();
    if (config && new URL(request.url).searchParams.has('check')) {
      if (request.headers.get('x-instagram-check') !== '1')
        return new Response(null, { status: 403 });
      await withInstagram(ctx.accountId, async (id, token) => {
        const me = await instagram<{ user_id: string }>(
          'me?fields=user_id',
          token
        );
        if (me.user_id !== id) throw new DirectError('permissions');
        const sub = await instagram<{ success: boolean }>(
          id + '/subscribed_apps?subscribed_fields=messages',
          token,
          'POST'
        );
        if (!sub.success) throw new DirectError('permissions');
      });
    }
    const row = await connection(ctx.accountId);
    const error = !config
      ? 'setup'
      : row && Date.parse(row.expires_at) <= Date.now()
        ? 'expired'
        : row?.last_error;
    return NextResponse.json({
      username: row?.username,
      expires: row?.expires_at,
      error,
      ready: !!config,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof DirectError ? error.message : 'database' },
      { status: 503 }
    );
  }
}

export async function POST(request: Request) {
  const ctx = await requireRole('admin').catch(toErrorResponse);
  if (ctx instanceof Response) return ctx;
  const config = settings();
  if (
    !config ||
    request.headers.get('origin') !== new URL(config.redirect).origin
  )
    return NextResponse.json({ error: 'setup' }, { status: 400 });
  const state = randomBytes(32).toString('hex');
  const table = supabaseAdmin().from('instagram_oauth');
  await table.delete().lt('expires_at', new Date().toISOString());
  const { error } = await table.insert({
    user_id: ctx.userId,
    account_id: ctx.accountId,
    state_hash: createHash('sha256').update(state).digest('hex'),
    expires_at: new Date(Date.now() + 600000).toISOString(),
  });
  if (error) return NextResponse.json({ error: 'database' }, { status: 503 });
  const params = new URLSearchParams({
    client_id: config.id,
    redirect_uri: config.redirect,
    scope: scopes.join(','),
    response_type: 'code',
    state,
    enable_fb_login: '0',
    force_authentication: '1',
  });
  const response = NextResponse.json({
    url: 'https://www.instagram.com/oauth/authorize?' + params,
  });
  response.cookies.set('__Host-ig-state', state, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return response;
}

export async function DELETE(request: Request) {
  const ctx = await requireRole('admin').catch(toErrorResponse);
  if (ctx instanceof Response) return ctx;
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return new Response(null, { status: 403 });
  try {
    const { error } = await supabaseAdmin()
      .from('instagram_oauth')
      .delete()
      .eq('account_id', ctx.accountId);
    if (error) throw new DirectError('database');
    return NextResponse.json({ unsubscribed: await disconnect(ctx.accountId) });
  } catch {
    return NextResponse.json({ error: 'database' }, { status: 503 });
  }
}
