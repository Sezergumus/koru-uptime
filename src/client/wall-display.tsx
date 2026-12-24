// Shows the Koru header alone on the full screen, for an office display.
import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const IDLE_MS = 3000;

export function WallDisplay(props: {
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  const [isIdle, setIdle] = useState(false);

  useEffect(() => {
    let active = true;
    let wasFullscreen = document.fullscreenElement !== null;
    let lock: WakeLockSentinel | undefined;
    // Browsers may refuse either request; the display still covers the window.
    const keepAwake = async () => {
      try {
        const next = await navigator.wakeLock?.request('screen');
        if (active) lock = next;
        else await next?.release();
      } catch {}
    };
    void document.documentElement
      .requestFullscreen?.()
      .then(() => {
        // The display may have closed while the browser was still switching.
        if (!document.querySelector('.koru-wall')) {
          void document.exitFullscreen().catch(() => undefined);
        }
      })
      .catch(() => undefined);
    void keepAwake();

    const onFullscreen = () => {
      if (document.fullscreenElement) wasFullscreen = true;
      else if (wasFullscreen) closeRef.current();
    };
    const onVisible = () => {
      if (!document.hidden) void keepAwake();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) closeRef.current();
    };
    let timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    const onMove = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointermove', onMove);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointermove', onMove);
      void lock?.release().catch(() => undefined);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  return createPortal(
    <div className="koru-wall monitor-pane" data-idle={isIdle || undefined}>
      {props.children}
      <button
        type="button"
        aria-label="Close wall display"
        title="Close (Esc)"
        onClick={props.onClose}
        className="koru-wall-button pressable"
      >
        <X className="h-4 w-4" />
      </button>
    </div>,
    document.body,
  );
}
