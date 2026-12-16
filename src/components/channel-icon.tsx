import type { Channel } from '@/types';

export function ChannelIcon({ channel = 'whatsapp' }: { channel?: Channel }) {
  const direct = channel === 'instagram';
  const label = direct ? 'Instagram Direct' : 'WhatsApp';
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      className={
        direct
          ? 'inline-block shrink-0 text-pink-500'
          : 'inline-block shrink-0 text-emerald-600'
      }
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <title>{label}</title>
      {direct ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r=".5" />
        </>
      ) : (
        <>
          <path d="M3 21l1.5-5A9.3 9.3 0 1 1 8 19.5Z" />
          <path
            fill="currentColor"
            stroke="none"
            d="M8 7q-2 2 1 6t7 4q2-1 1-3l-2-1-1.5 1.4q-3-1.4-4-4L11 9 10 7Z"
          />
        </>
      )}
    </svg>
  );
}
