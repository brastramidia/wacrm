import { fetch } from 'undici';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import { supabaseAdmin } from '@/lib/flows/admin-client';

export const scopes = [
  'instagram_business_basic',
  'instagram_business_manage_messages',
];
export const callbackPath = '/api/instagram/callback';

export function settings() {
  const {
    INSTAGRAM_APP_ID: id,
    INSTAGRAM_APP_SECRET: secret,
    INSTAGRAM_REDIRECT_URI: redirect,
    INSTAGRAM_GRAPH_VERSION: version,
    INSTAGRAM_VERIFY_TOKEN: verify,
  } = process.env;
  if (
    !id ||
    !secret ||
    !redirect ||
    !verify ||
    !version ||
    !/^v\d+\.\d+$/.test(version)
  )
    return null;
  try {
    const url = new URL(redirect);
    if (url.protocol !== 'https:' || redirect !== url.origin + callbackPath)
      return null;
    return { id, secret, redirect, version };
  } catch {
    return null;
  }
}

export class DirectError extends Error {}
type Method = 'GET' | 'POST' | 'DELETE';
const graph = 'https://graph.instagram.com';

// Token exchanges require query parameters. Avoid Next's instrumented fetch
// and never propagate request URLs, provider payloads or nested network errors.
async function request<T>(
  url: string,
  method: Method,
  token?: string,
  body?: string
): Promise<T> {
  try {
    const response = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
      headers: token
        ? {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          }
        : { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    // Meta can serialize numeric identifiers above Number.MAX_SAFE_INTEGER.
    const result = JSON.parse(
      await response.text(),
      (key, value, context?: { source?: string }) =>
        key === 'user_id' && typeof value === 'number' ? context?.source : value
    ) as T & { error?: { code?: number } };
    if (result?.error?.code === 190) throw new DirectError('expired');
    if (!response.ok || !result || result.error)
      throw new DirectError('permissions');
    return result;
  } catch (error) {
    if (error instanceof DirectError) throw error;
    throw new DirectError('network');
  }
}

export function instagram<T>(
  path: string,
  token: string,
  method: Method = 'GET',
  body?: object
) {
  const config = settings();
  if (!config) throw new DirectError('setup');
  return request<T>(
    graph + '/' + config.version + '/' + path,
    method,
    token,
    JSON.stringify(body)
  );
}

type Token = { access_token: string; expires_in: number };
function credentials(value: Token) {
  if (
    !value.access_token ||
    !Number.isFinite(value.expires_in) ||
    value.expires_in <= 0
  )
    throw new DirectError('expired');
  return {
    encrypted_token: encrypt(value.access_token),
    expires_at: new Date(Date.now() + value.expires_in * 1000).toISOString(),
  };
}

export async function authorize(accountId: string, code: string) {
  const config = settings();
  if (!config) throw new DirectError('setup');
  const form = new URLSearchParams({
    client_id: config.id,
    client_secret: config.secret,
    redirect_uri: config.redirect,
    grant_type: 'authorization_code',
    code,
  });
  const short = await request<{ access_token: string }>(
    'https://api.instagram.com/oauth/access_token',
    'POST',
    undefined,
    form.toString()
  );
  if (!short.access_token) throw new DirectError('permissions');
  const query = new URLSearchParams({
    grant_type: 'ig_exchange_token',
    client_secret: config.secret,
    access_token: short.access_token,
  });
  const long = await request<Token>(graph + '/access_token?' + query, 'GET');
  const stored = credentials(long);
  const me = await instagram<{ user_id: string; username: string }>(
    'me?fields=user_id,username',
    long.access_token
  );
  if (
    typeof me.user_id !== 'string' ||
    !/^\d+$/.test(me.user_id) ||
    !me.username
  )
    throw new DirectError('permissions');
  const db = supabaseAdmin();
  const { data: existing, error: lookupError } = await db
    .from('instagram_connections')
    .select('professional_id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (lookupError) throw new DirectError('database');
  if (existing && existing.professional_id !== me.user_id)
    throw new DirectError('conflict');
  const subscription = await instagram<{ success: boolean }>(
    me.user_id + '/subscribed_apps?subscribed_fields=messages',
    long.access_token,
    'POST'
  );
  if (!subscription.success) throw new DirectError('permissions');
  const row = {
    ...stored,
    username: me.username,
    last_error: null,
    revision: crypto.randomUUID(),
  };
  const table = db.from('instagram_connections');
  const { error } = existing
    ? await table
        .update(row)
        .eq('account_id', accountId)
        .eq('professional_id', me.user_id)
        .select('account_id')
        .single()
    : await table.insert({
        ...row,
        account_id: accountId,
        professional_id: me.user_id,
      });
  if (error)
    throw new DirectError(error.code === '23505' ? 'conflict' : 'database');
}

export async function connection(accountId: string) {
  const { data, error } = await supabaseAdmin()
    .from('instagram_connections')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new DirectError('database');
  return data as {
    account_id: string;
    professional_id: string;
    encrypted_token: string;
    username: string;
    expires_at: string;
    revision: string;
    last_error: string | null;
  } | null;
}

export async function withInstagram<T>(
  accountId: string,
  run: (professional: string, token: string) => Promise<T>
) {
  const row = await connection(accountId);
  if (!row) throw new DirectError('offline');
  const table = supabaseAdmin().from('instagram_connections');
  try {
    const remaining = Date.parse(row.expires_at) - Date.now();
    if (!(remaining > 0)) throw new DirectError('expired');
    let token = decrypt(row.encrypted_token);
    if (remaining < 7 * 86400000) {
      const query = new URLSearchParams({
        grant_type: 'ig_refresh_token',
        access_token: token,
      });
      const fresh = await request<Token>(
        graph + '/refresh_access_token?' + query,
        'GET'
      );
      const { error } = await table
        .update({ ...credentials(fresh), last_error: null })
        .eq('account_id', accountId)
        .eq('revision', row.revision)
        .select('account_id')
        .single();
      if (error) throw new DirectError('database');
      token = fresh.access_token;
    }
    const result = await run(row.professional_id, token);
    if (row.last_error)
      await table
        .update({ last_error: null })
        .eq('account_id', accountId)
        .eq('revision', row.revision);
    return result;
  } catch (error) {
    const safe =
      error instanceof DirectError ? error : new DirectError('setup');
    if (['network', 'permissions', 'expired', 'setup'].includes(safe.message)) {
      await table
        .update({ last_error: safe.message })
        .eq('account_id', accountId)
        .eq('revision', row.revision);
    }
    throw safe;
  }
}

export async function disconnect(accountId: string) {
  const row = await connection(accountId);
  if (!row) return true;
  const { error } = await supabaseAdmin()
    .from('instagram_connections')
    .delete()
    .eq('account_id', accountId)
    .eq('revision', row.revision)
    .select('account_id')
    .single();
  if (error) throw new DirectError('database');
  try {
    const result = await instagram<{ success: boolean }>(
      row.professional_id + '/subscribed_apps',
      decrypt(row.encrypted_token),
      'DELETE'
    );
    return result.success === true;
  } catch {
    return false;
  }
}
