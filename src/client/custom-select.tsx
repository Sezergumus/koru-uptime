// Renders a custom keyboard-accessible dropdown menu replacing native browser select elements.
import { Check, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type SelectOption<T extends string = string> = {
  readonly value: T;
  readonly label: string;
  readonly badge?: string;
  readonly description?: string;
};

export function CustomSelect<T extends string = string>(props: {
  readonly value: T;
  readonly options: readonly SelectOption<T>[];
  readonly onChange: (value: T) => void;
  readonly ariaLabel?: string;
  readonly placeholder?: string;
  readonly allowCustomValue?: boolean;
  readonly customPlaceholder?: string;
  readonly size?: 'sm' | 'md';
  readonly mono?: boolean;
  readonly className?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [opensLeft, setOpensLeft] = useState(false);

  // The list can be wider than its button, so near the right edge it grows to the left.
  // A dialog may still be sliding in, so the button is measured against it.
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!isOpen || !trigger || !popupRef.current) return;
    const area = trigger.closest('[role="dialog"]') ?? document.body;
    setOpensLeft(
      trigger.getBoundingClientRect().left + popupRef.current.offsetWidth >
        area.getBoundingClientRect().right - 8,
    );
  }, [isOpen]);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedOption = props.options.find((opt) => opt.value === props.value);
  const displayLabel =
    selectedOption?.label ?? (props.value || props.placeholder || 'Select...');

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const selectedIdx = props.options.findIndex(
      (opt) => opt.value === props.value,
    );
    const initialIdx = Math.max(selectedIdx, 0);
    setHighlightedIndex(initialIdx);
    window.requestAnimationFrame(() => {
      optionRefs.current[initialIdx]?.focus();
    });

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    // Capture phase stops Esc from propagating to parent modal/drawer listeners.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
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
  }, [isOpen, props.options, props.value]);

  const heightClass =
    props.size === 'sm'
      ? 'h-7 text-[12px] rounded-[5px] px-2.5'
      : 'h-9 text-[13px] rounded-[6px] px-3';

  const handleCommitCustom = () => {
    const trimmed = customInput.trim();
    if (!trimmed) {
      return;
    }
    props.onChange(trimmed as T);
    setCustomInput('');
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const moveHighlight = (nextIndex: number) => {
    if (props.options.length === 0) {
      return;
    }
    const clamped = (nextIndex + props.options.length) % props.options.length;
    setHighlightedIndex(clamped);
    optionRefs.current[clamped]?.focus();
  };

  return (
    <div
      ref={containerRef}
      className={`relative ${props.className ?? 'w-full'}`}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={props.ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIsOpen(true);
          }
        }}
        className={`pressable flex w-full items-center justify-between gap-2 border border-white/[0.08] bg-[#08090A] text-left text-[#EDEDEF] hover:border-white/[0.16] focus:border-white/25 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${heightClass} ${
          props.mono ? 'font-mono-tabular' : ''
        }`}
      >
        <span className="truncate">{displayLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#7A8089] transition-transform duration-150 ease-[var(--ease-out)] ${
            isOpen ? 'rotate-180 text-[#EDEDEF]' : ''
          }`}
        />
      </button>

      {isOpen ? (
        <div
          ref={popupRef}
          role="listbox"
          aria-label={props.ariaLabel}
          onKeyDown={(e) => {
            if (e.target instanceof HTMLInputElement) {
              return;
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              moveHighlight(highlightedIndex + 1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              moveHighlight(highlightedIndex - 1);
            } else if (e.key === 'Home') {
              e.preventDefault();
              moveHighlight(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              moveHighlight(props.options.length - 1);
            }
          }}
          className={`surface-popover surface-elevated-glass absolute z-50 mt-1.5 min-w-full w-max max-w-[min(320px,calc(100vw-2.5rem))] overflow-hidden rounded-[6px] border border-white/[0.1] p-1 ${
            opensLeft ? 'right-0 origin-top-right' : 'left-0 origin-top-left'
          }`}
        >
          <div className="max-h-[240px] overflow-y-auto space-y-0.5">
            {props.options.map((opt, idx) => {
              const isSelected = opt.value === props.value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => {
                    props.onChange(opt.value);
                    setIsOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] transition-colors duration-150 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                    isSelected
                      ? 'bg-white/[0.08] font-medium text-[#EDEDEF]'
                      : isHighlighted
                        ? 'bg-white/[0.05] text-[#EDEDEF]'
                        : 'text-[#8A8F98] hover:bg-white/[0.05] hover:text-[#EDEDEF]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`truncate ${
                          props.mono ? 'font-mono-tabular' : ''
                        }`}
                      >
                        {opt.label}
                      </span>
                      {opt.badge ? (
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.2 font-mono-tabular text-[10.5px] text-[#7A8089]">
                          {opt.badge}
                        </span>
                      ) : null}
                    </div>
                    {opt.description ? (
                      <div className="truncate text-[11px] text-[#7A8089]">
                        {opt.description}
                      </div>
                    ) : null}
                  </div>
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isSelected ? 'text-[#EDEDEF] opacity-100' : 'opacity-0'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {props.allowCustomValue ? (
            <div className="mt-1 border-t border-white/[0.07] pt-1.5 px-1 pb-0.5">
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCommitCustom();
                    }
                  }}
                  placeholder={props.customPlaceholder ?? 'New value...'}
                  className="h-7 flex-1 rounded-[4px] border border-white/[0.08] bg-[#08090A] px-2 text-[12px] text-[#EDEDEF] placeholder:text-[#7A8089] focus:border-white/25 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCommitCustom}
                  title="Use custom value"
                  aria-label="Use custom value"
                  className="pressable inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-[#08090A] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
