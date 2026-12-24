// Renders Settings for storage status, notification channel management, and koru.yml export.
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CopyButton } from './copy-button.tsx';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import { formatRelativeTime, toFullKoruYaml } from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';
import type { NotificationChannel } from './types.ts';

const CHANNEL_TYPE_OPTIONS: readonly SelectOption<
  NotificationChannel['type']
>[] = [
  { value: 'TELEGRAM', label: 'Telegram Bot', badge: 'TG' },
  { value: 'SLACK', label: 'Slack Webhook', badge: 'SLK' },
  { value: 'DISCORD', label: 'Discord Webhook', badge: 'DSC' },
  { value: 'WEBHOOK', label: 'Signed JSON Webhook', badge: 'HTTP' },
  { value: 'SMTP', label: 'SMTP Email', badge: 'MAIL' },
  { value: 'CONSOLE', label: 'Console Stdout', badge: 'LOG' },
];

export function SettingsPage() {
  const {
    backendMode,
    monitors,
    channels,
    telemetry,
    nowEpoch,
    triggerTestNotification,
    attachChannel,
    createChannel,
    deleteChannel,
  } = useMonitorStore();

  const location = useLocation();
  const navigate = useNavigate();
  const isAdding =
    (location.state as { addChannel?: boolean } | null)?.addChannel === true;
  const [showAddChannel, setShowAddChannel] = useState(isAdding);
  const channelsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!isAdding) return;
    channelsRef.current?.scrollIntoView({ block: 'start' });
    channelsRef.current?.querySelector('input')?.focus();
    // The request is used once, so a reload does not open the form again.
    navigate('.', { replace: true, state: null });
  }, [isAdding, navigate]);
  const uiMonitorCount = monitors.filter((m) => m.source === 'ui').length;
  const [useForAll, setUseForAll] = useState(true);
  const [chKey, setChKey] = useState('ops-telegram');
  const [chName, setChName] = useState('Ops Telegram');
  const [chType, setChType] = useState<NotificationChannel['type']>('TELEGRAM');
  const [chUrl, setChUrl] = useState('');
  const [chSecret, setChSecret] = useState('');
  const [chChatId, setChChatId] = useState('');
  const [chBotToken, setChBotToken] = useState('');
  const [chHost, setChHost] = useState('smtp.example.com');
  const [chPort, setChPort] = useState('587');
  const [chFrom, setChFrom] = useState('koru@example.com');
  const [chTo, setChTo] = useState('oncall@example.com');
  const [chUsername, setChUsername] = useState('');
  const [chPassword, setChPassword] = useState('');
  const [chError, setChError] = useState<string | null>(null);
  const [savingChannel, setSavingChannel] = useState(false);

  const [badgeKey, setBadgeKey] = useState<string | null>(null);
  const published = monitors.filter((m) => m.publishedOnStatusPage);
  const badgeMonitor =
    published.find((m) => m.key === badgeKey) ?? published[0];
  const badgeMarkdown = badgeMonitor
    ? `![${badgeMonitor.name.replace(/[[\]\\]/g, '\\$&')}](${window.location.origin}/status/badge/${encodeURIComponent(badgeMonitor.key)}.svg)`
    : '';
  const scrapeConfig = [
    'scrape_configs:',
    '  - job_name: koru',
    `    scheme: ${window.location.protocol.replace(':', '')}`,
    '    authorization:',
    '      credentials: <KORU_API_TOKEN>',
    '    static_configs:',
    `      - targets: ['${window.location.host}']`,
  ].join('\n');

  const fullYaml = useMemo(
    () => toFullKoruYaml(monitors, telemetry.retention),
    [monitors, telemetry.retention],
  );

  const handleCreateChannel = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setChError(null);
    setSavingChannel(true);
    try {
      const outcome = await createChannel({
        key: chKey,
        name: chName,
        type: chType,
        ...(chType === 'WEBHOOK' || chType === 'SLACK' || chType === 'DISCORD'
          ? { url: chUrl }
          : {}),
        ...(chType === 'WEBHOOK' && chSecret ? { secret: chSecret } : {}),
        ...(chType === 'TELEGRAM'
          ? { chatId: chChatId, botToken: chBotToken }
          : {}),
        ...(chType === 'SMTP'
          ? {
              host: chHost,
              port: Number.parseInt(chPort, 10) || 587,
              from: chFrom,
              to: chTo,
              ...(chUsername ? { username: chUsername } : {}),
              ...(chPassword ? { password: chPassword } : {}),
            }
          : {}),
      });
      if (!outcome.ok) {
        setChError(outcome.error ?? 'Unable to create channel.');
        return;
      }
      if (useForAll && uiMonitorCount > 0) await attachChannel(chKey.trim());
      setShowAddChannel(false);
      setChUrl('');
      setChSecret('');
      setChBotToken('');
      setChPassword('');
    } finally {
      setSavingChannel(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-4xl space-y-8">
        {/* Heading */}
        <div className="border-b border-white/[0.06] pb-4">
          <h1 className="heading-display text-[18px] font-semibold text-[#EDEDEF]">
            Settings
          </h1>
          <p className="mt-1 text-[13.5px] text-[#8A8F98]">
            Engine runtime, notification channels, and declarative YAML
            configuration.
          </p>
        </div>

        {/* Engine & Storage Summary */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Engine &amp; Retention
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">Memory usage</div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.rssMb.toFixed(1)} MB
              </div>
              <div className="mt-1 text-[12px] text-[#7A8089]">
                SQLite {telemetry.journalMode} · schema v
                {telemetry.schemaVersion}
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">Data retention</div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.retention.rawHours}h /{' '}
                {telemetry.retention.hourlyDays}d /{' '}
                {telemetry.retention.dailyDays}d
              </div>
              <div className="mt-1 text-[12px] text-[#7A8089]">
                Raw checks · Hourly · Daily roll-ups
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4">
              <div className="text-[12.5px] text-[#8A8F98]">
                Scheduler concurrency
              </div>
              <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
                {telemetry.schedulerConcurrencyLimit} workers
              </div>
              <div className="mt-1 text-[12px] text-[#7A8089]">
                Single wake timer · ±10% jitter
              </div>
            </div>
          </div>
        </section>

        {/* Notification Channels */}
        <section ref={channelsRef} className="scroll-mt-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-medium text-[#EDEDEF]">
              Notification Channels
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowAddChannel((v) => !v);
                setChError(null);
              }}
              className="pressable inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#141518] px-3 text-[12.5px] font-medium text-[#EDEDEF] hover:border-white/[0.16]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showAddChannel ? 'Close' : 'Add channel'}</span>
            </button>
          </div>

          {showAddChannel ? (
            <form
              onSubmit={handleCreateChannel}
              className="rounded-[6px] border border-white/[0.08] bg-[#0F1012] p-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[12px] text-[#8A8F98]">Key</span>
                  <input
                    required
                    value={chKey}
                    onChange={(e) => setChKey(e.target.value)}
                    placeholder="ops-telegram"
                    className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[12px] text-[#8A8F98]">Name</span>
                  <input
                    required
                    value={chName}
                    onChange={(e) => setChName(e.target.value)}
                    placeholder="Ops Telegram"
                    className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-[12px] text-[#8A8F98]">Type</span>
                  <CustomSelect
                    value={chType}
                    options={CHANNEL_TYPE_OPTIONS}
                    onChange={setChType}
                  />
                </div>
              </div>

              {chType === 'TELEGRAM' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">Chat ID</span>
                    <input
                      required
                      value={chChatId}
                      onChange={(e) => setChChatId(e.target.value)}
                      placeholder="-1001234567890"
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">
                      Bot token (stored AES-256-GCM encrypted)
                    </span>
                    <input
                      required
                      type="password"
                      value={chBotToken}
                      onChange={(e) => setChBotToken(e.target.value)}
                      placeholder="123456:ABC..."
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                </div>
              ) : null}

              {chType === 'SLACK' ||
              chType === 'DISCORD' ||
              chType === 'WEBHOOK' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">
                      Webhook URL
                    </span>
                    <input
                      required
                      value={chUrl}
                      onChange={(e) => setChUrl(e.target.value)}
                      placeholder="https://..."
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  {chType === 'WEBHOOK' ? (
                    <label className="space-y-1">
                      <span className="text-[12px] text-[#8A8F98]">
                        Signing secret (optional)
                      </span>
                      <input
                        type="password"
                        value={chSecret}
                        onChange={(e) => setChSecret(e.target.value)}
                        className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}

              {chType === 'SMTP' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">Host</span>
                    <input
                      required
                      value={chHost}
                      onChange={(e) => setChHost(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">Port</span>
                    <input
                      required
                      type="number"
                      value={chPort}
                      onChange={(e) => setChPort(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 font-mono-tabular text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">From</span>
                    <input
                      required
                      value={chFrom}
                      onChange={(e) => setChFrom(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">
                      To (comma separated)
                    </span>
                    <input
                      required
                      value={chTo}
                      onChange={(e) => setChTo(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">
                      Username (optional)
                    </span>
                    <input
                      value={chUsername}
                      onChange={(e) => setChUsername(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#8A8F98]">
                      Password (optional)
                    </span>
                    <input
                      type="password"
                      value={chPassword}
                      onChange={(e) => setChPassword(e.target.value)}
                      className="h-8.5 w-full rounded-[5px] border border-white/[0.08] bg-[#08090A] px-2.5 text-[12.5px] text-[#EDEDEF] focus:border-white/25 focus:outline-none"
                    />
                  </label>
                </div>
              ) : null}

              {chError ? (
                <div className="rounded-[5px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-[12.5px] text-[#EF4444]">
                  {chError}
                </div>
              ) : null}

              {uiMonitorCount > 0 ? (
                <label className="flex w-fit cursor-pointer items-center gap-2.5 text-[13px] text-[#EDEDEF]">
                  <input
                    type="checkbox"
                    checked={useForAll}
                    onChange={(e) => setUseForAll(e.target.checked)}
                    className="h-4 w-4 accent-[#EDEDEF]"
                  />
                  Send alerts from all monitors added in the dashboard (
                  {uiMonitorCount})
                </label>
              ) : null}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddChannel(false)}
                  className="h-8 rounded-[5px] border border-white/[0.08] px-3 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingChannel}
                  className="btn-tactile h-8 rounded-[5px] bg-[#EDEDEF] px-3.5 text-[12.5px] font-medium text-[#08090A] hover:bg-white disabled:opacity-50"
                >
                  {savingChannel ? 'Saving...' : 'Save channel'}
                </button>
              </div>
            </form>
          ) : null}

          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            {channels.length === 0 ? (
              <div className="px-5 py-6 text-center text-[13px] text-[#7A8089]">
                No notification channels configured yet. Add one above or define{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  channels
                </code>{' '}
                in{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru.yml
                </code>
                .
              </div>
            ) : (
              channels.map((ch) => (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-start gap-2.5">
                      <span className="flex h-5 shrink-0 items-center">
                        <StatusDot state={ch.enabled ? 'UP' : 'PAUSED'} />
                      </span>
                      <span className="text-[14px] leading-5 font-medium text-[#EDEDEF]">
                        {ch.name}
                      </span>
                      <span className="font-mono-tabular text-[12px] leading-5 text-[#62666D]">
                        {ch.type}
                      </span>
                      {ch.source === 'yaml' ? (
                        <span className="shrink-0 whitespace-nowrap rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[#7A8089]">
                          koru.yml
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono-tabular text-[12.5px] text-[#8A8F98] [overflow-wrap:anywhere]">
                      {ch.endpointOrRecipient}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="mr-2 font-mono-tabular text-[12.5px] text-[#7A8089]">
                      Last sent{' '}
                      {formatRelativeTime(ch.lastDeliveredAt, nowEpoch)}
                    </span>
                    <button
                      type="button"
                      onClick={() => triggerTestNotification(ch.key)}
                      className="pressable h-8 rounded-[5px] border border-white/[0.08] bg-[#141518] px-3 text-[13px] font-medium text-[#EDEDEF] hover:border-white/[0.16] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                    >
                      Send test
                    </button>
                    {ch.source === 'ui' ? (
                      <button
                        type="button"
                        aria-label={`Delete channel ${ch.key}`}
                        onClick={() => deleteChannel(ch.key)}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-[5px] border border-white/[0.08] bg-[#141518] text-[#8A8F98] hover:border-[#EF4444]/40 hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Prometheus and badges */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Integrations
          </h2>
          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            <div className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-medium">Prometheus</h3>
                  <p className="text-[12.5px] text-[#8A8F98]">
                    Scrape /metrics with your KORU_API_TOKEN.
                  </p>
                </div>
                <CopyButton value={scrapeConfig} label="Copy config" />
              </div>
              <pre className="overflow-x-auto rounded-[5px] bg-[#08090A] p-3 font-mono-tabular text-[12px] leading-relaxed text-[#8A8F98]">
                {scrapeConfig}
              </pre>
            </div>
            <div className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-medium">Status badge</h3>
                  <p className="text-[12.5px] text-[#8A8F98]">
                    Live badge for a README. Works for monitors published on the
                    status page.
                  </p>
                </div>
                {badgeMarkdown ? (
                  <CopyButton value={badgeMarkdown} label="Copy Markdown" />
                ) : null}
              </div>
              {badgeMonitor ? (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <CustomSelect
                      ariaLabel="Badge monitor"
                      size="sm"
                      className="w-[280px] max-w-full"
                      value={badgeMonitor.key}
                      options={published.map((m) => ({
                        value: m.key,
                        label: m.name,
                      }))}
                      onChange={setBadgeKey}
                    />
                    {backendMode === 'live' ? (
                      <img
                        src={`/status/badge/${encodeURIComponent(badgeMonitor.key)}.svg`}
                        alt={`Status badge for ${badgeMonitor.name}`}
                        height={20}
                      />
                    ) : null}
                  </div>
                  <pre className="overflow-x-auto rounded-[5px] bg-[#08090A] p-3 font-mono-tabular text-[12px] text-[#8A8F98]">
                    {badgeMarkdown}
                  </pre>
                </>
              ) : (
                <p className="text-[12.5px] text-[#8A8F98]">
                  Publish a monitor on the status page to get its badge.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Export koru.yml */}
        <section className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-medium text-[#EDEDEF]">
                Configuration (koru.yml)
              </h2>
              <p className="text-[12.5px] text-[#8A8F98]">
                Declarative configuration for{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru validate
                </code>{' '}
                and{' '}
                <code className="font-mono-tabular text-[#EDEDEF]">
                  koru run
                </code>
                .
              </p>
            </div>
            <CopyButton value={fullYaml} label="Copy koru.yml" />
          </div>

          <pre className="max-h-[340px] overflow-auto rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 font-mono-tabular text-[12.5px] leading-relaxed text-[#8A8F98]">
            {fullYaml}
          </pre>
        </section>
      </div>
    </div>
  );
}
