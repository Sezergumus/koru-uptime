// Renders a viewport-clamped, origin-aware floating context menu triggered by right-clicking rows or headers.
import { useEffect, useRef } from 'react';

export type ContextMenuAction = {
  readonly kind?: 'action';
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
  readonly badge?: string;
  readonly icon?: React.ComponentType<{ className?: string }>;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
};

export type ContextMenuDivider = {
  readonly kind: 'divider';
  readonly id: string;
};

export type ContextMenuEntry = ContextMenuAction | ContextMenuDivider;

export type ContextMenuState = {
  readonly x: number;
  readonly y: number;
  readonly title?: string;
  readonly items: readonly ContextMenuEntry[];
};

export function ContextMenuOverlay(props: {
  readonly menu: ContextMenuState | null;
  readonly onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (!props.menu) {
      return;
    }

    const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    window.requestAnimationFrame(() => firstEnabled?.focus());

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
            'button[role="menuitem"]:not(:disabled)',
          ) ?? [],
        );
        if (items.length === 0) {
          return;
        }
        event.preventDefault();
        const activeIdx = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          activeIdx < 0 ? 0 : (activeIdx + delta + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };
    const handleDismiss = () => onCloseRef.current();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);

    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
    };
  }, [props.menu]);

  if (!props.menu) {
    return null;
  }

  const menuWidth = 248;
  const estimatedHeight = props.menu.items.length * 32 + 36;
  const maxX =
    typeof window !== 'undefined' ? window.innerWidth - menuWidth - 12 : 800;
  const maxY =
    typeof window !== 'undefined'
      ? window.innerHeight - estimatedHeight - 12
      : 600;

  const clampedX = Math.max(12, Math.min(props.menu.x, maxX));
  const clampedY = Math.max(12, Math.min(props.menu.y, maxY));
  const originX = clampedX < props.menu.x ? 'right' : 'left';
  const originY = clampedY < props.menu.y ? 'bottom' : 'top';

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={props.menu.title ?? 'Context menu'}
      style={{
        left: `${clampedX}px`,
        top: `${clampedY}px`,
        transformOrigin: `${originY} ${originX}`,
      }}
      className="surface-popover surface-elevated-glass fixed z-50 w-[248px] overflow-hidden rounded-[7px] border border-white/[0.1] p-1 text-[#EDEDEF]"
    >
      {props.menu.title ? (
        <div className="truncate border-b border-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-[#7A8089]">
          {props.menu.title}
        </div>
      ) : null}

      <div className="py-0.5 space-y-0.5">
        {props.menu.items.map((item) => {
          if (item.kind === 'divider') {
            return (
              <div
                key={item.id}
                className="my-1 border-t border-white/[0.06]"
              />
            );
          }

          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                if (!item.disabled) {
                  item.onSelect();
                  props.onClose();
                }
              }}
              className={`pressable flex h-7.5 w-full items-center justify-between gap-2 rounded-[4px] px-2.5 text-left text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                item.disabled
                  ? 'cursor-not-allowed text-[#7A8089] opacity-55'
                  : item.danger
                    ? 'text-[#EF4444] hover:bg-[#EF4444]/12 focus-visible:bg-[#EF4444]/12'
                    : 'text-[#EDEDEF] hover:bg-white/[0.07] focus-visible:bg-white/[0.07]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {Icon ? (
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      item.danger ? 'text-[#EF4444]' : 'text-[#8A8F98]'
                    }`}
                  />
                ) : null}
                <span className="truncate">{item.label}</span>
              </span>

              {item.badge ? (
                <span className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#7A8089]">
                  {item.badge}
                </span>
              ) : item.shortcut ? (
                <kbd className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#8A8F98]">
                  {item.shortcut}
                </kbd>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
