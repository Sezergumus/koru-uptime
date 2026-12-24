// Shows the koru check command that repeats a monitor's check from a terminal.
import { CopyButton } from './copy-button.tsx';
import { toKoruCheckCommand } from './formatters.ts';
import type { ClientMonitor } from './types.ts';

export function CliCommand(props: { readonly monitor: ClientMonitor }) {
  const command = toKoruCheckCommand(props.monitor);
  if (!command) {
    return (
      <p className="text-[12.5px] leading-relaxed text-[#8A8F98]">
        A heartbeat waits for your job to report in, so there is no check to run
        from a terminal.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-medium">Run it from a terminal</h3>
        <CopyButton value={command} label="Copy" />
      </div>
      <pre className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 font-mono-tabular text-[12px] leading-relaxed whitespace-pre-wrap text-[#EDEDEF] [overflow-wrap:anywhere]">
        {command}
      </pre>
      <p className="text-[12.5px] leading-relaxed text-[#8A8F98]">
        Checks this target once from the machine you run it on. Nothing is
        saved.
      </p>
    </div>
  );
}
