// Says once, in one line, that nobody would hear about an outage yet.
import { X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { channelsThatReachSomeone, notificationGap } from './first-run.ts';
import { useMonitorStore } from './monitor-store.tsx';

const DISMISSED_KEY = 'koru.notification-reminder.dismissed';

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
}

export function NotificationReminder() {
  const { attachChannel, channels, demoMode, monitors } = useMonitorStore();
  const navigate = useNavigate();
  const [isDismissed, setIsDismissed] = useState(wasDismissed);
  const gap = notificationGap(monitors, channels);
  if (gap === null || isDismissed || demoMode) return null;

  const dismiss = () => {
    setIsDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Without storage the reminder returns after a reload.
    }
  };
  const attachAll = async () => {
    for (const key of channelsThatReachSomeone(channels)) {
      await attachChannel(key);
    }
  };

  return (
    <section aria-label="Notifications" className="notification-reminder">
      <p>
        {gap === 'no-channel'
          ? 'Koru has no way to tell you when something breaks.'
          : 'Your monitors do not use your notification channel yet.'}
      </p>
      <button
        type="button"
        className="notification-reminder-action"
        onClick={() => {
          if (gap === 'unused') void attachAll();
          else navigate('/settings', { state: { addChannel: true } });
        }}
      >
        {gap === 'no-channel'
          ? 'Choose where to hear about it'
          : 'Use it for all'}
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        className="notification-reminder-close"
        onClick={dismiss}
      >
        <X className="h-4 w-4" />
      </button>
    </section>
  );
}
