// Asks an empty workspace for one address and starts watching it with default settings.
import { type FormEvent, useState } from 'react';
import { resolveAddressApi, runMonitorCheckApi } from './api.ts';
import { channelsThatReachSomeone, parseQuickAddress } from './first-run.ts';
import { useMonitorStore } from './monitor-store.tsx';

const CONFIRM_DELAY_MS = 2_500;

export function FirstMonitor() {
  const {
    backendMode,
    channels,
    openNewMonitorForm,
    saveMonitor,
    setSelectedMonitorKey,
  } = useMonitorStore();
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    const parsed = parseQuickAddress(address);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setIsSaving(true);
    const { key, name } = parsed.monitor;
    let { config } = parsed.monitor;
    if (config.type === 'HTTP' && backendMode === 'live') {
      const typed = config.url;
      const url = await resolveAddressApi(typed)
        .then((found) => found.url)
        .catch(() => typed);
      config = { ...config, url };
    }
    // An archived monitor may still hold the plain key.
    for (const suffix of ['', '-2', '-3', '-4']) {
      const outcome = await saveMonitor({
        key: `${key}${suffix}`,
        name,
        project: 'Default',
        group: 'General',
        config,
        intervalSeconds: 60,
        failureThreshold: 3,
        recoveryThreshold: 2,
        publishedOnStatusPage: false,
        channels: channelsThatReachSomeone(channels),
      });
      if (outcome.ok) {
        // Saving selects the monitor, which would open its details over the koru.
        setSelectedMonitorKey(null);
        if (backendMode === 'live') {
          // Two results in a row confirm a monitor, so ask for the second one now
          // instead of leaving a new user waiting for a minute.
          window.setTimeout(() => {
            runMonitorCheckApi(`${key}${suffix}`).catch(() => undefined);
          }, CONFIRM_DELAY_MS);
        }
        return;
      }
      setError(outcome.error ?? 'Unable to add this monitor.');
      if (!/exists|constraint|conflict/i.test(outcome.error ?? '')) break;
    }
    setIsSaving(false);
  };

  return (
    <form className="first-monitor" onSubmit={submit} noValidate>
      <div className="first-monitor-field">
        <input
          // biome-ignore lint/a11y/noAutofocus: This field is the only task on an empty workspace.
          autoFocus
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-label="Address to watch"
          aria-invalid={error !== null}
          aria-describedby="first-monitor-help"
          placeholder="example.com"
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
            setError(null);
          }}
        />
        <button type="submit" disabled={isSaving}>
          {isSaving ? 'Adding' : 'Watch'}
        </button>
      </div>
      <p id="first-monitor-help" role={error ? 'alert' : undefined}>
        {error ?? 'Checked every minute. Change it any time.'}
      </p>
      <button
        type="button"
        className="first-monitor-more"
        onClick={() => openNewMonitorForm()}
      >
        Set up a certificate, DNS, or cron job instead
      </button>
    </form>
  );
}
