// Renders a quiet monochrome protocol badge reserving color strictly for health state.
import { Clock, Globe, Network, Server, ShieldCheck } from 'lucide-react';
import type { ClientProtocol } from './types.ts';

const PROTOCOL_META: Record<
  ClientProtocol,
  {
    readonly title: string;
    readonly code: string;
    readonly icon: React.ComponentType<{ className?: string }>;
  }
> = {
  HTTP: { title: 'HTTP / HTTPS Probe', code: 'HTTP', icon: Globe },
  TCP: { title: 'TCP Socket Probe', code: 'TCP', icon: Server },
  DNS: { title: 'DNS Lookup Probe', code: 'DNS', icon: Network },
  SSL: {
    title: 'SSL / TLS Certificate Expiry Probe',
    code: 'SSL',
    icon: ShieldCheck,
  },
  HEARTBEAT: {
    title: 'Cron / Worker Heartbeat Monitor',
    code: 'CRON',
    icon: Clock,
  },
};

export function ProtocolBadge(props: {
  readonly protocol: ClientProtocol;
  readonly plain?: boolean;
}) {
  const meta = PROTOCOL_META[props.protocol];
  const Icon = meta.icon;

  if (props.plain) {
    return (
      <span
        title={meta.title}
        className="font-mono-tabular text-[11px] text-[#7A8089]"
      >
        {meta.code}
      </span>
    );
  }

  return (
    <span
      title={meta.title}
      className="inline-flex items-center gap-1 rounded-[3px] border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#8A8F98]"
    >
      <Icon className="h-3 w-3 text-[#7A8089]" />
      <span>{meta.code}</span>
    </span>
  );
}
