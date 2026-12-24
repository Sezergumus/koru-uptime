// Renders the Display popover that groups density, grouping, and sorting controls behind one trigger.
import { SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

export function DisplayMenu(props: {
  readonly isCustomized: boolean;
  readonly onReset: () => void;
  readonly children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    // Capture runs before page-level shortcuts, so Esc closes only this menu.
    // An open nested select handles its own Esc first.
    const handleKeyDown = (event: KeyboardEvent) => {
      const hasOpenSelect =
        containerRef.current?.querySelector('[role="listbox"]') != null;
      if (event.key === 'Escape' && !hasOpenSelect) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`pressable inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-white/[0.08] px-2.5 text-[12px] font-medium focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
          isOpen
            ? 'bg-[#1A1C20] text-[#EDEDEF]'
            : 'text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        <span className="max-[359px]:sr-only">Display</span>
        {props.isCustomized ? (
          <span
            title="Display options changed"
            className="h-1.5 w-1.5 rounded-full bg-[#EDEDEF]"
          />
        ) : null}
      </button>

      {isOpen ? (
        <div
          role="dialog"
          aria-label="Display options"
          className="surface-popover surface-elevated-glass absolute right-0 z-40 mt-1.5 w-[280px] origin-top-right space-y-2 rounded-[8px] border border-white/[0.1] p-3"
        >
          {props.children}
          {props.isCustomized ? (
            <div className="border-t border-white/[0.06] pt-2 text-right">
              <button
                type="button"
                onClick={props.onReset}
                className="pressable rounded-[4px] px-1.5 py-0.5 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
              >
                Reset to default
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DisplayMenuField(props: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12px] text-[#8A8F98]">{props.label}</span>
      {props.children}
    </div>
  );
}
