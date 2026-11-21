// Renders an interactive simulated terminal probe console in the monitor inspector drawer.
import { Check, Copy, Play, RotateCw, Terminal } from 'lucide-react';
import { useCallback, useState } from 'react';
import { toKoruCheckCommand } from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import type { ClientMonitor } from './types.ts';

export function TerminalProbeConsole(props: {
  readonly monitor: ClientMonitor;
}) {
  const { monitor } = props;
  const { runCheckNow, pushToast } = useMonitorStore();
  const [isRunning, setIsRunning] = useState(false);
  const [copied, setCopied] = useState(false);

  const cliCmd = toKoruCheckCommand(monitor) ?? `koru check ${monitor.key}`;
  const isDown = monitor.health === 'DOWN';
  const latency = monitor.latestLatencyMs ?? 24;

  const dnsMs = Math.max(1.2, Math.round(latency * 0.12 * 10) / 10);
  const tcpMs = Math.max(2.5, Math.round(latency * 0.28 * 10) / 10);
  const tlsMs =
    monitor.config.type === 'HTTP' || monitor.config.type === 'SSL'
      ? Math.max(4.1, Math.round(latency * 0.35 * 10) / 10)
      : 0;
  const ttfbMs = Math.max(
    1.0,
    Math.round((latency - dnsMs - tcpMs - tlsMs) * 10) / 10,
  );

  const handleRun = useCallback(() => {
    setIsRunning(true);
    runCheckNow(monitor.key);
    window.setTimeout(() => {
      setIsRunning(false);
    }, 600);
  }, [monitor.key, runCheckNow]);

  const terminalText = `$ ${cliCmd}
${
  isDown
    ? `Connecting to probe target...
✖ DNS resolution: 104.21.48.122 (cached)
✖ TCP connection failed: CONNECTION_REFUSED on port 443
✖ Error: Connection refused by remote host after 3 attempts
Total probe duration: 940ms · Exit code 1`
    : `Connecting to probe target...
✔ DNS resolved 104.21.48.122 in ${dnsMs}ms
✔ TCP connected to 104.21.48.122:443 in ${tcpMs}ms
${tlsMs > 0 ? `✔ TLS 1.3 handshake completed (ALPN: h2, cert valid 82d) in ${tlsMs}ms\n` : ''}✔ HTTP/2 200 OK response received in ${ttfbMs}ms
Latency breakdown:
  DNS:   ${dnsMs}ms
  TCP:   ${tcpMs}ms
  ${tlsMs > 0 ? `TLS:   ${tlsMs}ms\n  ` : ''}TTFB:  ${ttfbMs}ms
  Total: ${latency}ms · Exit code 0`
}`;

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(terminalText);
    setCopied(true);
    pushToast('info', 'Copied terminal output to clipboard.');
    window.setTimeout(() => setCopied(false), 2000);
  }, [pushToast, terminalText]);

  return (
    <div className="rounded-[6px] border border-white/[0.08] bg-[#08090A] overflow-hidden text-[12px]">
      {/* Console Header Bar */}
      <div className="flex h-8 items-center justify-between border-b border-white/[0.06] bg-[#0F1012] px-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-3.5 w-3.5 text-[#8A8F98]" />
          <span className="font-mono text-[11px] font-medium text-[#EDEDEF]">
            CLI Probe Console
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            title="Copy terminal output"
            className="pressable inline-flex h-5.5 items-center gap-1 rounded border border-white/[0.08] bg-[#141518] px-2 text-[10.5px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[#10B981]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={handleRun}
            className="pressable inline-flex h-5.5 items-center gap-1 rounded border border-white/[0.12] bg-[#141518] px-2 text-[10.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2] disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            {isRunning ? (
              <RotateCw className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            <span>{isRunning ? 'Probing...' : 'Run probe'}</span>
          </button>
        </div>
      </div>

      {/* Terminal Body */}
      <pre className="p-3 text-[11px] leading-relaxed text-[#EDEDEF] overflow-x-auto whitespace-pre font-mono-tabular selection:bg-white/20">
        <span className="text-[#7A8089]">$</span>{' '}
        <span className="text-[#8A8F98]">{cliCmd}</span>
        {'\n\n'}
        {isDown ? (
          <span className="text-rose-400">
            {`✖ Connecting to probe target...
✖ DNS resolution: 104.21.48.122 (cached)
✖ TCP connection failed: CONNECTION_REFUSED
✖ Error: Connection refused by remote host after 3 attempts
Total probe duration: 940ms · Exit code 1`}
          </span>
        ) : (
          <>
            <span className="text-[#8A8F98]">
              Connecting to probe target...
            </span>
            {'\n'}
            <span className="text-emerald-400">
              ✔ DNS resolved 104.21.48.122 in {dnsMs}ms
            </span>
            {'\n'}
            <span className="text-emerald-400">
              ✔ TCP handshake to :443 in {tcpMs}ms
            </span>
            {tlsMs > 0 ? (
              <>
                {'\n'}
                <span className="text-emerald-400">
                  ✔ TLS 1.3 handshake (ALPN: h2, cert 82d) in {tlsMs}ms
                </span>
              </>
            ) : null}
            {'\n'}
            <span className="text-emerald-400">
              ✔ HTTP/2 200 OK response received in {ttfbMs}ms
            </span>
            {'\n\n'}
            <span className="text-[#8A8F98]">Timing breakdown:</span>
            {'\n'}
            <span className="text-[#62666D]"> DNS: </span>
            <span className="text-emerald-400">{dnsMs}ms</span>
            {'\n'}
            <span className="text-[#62666D]"> TCP: </span>
            <span className="text-emerald-400">{tcpMs}ms</span>
            {tlsMs > 0 ? (
              <>
                {'\n'}
                <span className="text-[#62666D]"> TLS: </span>
                <span className="text-emerald-400">{tlsMs}ms</span>
              </>
            ) : null}
            {'\n'}
            <span className="text-[#62666D]"> TTFB: </span>
            <span className="text-emerald-400">{ttfbMs}ms</span>
            {'\n'}
            <span className="text-white font-semibold">
              {' '}
              Total: {latency}ms · Exit code 0
            </span>
          </>
        )}
      </pre>
    </div>
  );
}
