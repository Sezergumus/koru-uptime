// Renders a custom keyboard-accessible dropdown menu replacing native browser select elements.
import { Check, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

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
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = props.options.find((opt) => opt.value === props.value);
  const displayLabel =
    selectedOption?.label ?? (props.value || props.placeholder || 'Select...');

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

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
  };

  return (
    <div
      ref={containerRef}
      className={`relative ${props.className ?? 'w-full'}`}
    >
      <button
        type="button"
        aria-label={props.ariaLabel}
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 border border-white/[0.08] bg-[#08090A] text-left text-[#EDEDEF] transition-colors hover:border-white/[0.16] focus:border-white/25 focus:outline-none ${heightClass} ${
          props.mono ? 'font-mono-tabular' : ''
        }`}
      >
        <span className="truncate">{displayLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#62666D] transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[#EDEDEF]' : ''
          }`}
        />
      </button>

      {isOpen ? (
        <div className="absolute left-0 z-50 mt-1.5 min-w-full w-max max-w-[320px] overflow-hidden rounded-[6px] border border-white/[0.1] bg-[#141518] p-1 shadow-[0_14px_34px_rgba(0,0,0,0.65)]">
          <div className="max-h-[240px] overflow-y-auto space-y-0.5">
            {props.options.map((opt) => {
              const isSelected = opt.value === props.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    props.onChange(opt.value);
                    setIsOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    isSelected
                      ? 'bg-white/[0.08] font-medium text-[#EDEDEF]'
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
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.2 font-mono-tabular text-[10.5px] text-[#62666D]">
                          {opt.badge}
                        </span>
                      ) : null}
                    </div>
                    {opt.description ? (
                      <div className="truncate text-[11px] text-[#62666D]">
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
                  className="h-7 flex-1 rounded-[4px] border border-white/[0.08] bg-[#08090A] px-2 text-[12px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/25 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCommitCustom}
                  title="Use custom value"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-[#08090A] text-[#8A8F98] hover:text-[#EDEDEF]"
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
