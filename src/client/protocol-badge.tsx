// Renders a compact protocol badge with a distinct monogram icon and subtle status tint.
import { Clock, Globe, Network, Server, ShieldCheck } from 'lucide-react';
import type { ClientProtocol } from './types.ts';

export function ProtocolBadge(props: {
  readonly protocol: ClientProtocol;
  readonly compact?: boolean;
}) {
  const { protocol } = props;

  switch (protocol) {
    case 'HTTP':
      return (
        <span
          title="HTTP / HTTPS Probe"
          className="inline-flex items-center gap-1 rounded-[3px] border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#8A8F98]"
        >
          <Globe className="h-3 w-3 text-[#62666D]" />
          <span>HTTP</span>
        </span>
      );
    case 'TCP':
      return (
        <span
          title="TCP Socket Probe"
          className="inline-flex items-center gap-1 rounded-[3px] border border-cyan-500/20 bg-cyan-500/5 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-cyan-400/90"
        >
          <Server className="h-3 w-3 text-cyan-400/70" />
          <span>TCP</span>
        </span>
      );
    case 'DNS':
      return (
        <span
          title="DNS Lookup Probe"
          className="inline-flex items-center gap-1 rounded-[3px] border border-amber-500/20 bg-amber-500/5 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-amber-400/90"
        >
          <Network className="h-3 w-3 text-amber-400/70" />
          <span>DNS</span>
        </span>
      );
    case 'SSL':
      return (
        <span
          title="SSL / TLS Certificate Expiry Probe"
          className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-500/20 bg-emerald-500/5 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-emerald-400/90"
        >
          <ShieldCheck className="h-3 w-3 text-emerald-400/70" />
          <span>SSL</span>
        </span>
      );
    case 'HEARTBEAT':
      return (
        <span
          title="Cron / Worker Heartbeat Monitor"
          className="inline-flex items-center gap-1 rounded-[3px] border border-purple-500/20 bg-purple-500/5 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-purple-400/90"
        >
          <Clock className="h-3 w-3 text-purple-400/70" />
          <span>CRON</span>
        </span>
      );
  }
}
