// Renders a floating bottom-right toast stack for alerts, guard notifications, and probe actions.
import { ArrowRight, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

export function ToastViewport() {
  const { toasts, dismissToast, setSelectedMonitorKey } = useMonitorStore();
  const navigate = useNavigate();

  if (toasts.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Notifications"
      className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-full max-w-[390px] flex-col gap-2"
    >
      {toasts.map((toast) => {
        const dotState =
          toast.kind === 'error'
            ? 'DOWN'
            : toast.kind === 'warning'
              ? 'DEGRADED'
              : 'UP';

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start justify-between gap-3 rounded-[8px] border border-white/[0.1] bg-[#141518] px-3.5 py-3 text-[#EDEDEF] shadow-[0_14px_34px_rgba(0,0,0,0.65)] transition-all"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <div className="mt-1.5 shrink-0">
                <StatusDot state={dotState} pulse={dotState === 'DOWN'} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-[12.5px] leading-relaxed text-[#EDEDEF]">
                  {toast.message}
                </p>
                {toast.monitorKey !== undefined ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (toast.monitorKey) {
                        setSelectedMonitorKey(toast.monitorKey);
                        navigate('/monitors');
                      }
                      dismissToast(toast.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-white/[0.1] bg-[#0B0C0E] px-2 py-0.5 text-[11.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2]"
                  >
                    <span>Inspect endpoint</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#62666D] hover:bg-white/[0.06] hover:text-[#EDEDEF]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
