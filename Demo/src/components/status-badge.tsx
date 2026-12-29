import { Badge } from '@/components/ui/badge';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Colour only where the status asks for attention or reports an outcome. */
const TONES: Record<string, string> = {
  resolved: 'bg-emerald-100 text-emerald-900',
  accepted: 'bg-emerald-100 text-emerald-900',
  ready: 'bg-emerald-100 text-emerald-900',
  ok: 'bg-emerald-100 text-emerald-900',
  connected: 'bg-emerald-100 text-emerald-900',
  active: 'bg-emerald-100 text-emerald-900',
  pending_consent: 'bg-amber-100 text-amber-950',
  info_requested: 'bg-amber-100 text-amber-950',
  pending: 'bg-amber-100 text-amber-950',
  escalated_emergency: 'bg-red-100 text-red-900',
  critical: 'bg-red-100 text-red-900',
  high: 'bg-amber-100 text-amber-950',
  failed: 'bg-red-100 text-red-900',
  rejected: 'bg-red-100 text-red-900',
  declined: 'bg-red-100 text-red-900',
  disabled: 'bg-red-100 text-red-900',
};

const LABELS: Record<string, string> = { ok: 'OK', pending_consent: 'Needs your consent', escalated_emergency: 'Emergency' };

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="secondary" className={cn(TONES[status])}>
      {LABELS[status] ?? humanize(status)}
    </Badge>
  );
}

/** 2xx green, no answer or an error red, still running grey. */
export function HttpBadge({ status, streaming }: { status?: number; streaming?: boolean }) {
  const tone = status === undefined ? '' : status >= 200 && status < 400 ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900';
  return (
    <Badge variant="secondary" className={cn('tabular-nums', tone)}>
      {streaming ? `${status} live` : status === undefined ? 'Waiting' : status === 0 ? 'No answer' : status}
    </Badge>
  );
}
