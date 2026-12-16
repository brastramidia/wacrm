import { supabaseAdmin } from '@/lib/flows/admin-client';
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature';
import { withInstagram } from '@/lib/instagram/api';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (
    !secret ||
    !verifyTokenMatches(
      'Bearer ' + secret,
      request.headers.get('authorization') ?? ''
    )
  )
    return new Response(null, { status: 401 });
  const { data, error } = await supabaseAdmin()
    .from('instagram_connections')
    .select('account_id')
    .gt('expires_at', new Date().toISOString())
    .lt('expires_at', new Date(Date.now() + 7 * 86400000).toISOString());
  if (error) return new Response(null, { status: 503 });
  const results = await Promise.allSettled(
    data.map((row) => withInstagram(row.account_id, async () => true))
  );
  const failed = results.filter((r) => r.status === 'rejected').length;
  return Response.json(
    { total: results.length, failed },
    { status: failed ? 503 : 200 }
  );
}
