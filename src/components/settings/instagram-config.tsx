'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { ChannelIcon } from '@/components/channel-icon';
import { Card, CardContent } from '@/components/ui/card';

interface Status {
  username?: string;
  expires?: string;
  error?: string;
  ready?: boolean;
}
const path = '/api/instagram/config';

export function InstagramConfig() {
  const { canEditSettings, accountId } = useAuth();
  const t = useTranslations('Direct');
  const params = useSearchParams();
  const [status, setStatus] = useState<Status>();
  const [notice, setNotice] = useState(params.get('instagram'));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canEditSettings || !accountId) return;
    const controller = new AbortController();
    fetch(path, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => (res.ok ? res.json() : { error: 'database' }))
      .then((data) => {
        if (!controller.signal.aborted) setStatus(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ error: 'network' });
      });
    return () => controller.abort();
  }, [canEditSettings, accountId]);

  async function perform(method: 'GET' | 'POST' | 'DELETE') {
    if (method === 'DELETE' && !window.confirm(t('confirm'))) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(path + (method === 'GET' ? '?check=1' : ''), {
        method,
        cache: 'no-store',
        headers: { 'x-instagram-check': '1' },
      });
      const data = await res.json();
      if (!res.ok) {
        const error = data.error || 'network';
        setNotice(error);
        if (method === 'GET') setStatus((current) => ({ ...current, error }));
        return;
      }
      if (method === 'POST') {
        window.location.assign(data.url);
        return;
      }
      if (method === 'GET') {
        setStatus(data);
        return;
      }
      setStatus({ ready: status?.ready });
      if (!data.unsubscribed) setNotice('revoke');
    } catch {
      setNotice('network');
    } finally {
      setBusy(false);
    }
  }
  if (!canEditSettings) return null;
  const problem = notice && notice !== 'connected' ? notice : status?.error;
  const active = status?.username && !status.error;
  return (
    <Card className="mb-5">
      <CardContent className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <ChannelIcon channel="instagram" />
            Instagram Direct
          </h2>
          <p role="status" className="text-muted-foreground text-sm">
            {!status
              ? '…'
              : status.username
                ? '@' +
                  status.username +
                  ' · ' +
                  t(active ? 'connected' : 'attention')
                : t('offline')}
          </p>
          {problem && (
            <p role="alert" className="text-destructive max-w-lg text-sm">
              {t(t.has(problem) ? problem : 'network')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {status?.username && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => perform('GET')}
              >
                {t('check')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => perform('DELETE')}
              >
                {t('disconnect')}
              </Button>
            </>
          )}
          {!active && (
            <Button
              size="sm"
              disabled={busy || !status?.ready}
              onClick={() => perform('POST')}
            >
              {t('connect')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
