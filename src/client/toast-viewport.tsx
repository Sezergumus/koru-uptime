// Renders a floating bottom-right toast stack with pause-on-hover/hidden and swipe-to-dismiss gestures.
import { ArrowRight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { type ToastItem, useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

const AUTO_DISMISS_MS = 4800;
const DRAG_THRESHOLD_PX = 8;
const DISMISS_DISTANCE_PX = 90;
const DISMISS_VELOCITY_PX_MS = 0.35;

function rubberbandLeft(overshoot: number, dimension = 180, constant = 0.35) {
  return (
    (overshoot * dimension * constant) /
    (dimension + constant * Math.abs(overshoot))
  );
}

function ToastCard(props: {
  readonly toast: ToastItem;
  readonly isStackPaused: boolean;
  readonly onDismiss: (id: number) => void;
  readonly onInspect: (monitorKey: string, toastId: number) => void;
}) {
  const { toast, isStackPaused, onDismiss, onInspect } = props;
  const remainingRef = useRef(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startTime: number;
    dragging: boolean;
  } | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (isStackPaused || isDragging) {
      if (startedAtRef.current !== null) {
        remainingRef.current = Math.max(
          0,
          remainingRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
      return;
    }

    if (remainingRef.current <= 0) {
      onDismiss(toast.id);
      return;
    }

    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, remainingRef.current);

    return () => {
      if (startedAtRef.current !== null) {
        remainingRef.current = Math.max(
          0,
          remainingRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
      window.clearTimeout(timer);
    };
  }, [isDragging, isStackPaused, onDismiss, toast.id]);

  const dotState =
    toast.kind === 'error'
      ? 'DOWN'
      : toast.kind === 'warning'
        ? 'DEGRADED'
        : 'UP';

  const opacity = dragOffset > 0 ? Math.max(0.2, 1 - dragOffset / 220) : 1;

  return (
    <div
      style={{
        transform: dragOffset !== 0 ? `translateX(${dragOffset}px)` : undefined,
        opacity,
        transition: isDragging
          ? 'none'
          : 'transform 200ms var(--ease-out), opacity 180ms var(--ease-out)',
        touchAction: 'pan-y',
      }}
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          dragStateRef.current !== null ||
          (event.target as HTMLElement | null)?.closest('button') !== null
        ) {
          return;
        }
        dragStateRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startTime: performance.now(),
          dragging: false,
        };
      }}
      onPointerMove={(event) => {
        const drag = dragStateRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
          return;
        }
        const rawDelta = event.clientX - drag.startX;
        if (!drag.dragging) {
          if (Math.abs(rawDelta) < DRAG_THRESHOLD_PX) {
            return;
          }
          drag.dragging = true;
          setIsDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        const nextOffset = rawDelta < 0 ? rubberbandLeft(rawDelta) : rawDelta;
        setDragOffset(nextOffset);
      }}
      onPointerUp={(event) => {
        const drag = dragStateRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
          return;
        }
        dragStateRef.current = null;
        if (!drag.dragging) {
          return;
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        const delta = event.clientX - drag.startX;
        const elapsed = Math.max(1, performance.now() - drag.startTime);
        const velocity = delta / elapsed;
        setIsDragging(false);

        if (delta > DISMISS_DISTANCE_PX || velocity > DISMISS_VELOCITY_PX_MS) {
          onDismiss(toast.id);
          return;
        }
        setDragOffset(0);
      }}
      onPointerCancel={(event) => {
        const drag = dragStateRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
          return;
        }
        dragStateRef.current = null;
        setIsDragging(false);
        setDragOffset(0);
      }}
      className="surface-float-up surface-elevated-glass pointer-events-auto flex items-start justify-between gap-3 rounded-[8px] border border-white/[0.1] px-3.5 py-3 text-[#EDEDEF] select-none cursor-grab active:cursor-grabbing"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {/* As tall as one line of text, so the dot sits on the first line. */}
        <div className="flex h-5 shrink-0 items-center">
          <StatusDot state={dotState} pulse={dotState === 'DOWN'} />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-[12.5px] leading-5 text-[#EDEDEF] [overflow-wrap:anywhere]">
            {toast.message}
          </p>
          {toast.monitorKey !== undefined ? (
            <button
              type="button"
              onClick={() => {
                if (toast.monitorKey) {
                  onInspect(toast.monitorKey, toast.id);
                } else {
                  onDismiss(toast.id);
                }
              }}
              className="pressable inline-flex items-center gap-1 rounded-[4px] border border-white/[0.1] bg-[#0B0C0E] px-2 py-0.5 text-[11.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <span>Inspect endpoint</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="pressable inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#7A8089] hover:bg-white/[0.06] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const { toasts, dismissToast, setSelectedMonitorKey } = useMonitorStore();
  const navigate = useNavigate();
  const [isHovered, setIsHovered] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );

  useEffect(() => {
    const handleVisibility = () => {
      setIsTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Notifications"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsHovered(true)}
      onBlur={() => setIsHovered(false)}
      className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-[calc(100%-2.5rem)] max-w-[360px] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          isStackPaused={isHovered || isTabHidden}
          onDismiss={dismissToast}
          onInspect={(monitorKey, toastId) => {
            setSelectedMonitorKey(monitorKey);
            navigate('/monitors');
            dismissToast(toastId);
          }}
        />
      ))}
    </section>
  );
}
