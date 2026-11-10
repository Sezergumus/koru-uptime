// Renders a floating bottom-center batch action bar when multiple monitors are selected.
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
    <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-[8px] border border-white/[0.12] bg-[#141518]/95 px-4 py-2.5 shadow-[0_16px_36px_rgba(0,0,0,0.7)] backdrop-blur-md">
      <div className="flex items-center gap-2 border-r border-white/[0.08] pr-3 text-[13px]">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/[0.1] font-mono-tabular text-[11px] font-semibold text-[#EDEDEF]">
          {count}
        </span>
        <span className="font-medium text-[#EDEDEF]">
          {count === 1 ? 'monitor' : 'monitors'} selected
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => runBatchChecks(selectedArray)}
          className="btn-tactile inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-white/[0.1] bg-[#0B0C0E] px-3 text-[12.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2]"
        >
          <Play className="h-3 w-3 text-emerald-400" />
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
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-cyan-500/20 bg-cyan-500/10 px-3 text-[12.5px] font-medium text-cyan-400 hover:bg-cyan-500/20"
          >
            <Activity className="h-3 w-3" />
            <span>Compare (2)</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => toggleBatchPause(selectedArray, true)}
          className="inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-2.5 text-[12.5px] text-[#8A8F98] hover:bg-white/[0.04] hover:text-[#EDEDEF]"
        >
          <Pause className="h-3 w-3" />
          <span>Pause</span>
        </button>

        <button
          type="button"
          onClick={() => toggleBatchPause(selectedArray, false)}
          className="inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-2.5 text-[12.5px] text-[#8A8F98] hover:bg-white/[0.04] hover:text-[#EDEDEF]"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Resume</span>
        </button>
      </div>

      <button
        type="button"
        onClick={clearMonitorSelection}
        title="Clear selection (Esc)"
        className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-[#8A8F98] hover:bg-white/[0.06] hover:text-[#EDEDEF]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
