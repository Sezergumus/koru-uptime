// Renders the keyboard shortcut cheat sheet modal triggered by pressing '?'.
import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useMonitorStore } from './monitor-store.tsx';

const SHORTCUT_GROUPS = [
  {
    title: 'Navigation & Global',
    items: [
      { keys: '⌘K / Ctrl+K', label: 'Open command palette' },
      { keys: 'G then O', label: 'Go to Overview' },
      { keys: 'F', label: 'Wall display on Overview' },
      { keys: 'G then M', label: 'Go to Monitors' },
      { keys: 'G then I', label: 'Go to Incidents' },
      { keys: 'G then S', label: 'Go to Settings & Engine' },
      { keys: 'G then P', label: 'Go to Public /status page' },
      { keys: '/', label: 'Focus monitor filter search' },
      { keys: '?', label: 'Show keyboard shortcut cheat sheet' },
    ],
  },
  {
    title: 'Monitor List & Inspector',
    items: [
      { keys: 'J / ↓', label: 'Select next monitor row' },
      { keys: 'K / ↑', label: 'Select previous monitor row' },
      { keys: 'Esc', label: 'Clear selection or close inspector' },
      { keys: 'N', label: 'Create new monitor' },
      { keys: 'R', label: 'Run immediate probe on selected monitor' },
      { keys: 'P', label: 'Pause or resume selected UI monitor' },
      { keys: 'E', label: 'Edit selected UI monitor' },
    ],
  },
  {
    title: 'Smart Tokens & Power Features',
    items: [
      { keys: 'is:down / is:issues', label: 'Filter by health status' },
      { keys: 'type:http / ssl / cron', label: 'Filter by monitor protocol' },
      { keys: 'project:<name>', label: 'Filter by project group' },
      { keys: 'Ctrl+Click', label: 'Toggle monitor in multi-selection' },
      { keys: 'Shift+Click', label: 'Range-select monitors in list' },
      { keys: 'Select 2 items', label: 'Compare two monitors side-by-side' },
    ],
  },
] as const;

export function ShortcutsDialog() {
  const { isShortcutsOpen, setShortcutsOpen } = useMonitorStore();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isShortcutsOpen) {
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => closeButtonRef.current?.focus());

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      previousFocusRef.current?.focus();
    };
  }, [isShortcutsOpen, setShortcutsOpen]);

  if (!isShortcutsOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close keyboard shortcuts"
        onClick={() => setShortcutsOpen(false)}
        className="surface-backdrop fixed inset-0 bg-black/65 backdrop-blur-[1px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="surface-popover surface-elevated-glass relative z-10 flex max-h-full w-full max-w-[480px] flex-col rounded-[6px] border border-white/[0.1] p-4 text-[#EDEDEF]"
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <h2 className="text-[13.5px] font-semibold">Keyboard Shortcuts</h2>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close keyboard shortcuts"
            onClick={() => setShortcutsOpen(false)}
            className="pressable inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 min-h-0 space-y-4 overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#8A8F98]">
                {group.title}
              </div>
              <div className="divide-y divide-white/[0.06] rounded-[4px] border border-white/[0.06] bg-[#08090A]">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 px-3 py-1.5 text-[12px]"
                  >
                    <span className="text-[#EDEDEF]">{item.label}</span>
                    <kbd className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
