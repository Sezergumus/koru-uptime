// Shows one past day in the Koru header: what happened, who was affected, and the way back to now.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DAY_SECONDS } from './daily-health.ts';
import {
  type AffectedMonitor,
  KORU_DAYS,
  type KoruState,
} from './koru-history.ts';
import { StatusDot } from './status-dot.tsx';

const MAX_LISTED = 4;

const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const formatDay = (day: number) => DAY_FORMAT.format(day * 1000);

function headlineFor(
  affected: readonly AffectedMonitor[],
  state: KoruState,
): string {
  const lead = affected[0];
  if (!lead) {
    return state === 'up'
      ? 'All\u00a0clear'
      : state === 'maintenance'
        ? 'In\u00a0maintenance'
        : 'No\u00a0data';
  }
  const group = affected.filter((m) => m.state === lead.state);
  const verb = lead.state === 'DOWN' ? 'went\u00a0down' : 'degraded';
  return group.length === 1
    ? `${lead.name.replace(/\s*\([^)]*\)$/, '')} ${verb}`
    : `${group.length} monitors ${verb}`;
}

const STEP_BUTTON =
  'pressable inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-white/20 text-[#EDEDEF] hover:border-white/40 disabled:opacity-35 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60';

export function PastDay(props: {
  readonly day: number;
  readonly today: number;
  readonly state: KoruState;
  readonly affected: readonly AffectedMonitor[];
  readonly onSelectDay: (day: number | null) => void;
  readonly onInspect?: (key: string) => void;
}) {
  const { affected, day, today } = props;
  const listed = affected.slice(0, MAX_LISTED);
  const isFirst = day <= today - (KORU_DAYS - 1) * DAY_SECONDS;
  return (
    <div aria-live="polite">
      <p className="past-day-date">{formatDay(day)}</p>
      <h1>{headlineFor(affected, props.state)}</h1>
      {listed.length > 0 ? (
        <ul className="past-day-list">
          {listed.map((m) => {
            const content = (
              <>
                <StatusDot state={m.state} />
                <span className="min-w-0 truncate">{m.name}</span>
                <span className="ml-auto shrink-0 pl-4 text-[#8A8F98] tabular-nums">
                  {m.detail ?? m.state.toLowerCase()}
                </span>
              </>
            );
            return (
              <li key={m.key}>
                {props.onInspect ? (
                  <button
                    type="button"
                    className="overview-event"
                    onClick={() => props.onInspect?.(m.key)}
                  >
                    {content}
                  </button>
                ) : (
                  <span className="overview-event">{content}</span>
                )}
              </li>
            );
          })}
          {affected.length > MAX_LISTED ? (
            <li className="px-1 pt-2 text-[#8A8F98]">
              {affected.length - MAX_LISTED} more
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="mt-6 flex items-center gap-2">
        <button
          type="button"
          onClick={() => props.onSelectDay(null)}
          className="btn-tactile h-9 rounded-[6px] bg-[#EDEDEF] px-3.5 text-[13px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
        >
          Back to now
        </button>
        <button
          type="button"
          aria-label="Previous day"
          disabled={isFirst}
          onClick={() => props.onSelectDay(day - DAY_SECONDS)}
          className={STEP_BUTTON}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Next day"
          onClick={() =>
            props.onSelectDay(
              day + DAY_SECONDS >= today ? null : day + DAY_SECONDS,
            )
          }
          className={STEP_BUTTON}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
