// Renders an accessible segmented control with a sliding active indicator pill.
import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

export type SegmentedOption<T extends string = string> = {
  readonly value: T;
  readonly label: ReactNode;
  readonly count?: number;
  readonly title?: string;
  readonly ariaLabel?: string;
};

const SIZE_CLASSES = {
  xs: {
    container: 'h-5.5 rounded-[4px] p-0.5 text-[10.5px]',
    pill: 'rounded-[3px]',
    button: 'rounded-[3px] px-1.5',
  },
  sm: {
    container: 'h-7 rounded-[5px] p-0.5 text-[11.5px]',
    pill: 'rounded-[3px]',
    button: 'rounded-[3px] px-2',
  },
  md: {
    container: 'h-8 rounded-[5px] p-0.5 text-[12px]',
    pill: 'rounded-[4px]',
    button: 'rounded-[4px] px-2.5',
  },
} as const;

export function SegmentedControl<T extends string = string>(props: {
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly ariaLabel: string;
  readonly size?: keyof typeof SIZE_CLASSES;
  readonly fullWidth?: boolean;
  readonly className?: string;
}) {
  const sizeKey = props.size ?? 'sm';
  const classes = SIZE_CLASSES[sizeKey];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [pillStyle, setPillStyle] = useState<{
    readonly left: number;
    readonly width: number;
    readonly animate: boolean;
  } | null>(null);

  const measureActive = useCallback(
    (animate: boolean) => {
      const activeButton = buttonRefs.current.get(props.value);
      if (!activeButton) {
        return;
      }
      setPillStyle({
        left: activeButton.offsetLeft,
        width: activeButton.offsetWidth,
        animate,
      });
    },
    [props.value],
  );

  useLayoutEffect(() => {
    measureActive(hasMeasuredRef.current);
    hasMeasuredRef.current = true;
  }, [measureActive]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => measureActive(false));
    observer.observe(container);
    return () => observer.disconnect();
  }, [measureActive]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={props.ariaLabel}
      className={`relative inline-flex items-center border border-white/[0.08] bg-[#08090A] ${classes.container} ${
        props.fullWidth ? 'w-full' : ''
      } ${props.className ?? ''}`}
    >
      {pillStyle !== null ? (
        <span
          aria-hidden="true"
          style={{
            width: `${pillStyle.width}px`,
            transform: `translateX(${pillStyle.left - 2}px)`,
            transition: pillStyle.animate
              ? 'transform 180ms var(--ease-out), width 180ms var(--ease-out)'
              : 'none',
          }}
          className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 bg-[#1D1F24] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] ${classes.pill}`}
        />
      ) : null}

      {props.options.map((opt) => {
        const isSelected = opt.value === props.value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) {
                buttonRefs.current.set(opt.value, el);
              } else {
                buttonRefs.current.delete(opt.value);
              }
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-label={opt.ariaLabel}
            title={opt.title}
            onClick={() => props.onChange(opt.value)}
            className={`pressable relative z-10 inline-flex h-full items-center justify-center gap-1.5 font-medium focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${classes.button} ${
              props.fullWidth ? 'flex-1' : ''
            } ${
              isSelected
                ? 'text-[#EDEDEF]'
                : 'text-[#8A8F98] hover:text-[#EDEDEF]'
            }`}
          >
            {opt.label}
            {opt.count !== undefined ? (
              <span className="font-mono-tabular text-[11.5px] text-[#7A8089]">
                {opt.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
