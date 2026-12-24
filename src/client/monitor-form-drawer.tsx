// Renders the slide-over form for creating or editing a UI-owned monitor with live koru.yml preview.
import { Check, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import { channelsThatReachSomeone } from './first-run.ts';
import { toKoruYamlSnippet } from './formatters.ts';
import { formatSampleHeartbeatPreview, INITIAL_MONITORS } from './mock-data.ts';
import { type MonitorFormDraft, useMonitorStore } from './monitor-store.tsx';
import type { ClientMonitorConfig, ClientProtocol } from './types.ts';

const PROTOCOL_OPTIONS: readonly SelectOption<ClientProtocol>[] = [
  { value: 'HTTP', label: 'HTTP / HTTPS', badge: 'HTTP' },
  { value: 'TCP', label: 'TCP Socket', badge: 'TCP' },
  { value: 'DNS', label: 'DNS Record (A / AAAA)', badge: 'DNS' },
  { value: 'SSL', label: 'SSL / TLS Certificate', badge: 'SSL' },
  { value: 'HEARTBEAT', label: 'Cron Heartbeat', badge: 'CRON' },
];

const DNS_RECORD_OPTIONS: readonly SelectOption<'A' | 'AAAA'>[] = [
  { value: 'A', label: 'A (IPv4)' },
  { value: 'AAAA', label: 'AAAA (IPv6)' },
];

const LAYER_OPTIONS: readonly SelectOption[] = [
  { value: 'General', label: 'General' },
  { value: 'Core API', label: 'Core API' },
  { value: 'Edge & DNS', label: 'Edge & DNS' },
  { value: 'Data & Storage', label: 'Data & Storage' },
  { value: 'Background Jobs', label: 'Background Jobs' },
];

export function MonitorFormDrawer() {
  const {
    monitors,
    channels,
    isNewMonitorOpen,
    editingMonitor,
    defaultProjectForNew,
    closeMonitorForm,
    saveMonitor,
  } = useMonitorStore();

  const isOpen = isNewMonitorOpen || editingMonitor !== null;

  const existingProjects = useMemo(
    () => Array.from(new Set(monitors.map((m) => m.project))),
    [monitors],
  );

  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [project, setProject] = useState('Default');
  const [group, setGroup] = useState('General');
  const [protocol, setProtocol] = useState<ClientProtocol>('HTTP');
  const [url, setUrl] = useState('');
  const [expectedStatus, setExpectedStatus] = useState('');
  const [contains, setContains] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [dnsRecord, setDnsRecord] = useState<'A' | 'AAAA'>('A');
  const [expectedAddress, setExpectedAddress] = useState('');
  const [dnsServer, setDnsServer] = useState('');
  const [warnDays, setWarnDays] = useState('14');
  const [expectedEverySeconds, setExpectedEverySeconds] = useState('3600');
  const [graceSeconds, setGraceSeconds] = useState('300');
  const [intervalSeconds, setIntervalSeconds] = useState('60');
  const [timeoutMs, setTimeoutMs] = useState('10000');
  const [failureThreshold, setFailureThreshold] = useState('3');
  const [recoveryThreshold, setRecoveryThreshold] = useState('2');
  const [publishedOnStatusPage, setPublishedOnStatusPage] = useState(true);
  const [selectedChannels, setSelectedChannels] = useState<readonly string[]>(
    [],
  );
  const [formError, setFormError] = useState<string | null>(null);
  // Read when the form opens, so a channel change never clears what was typed.
  const defaultChannelsRef = useRef<readonly string[]>([]);
  defaultChannelsRef.current = channelsThatReachSomeone(channels);
  const keyInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => keyInputRef.current?.focus());

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMonitorForm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [closeMonitorForm, isOpen]);

  useEffect(() => {
    if (editingMonitor) {
      setKey(editingMonitor.key);
      setName(editingMonitor.name);
      setProject(editingMonitor.project);
      setGroup(editingMonitor.group);
      setProtocol(editingMonitor.config.type);
      setIntervalSeconds(String(editingMonitor.intervalSeconds));
      setFailureThreshold(String(editingMonitor.failureThreshold));
      setRecoveryThreshold(String(editingMonitor.recoveryThreshold));
      setPublishedOnStatusPage(editingMonitor.publishedOnStatusPage);
      setSelectedChannels(editingMonitor.channels ?? []);

      switch (editingMonitor.config.type) {
        case 'HTTP':
          setUrl(editingMonitor.config.url);
          setExpectedStatus(
            editingMonitor.config.expectedStatus !== undefined
              ? String(editingMonitor.config.expectedStatus)
              : '',
          );
          setContains(editingMonitor.config.contains ?? '');
          setTimeoutMs(String(editingMonitor.config.timeoutMs));
          break;
        case 'TCP':
          setHost(editingMonitor.config.host);
          setPort(String(editingMonitor.config.port));
          setTimeoutMs(String(editingMonitor.config.timeoutMs));
          break;
        case 'DNS':
          setHost(editingMonitor.config.host);
          setDnsRecord(editingMonitor.config.record);
          setExpectedAddress(editingMonitor.config.expectedAddress ?? '');
          setDnsServer(editingMonitor.config.server ?? '');
          setTimeoutMs(String(editingMonitor.config.timeoutMs));
          break;
        case 'SSL':
          setHost(editingMonitor.config.host);
          setPort(String(editingMonitor.config.port));
          setWarnDays(String(editingMonitor.config.warnDays));
          setTimeoutMs(String(editingMonitor.config.timeoutMs));
          break;
        case 'HEARTBEAT':
          setExpectedEverySeconds(
            String(editingMonitor.config.expectedEverySeconds),
          );
          setGraceSeconds(String(editingMonitor.config.graceSeconds));
          break;
      }
      setFormError(null);
    } else if (isNewMonitorOpen) {
      setKey('');
      setName('');
      setProject(defaultProjectForNew ?? 'Default');
      setGroup('General');
      setProtocol('HTTP');
      setUrl('');
      setExpectedStatus('');
      setContains('');
      setHost('');
      setPort('');
      setDnsRecord('A');
      setExpectedAddress('');
      setDnsServer('');
      setWarnDays('14');
      setExpectedEverySeconds('3600');
      setGraceSeconds('300');
      setIntervalSeconds('60');
      setTimeoutMs('10000');
      setFailureThreshold('3');
      setRecoveryThreshold('2');
      setPublishedOnStatusPage(true);
      setSelectedChannels(defaultChannelsRef.current);
      setFormError(null);
    }
  }, [defaultProjectForNew, editingMonitor, isNewMonitorOpen]);

  const builtConfig = useMemo<ClientMonitorConfig>(() => {
    const parsedTimeout = Math.max(
      100,
      Number.parseInt(timeoutMs, 10) || 10000,
    );
    switch (protocol) {
      case 'HTTP': {
        const parsedStatus = Number.parseInt(expectedStatus, 10);
        return {
          type: 'HTTP',
          url: url.trim() || 'https://example.com/health',
          timeoutMs: parsedTimeout,
          ...(Number.isFinite(parsedStatus)
            ? { expectedStatus: parsedStatus }
            : {}),
          ...(contains.trim().length > 0 ? { contains: contains.trim() } : {}),
        };
      }
      case 'TCP':
        return {
          type: 'TCP',
          host: host.trim() || '127.0.0.1',
          port: Math.max(1, Number.parseInt(port, 10) || 5432),
          timeoutMs: parsedTimeout,
        };
      case 'DNS':
        return {
          type: 'DNS',
          host: host.trim() || 'example.com',
          record: dnsRecord,
          timeoutMs: parsedTimeout,
          ...(expectedAddress.trim().length > 0
            ? { expectedAddress: expectedAddress.trim() }
            : {}),
          ...(dnsServer.trim().length > 0 ? { server: dnsServer.trim() } : {}),
        };
      case 'SSL':
        return {
          type: 'SSL',
          host: host.trim() || 'example.com',
          port: Math.max(1, Number.parseInt(port, 10) || 443),
          warnDays: Math.max(1, Number.parseInt(warnDays, 10) || 14),
          timeoutMs: parsedTimeout,
        };
      case 'HEARTBEAT':
        return {
          type: 'HEARTBEAT',
          expectedEverySeconds: Math.max(
            10,
            Number.parseInt(expectedEverySeconds, 10) || 3600,
          ),
          graceSeconds: Math.max(5, Number.parseInt(graceSeconds, 10) || 300),
          tokenPreview:
            editingMonitor?.config.type === 'HEARTBEAT'
              ? editingMonitor.config.tokenPreview
              : formatSampleHeartbeatPreview('preview'),
        };
    }
  }, [
    contains,
    dnsRecord,
    dnsServer,
    editingMonitor,
    expectedAddress,
    expectedEverySeconds,
    expectedStatus,
    graceSeconds,
    host,
    port,
    protocol,
    timeoutMs,
    url,
    warnDays,
  ]);

  const yamlPreview = useMemo(() => {
    const base = INITIAL_MONITORS[0];
    if (!base) {
      return '';
    }
    return toKoruYamlSnippet({
      ...base,
      key: key.trim() || 'new-monitor',
      name: name.trim() || 'New Monitor',
      config: builtConfig,
      intervalSeconds: Math.max(5, Number.parseInt(intervalSeconds, 10) || 60),
      failureThreshold: Math.max(1, Number.parseInt(failureThreshold, 10) || 3),
      recoveryThreshold: Math.max(
        1,
        Number.parseInt(recoveryThreshold, 10) || 2,
      ),
    });
  }, [
    builtConfig,
    failureThreshold,
    intervalSeconds,
    key,
    name,
    recoveryThreshold,
  ]);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const draft: MonitorFormDraft = {
      key,
      name,
      project,
      group,
      config: builtConfig,
      intervalSeconds: Math.max(1, Number.parseInt(intervalSeconds, 10) || 60),
      failureThreshold: Math.max(1, Number.parseInt(failureThreshold, 10) || 3),
      recoveryThreshold: Math.max(
        1,
        Number.parseInt(recoveryThreshold, 10) || 2,
      ),
      publishedOnStatusPage,
      channels: selectedChannels,
    };
    const outcome = await saveMonitor(draft, editingMonitor?.key);
    if (!outcome.ok) {
      setFormError(outcome.error ?? 'Invalid monitor configuration.');
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button
        type="button"
        aria-label="Close monitor form"
        onClick={closeMonitorForm}
        className="surface-backdrop fixed inset-0 bg-black/60 backdrop-blur-[1px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          editingMonitor
            ? `Edit monitor · ${editingMonitor.key}`
            : 'New monitor'
        }
        className="surface-drawer-overlay relative z-10 flex h-full w-full max-w-[540px] flex-col border-l border-white/[0.08] bg-[#0F1012] text-[#EDEDEF]"
      >
        <div className="flex h-14 items-center justify-between border-b border-white/[0.06] px-5">
          <div>
            <h2 className="heading-display text-[16px] font-semibold text-[#EDEDEF]">
              {editingMonitor
                ? `Edit monitor · ${editingMonitor.key}`
                : 'New monitor'}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeMonitorForm}
            aria-label="Close monitor form"
            className="pressable inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-5 space-y-4.5"
        >
          {formError !== null ? (
            <div className="rounded-[6px] border border-[#EF4444]/30 bg-[#EF4444]/10 p-3 font-mono-tabular text-[12.5px] text-[#EF4444]">
              {formError}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3.5">
            <label className="space-y-1.5">
              <span className="text-[12.5px] font-medium text-[#8A8F98]">
                Stable key (ASCII)
              </span>
              <input
                ref={keyInputRef}
                type="text"
                placeholder="payments-api"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[12.5px] font-medium text-[#8A8F98]">
                Display name
              </span>
              <input
                type="text"
                placeholder="Payments API"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-3 text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3.5 max-sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="block text-[12.5px] font-medium text-[#8A8F98]">
                Project
              </span>
              <CustomSelect
                ariaLabel="Project"
                value={project}
                options={existingProjects.map((proj) => ({
                  value: proj,
                  label: proj,
                }))}
                onChange={setProject}
                allowCustomValue
                customPlaceholder="New project..."
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12.5px] font-medium text-[#8A8F98]">
                Protocol type
              </span>
              <CustomSelect<ClientProtocol>
                ariaLabel="Protocol type"
                value={protocol}
                options={PROTOCOL_OPTIONS}
                onChange={setProtocol}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12.5px] font-medium text-[#8A8F98]">
                Layer / Category
              </span>
              <CustomSelect
                ariaLabel="Layer or Category"
                value={group}
                options={LAYER_OPTIONS}
                onChange={setGroup}
                allowCustomValue
                customPlaceholder="New layer..."
              />
            </div>
          </div>

          {/* Protocol-specific fields */}
          {protocol === 'HTTP' ? (
            <div className="space-y-3.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4">
              <label className="block space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Target URL (redirects are not followed)
                </span>
                <input
                  type="url"
                  placeholder="https://example.com/health"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  required
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
              <div className="grid grid-cols-2 gap-3.5">
                <label className="space-y-1.5">
                  <span className="text-[12.5px] font-medium text-[#8A8F98]">
                    Expected HTTP status
                  </span>
                  <input
                    type="number"
                    min={100}
                    max={599}
                    value={expectedStatus}
                    onChange={(e) => setExpectedStatus(e.target.value)}
                    placeholder="200 to 299"
                    className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
                <label className="space-y-1.5">
                  <span
                    title="UTF-8 text in the first 1 MiB of the response"
                    className="text-[12.5px] font-medium text-[#8A8F98]"
                  >
                    Body contains
                  </span>
                  <input
                    type="text"
                    value={contains}
                    onChange={(e) => setContains(e.target.value)}
                    placeholder="Optional text"
                    className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {protocol === 'TCP' ? (
            <div className="grid grid-cols-3 gap-3.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4">
              <label className="col-span-2 space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Host / IP (brackets for IPv6)
                </span>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  required
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Port
                </span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  placeholder="5432"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  required
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
            </div>
          ) : null}

          {protocol === 'DNS' ? (
            <div className="space-y-3.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4">
              <div className="grid grid-cols-3 gap-3.5">
                <label className="col-span-2 space-y-1.5">
                  <span className="text-[12.5px] font-medium text-[#8A8F98]">
                    Hostname
                  </span>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    required
                    className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
                <div className="space-y-1.5">
                  <span className="block text-[12.5px] font-medium text-[#8A8F98]">
                    Record
                  </span>
                  <CustomSelect<'A' | 'AAAA'>
                    ariaLabel="DNS record type"
                    value={dnsRecord}
                    options={DNS_RECORD_OPTIONS}
                    onChange={setDnsRecord}
                    mono
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3.5">
                <label className="space-y-1.5">
                  <span className="text-[12.5px] font-medium text-[#8A8F98]">
                    Expected address
                  </span>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={expectedAddress}
                    onChange={(e) => setExpectedAddress(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[12.5px] font-medium text-[#8A8F98]">
                    Resolver server
                  </span>
                  <input
                    type="text"
                    placeholder="System default"
                    value={dnsServer}
                    onChange={(e) => setDnsServer(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {protocol === 'SSL' ? (
            <div className="grid grid-cols-3 gap-3.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4">
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Host
                </span>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  required
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Port
                </span>
                <input
                  type="number"
                  placeholder="443"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Warn days (DEGRADED)
                </span>
                <input
                  type="number"
                  value={warnDays}
                  onChange={(e) => setWarnDays(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
            </div>
          ) : null}

          {protocol === 'HEARTBEAT' ? (
            <div className="grid grid-cols-2 gap-3.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4">
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Expected every (seconds)
                </span>
                <input
                  type="number"
                  value={expectedEverySeconds}
                  onChange={(e) => setExpectedEverySeconds(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[12.5px] font-medium text-[#8A8F98]">
                  Grace window (seconds)
                </span>
                <input
                  type="number"
                  value={graceSeconds}
                  onChange={(e) => setGraceSeconds(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                />
              </label>
            </div>
          ) : null}

          {/* Schedule & Anti-Flapping Thresholds */}
          <div className="grid grid-cols-4 gap-2.5 max-sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-[12px] font-medium text-[#8A8F98]">
                Interval (s)
              </span>
              <input
                type="number"
                min={5}
                max={86400}
                value={intervalSeconds}
                onChange={(e) => setIntervalSeconds(e.target.value)}
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[12px] font-medium text-[#8A8F98]">
                Timeout (ms)
              </span>
              <input
                type="number"
                min={100}
                max={300000}
                disabled={protocol === 'HEARTBEAT'}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none disabled:opacity-40"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[12px] font-medium text-[#8A8F98]">
                Fail streak
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={failureThreshold}
                onChange={(e) => setFailureThreshold(e.target.value)}
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[12px] font-medium text-[#8A8F98]">
                Recover streak
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={recoveryThreshold}
                onChange={(e) => setRecoveryThreshold(e.target.value)}
                className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[13px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
              />
            </label>
          </div>

          <label className="group flex cursor-pointer items-start gap-3 text-[13px] leading-5 text-[#8A8F98] transition-colors select-none hover:text-[#EDEDEF]">
            <input
              type="checkbox"
              checked={publishedOnStatusPage}
              onChange={(e) => setPublishedOnStatusPage(e.target.checked)}
              className="sr-only peer"
            />
            <span
              aria-hidden="true"
              className={`mt-px flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-[4px] border transition-[background-color,border-color] duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-white/30 ${
                publishedOnStatusPage
                  ? 'border-white bg-[#EDEDEF] text-[#08090A]'
                  : 'border-white/20 bg-[#08090A] text-transparent group-hover:border-white/35'
              }`}
            >
              <Check className="h-3.5 w-3.5 stroke-[3]" />
            </span>
            <span>
              Publish sanitized availability on public{' '}
              <code className="font-mono-tabular text-[#EDEDEF]">/status</code>{' '}
              page
            </span>
          </label>

          {channels.length > 0 ? (
            <div className="space-y-2">
              <span className="text-[12.5px] font-medium text-[#8A8F98]">
                Notification channels
              </span>
              <div className="flex flex-wrap gap-1.5">
                {channels.map((ch) => {
                  const active = selectedChannels.includes(ch.key);
                  return (
                    <button
                      key={ch.key}
                      type="button"
                      onClick={() =>
                        setSelectedChannels((prev) =>
                          prev.includes(ch.key)
                            ? prev.filter((k) => k !== ch.key)
                            : [...prev, ch.key],
                        )
                      }
                      className={`pressable rounded-[5px] border px-2.5 py-1 text-[12px] ${
                        active
                          ? 'border-white/30 bg-white/[0.1] text-[#EDEDEF]'
                          : 'border-white/[0.08] bg-[#08090A] text-[#8A8F98] hover:text-[#EDEDEF]'
                      }`}
                    >
                      {ch.name} ({ch.type})
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Live koru.yml snippet preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-[#8A8F98]">
                Equivalent{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru.yml
                </code>{' '}
                entry
              </span>
              <CopyButton value={yamlPreview} label="Copy snippet" />
            </div>
            <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[#8A8F98]">
              {yamlPreview}
            </pre>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.06] pt-4">
            <button
              type="button"
              onClick={closeMonitorForm}
              className="pressable h-8.5 rounded-[5px] border border-white/[0.08] px-3.5 text-[13px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-tactile h-8.5 rounded-[5px] bg-[#EDEDEF] px-4 text-[13px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
            >
              {editingMonitor ? 'Save changes' : 'Create monitor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
