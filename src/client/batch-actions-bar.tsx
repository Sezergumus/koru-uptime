// Renders a floating bottom-center batch action bar centered within the monitor workspace column.
import { Activity, Pause, Play, RotateCcw, X } from 'lucide-react';
import { useMonitorStore } from './monitor-store.tsx';

export function BatchActionsBar(props: {
  readonly onCompare?: (keys: [string, string]) => void;
}) {
  const {
    selectedMonitorKeys,
    clearMonitorSelection,
    runBatchChecks,
    toggleBatchPause,
  } = useMonitorStore();

  const count = selectedMonitorKeys.size;
  if (count === 0) {
    return null;
  }

  const selectedArray = Array.from(selectedMonitorKeys);

  return (
    <div className="surface-float-up surface-elevated-glass absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-[8px] border border-white/[0.12] px-4 py-2.5 max-sm:w-[calc(100%-2rem)] max-sm:flex-wrap max-sm:justify-between">
      <div className="flex items-center gap-2 border-r border-white/[0.08] pr-3 text-[13px] max-sm:border-r-0 max-sm:pr-0">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/[0.1] font-mono-tabular text-[11px] font-semibold text-[#EDEDEF]">
          {count}
        </span>
        <span className="whitespace-nowrap font-medium text-[#EDEDEF]">
          {count === 1 ? 'monitor' : 'monitors'} selected
        </span>
      </div>

      <div className="flex items-center gap-1.5 max-sm:order-last max-sm:w-full max-sm:flex-wrap">
        <button
          type="button"
          onClick={() => runBatchChecks(selectedArray)}
          className="btn-tactile inline-flex h-7.5 items-center gap-1.5 whitespace-nowrap rounded-[5px] border border-white/[0.1] bg-[#0B0C0E] px-3 text-[12.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
        >
          <Play className="h-3 w-3 text-[#EDEDEF]" />
          <span>Run checks</span>
        </button>

        {count === 2 && props.onCompare !== undefined ? (
          <button
            type="button"
            onClick={() => {
              if (selectedArray[0] && selectedArray[1]) {
                props.onCompare?.([selectedArray[0], selectedArray[1]]);
              }
            }}
            className="btn-tactile inline-flex h-7.5 items-center gap-1.5 whitespace-nowrap rounded-[5px] bg-[#EDEDEF] px-3 text-[12.5px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
          >
            <Activity className="h-3 w-3" />
            <span>Compare (2)</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => toggleBatchPause(selectedArray, true)}
          className="pressable inline-flex h-7.5 items-center gap-1.5 whitespace-nowrap rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-2.5 text-[12.5px] text-[#8A8F98] hover:bg-white/[0.04] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
        >
          <Pause className="h-3 w-3" />
          <span>Pause</span>
        </button>

        <button
          type="button"
          onClick={() => toggleBatchPause(selectedArray, false)}
          className="pressable inline-flex h-7.5 items-center gap-1.5 whitespace-nowrap rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-2.5 text-[12.5px] text-[#8A8F98] hover:bg-white/[0.04] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Resume</span>
        </button>
      </div>

      <button
        type="button"
        onClick={clearMonitorSelection}
        title="Clear selection (Esc)"
        aria-label="Clear selection"
        className="pressable ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-[#8A8F98] hover:bg-white/[0.06] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
