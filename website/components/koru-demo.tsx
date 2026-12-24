// Shows the real Koru mark with sample data, which visitors can drag through time and break on purpose.
import { useEffect, useMemo, useRef, useState } from 'react';
import { startOfUtcDay } from '../../src/client/daily-health.ts';
import {
  affectedOn,
  KORU_DAYS,
  type KoruRow,
  stateOn,
} from '../../src/client/koru-history.ts';
import { KoruSpiral } from '../../src/client/koru-spiral.tsx';
import { buildSampleRows, DEMO_MONITOR } from '../sample-history.ts';
import { CheckFlow } from './check-flow.tsx';

const CHECK_EVERY_MS = 2_500;
const STEP_MS = 1_100;

// What the demo has reached. Moments that wait for the visitor have no follow-up.
type Moment =
  | 'calm'
  | 'failed-1'
  | 'failed-2'
  | 'failed-3'
  | 'down'
  | 'queued'
  | 'notified'
  | 'passed-1'
  | 'recovered';

const FOLLOW_UP: Partial<Record<Moment, readonly [Moment, number]>> = {
  'failed-1': ['failed-2', STEP_MS],
  'failed-2': ['failed-3', STEP_MS],
  'failed-3': ['down', 500],
  down: ['queued', 1_500],
  queued: ['notified', 700],
  'passed-1': ['recovered', STEP_MS],
};

const STEPS_REACHED: Record<Moment, number> = {
  calm: 0,
  'failed-1': 1,
  'failed-2': 1,
  'failed-3': 2,
  down: 3,
  queued: 4,
  notified: 5,
  'passed-1': 5,
  recovered: 5,
};

const STORY: Partial<Record<Moment, string>> = {
  'failed-1': `${DEMO_MONITOR} failed a check. Koru stays quiet.`,
  'failed-2': `${DEMO_MONITOR} failed again. Koru stays quiet.`,
  'failed-3': `${DEMO_MONITOR} failed three times in a row.`,
  down: `${DEMO_MONITOR} is down. An incident is open.`,
  queued: `${DEMO_MONITOR} is down. An incident is open.`,
  notified: `${DEMO_MONITOR} is down. You got one message.`,
  'passed-1': `${DEMO_MONITOR} answered. Koru checks once more.`,
  recovered: `${DEMO_MONITOR} is up again. The incident is closed.`,
};

const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

function describeDay(rows: readonly KoruRow[], day: number, today: number) {
  const affected = affectedOn(rows, day, today);
  const lead = affected[0];
  if (!lead) return 'all clear';
  const verb = lead.state === 'DOWN' ? 'went down' : 'degraded';
  return `${affected.map((m) => m.name).join(' and ')} ${verb}`;
}

export function KoruDemo() {
  const [today] = useState(() => startOfUtcDay(Date.now() / 1000));
  const [history, setHistory] = useState(() => buildSampleRows(0));
  const [moment, setMoment] = useState<Moment>('calm');
  const [day, setDay] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const isDown = ['down', 'queued', 'notified', 'passed-1'].includes(moment);
  const rows = useMemo(
    () =>
      isDown
        ? history.map((row) =>
            row.name === DEMO_MONITOR
              ? { ...row, cells: row.cells.with(KORU_DAYS - 1, 'DOWN') }
              : row,
          )
        : history,
    [history, isDown],
  );
  const state =
    day !== null ? stateOn(rows, day, today) : isDown ? 'down' : 'up';

  useEffect(() => {
    const next = FOLLOW_UP[moment];
    if (!next) return;
    const timer = window.setTimeout(() => setMoment(next[0]), next[1]);
    return () => window.clearTimeout(timer);
  }, [moment]);

  // One monitor finishes a check every few seconds, but only while the mark is on screen.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let timer = 0;
    let turn = 0;
    const check = () => {
      turn += 1;
      const now = Date.now();
      setHistory((all) =>
        all.map((row, index) =>
          index === (turn * 7) % all.length ? { ...row, checkedAt: now } : row,
        ),
      );
    };
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(timer);
      if (entry?.isIntersecting) {
        timer = window.setInterval(check, CHECK_EVERY_MS);
      }
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, []);

  const isWaiting = moment === 'notified';
  const isBusy = moment in FOLLOW_UP;
  const move = (next: Moment) => {
    setDay(null);
    setMoment(next);
  };

  return (
    <section id="how-it-works" className="koru-section">
      <div className="koru-demo" data-state={state} ref={stageRef}>
        <KoruSpiral
          rows={rows}
          state={state}
          today={today}
          selectedDay={day}
          onSelectDay={setDay}
        />
        <div className="koru-copy">
          <h2>See an outage&nbsp;happen.</h2>
          <p>
            Break a sample service and watch Koru confirm it, report it, and
            close it. Every line is a monitor, curling from 90 days ago to now.
          </p>
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              aria-disabled={isBusy}
              onClick={() => {
                if (!isBusy) move(isWaiting ? 'passed-1' : 'failed-1');
              }}
            >
              {isWaiting || moment === 'passed-1'
                ? 'Bring it back'
                : moment === 'recovered'
                  ? 'Break it again'
                  : 'Break something'}
            </button>
          </div>
        </div>
        <p className="koru-note" aria-live="polite">
          {day === null && STORY[moment] ? (
            <span>{STORY[moment]}</span>
          ) : day === null ? (
            <>
              Sample data. <span>Drag the koru to go back in time.</span>
            </>
          ) : (
            <>
              {DAY_FORMAT.format(day * 1000)}:{' '}
              <span>{describeDay(rows, day, today)}.</span>{' '}
              <button type="button" onClick={() => setDay(null)}>
                Back to now
              </button>
            </>
          )}
        </p>
      </div>
      <CheckFlow
        reached={STEPS_REACHED[moment]}
        isRecovered={moment === 'recovered'}
      />
    </section>
  );
}
