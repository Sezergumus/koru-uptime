// Renders the Overview home page: current state, issues, project health, and recent activity.
import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { startOfUtcDay } from './daily-health.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { NotificationReminder } from './notification-reminder.tsx';
import { OverviewActivity } from './overview-activity.tsx';
import { OverviewHero } from './overview-hero.tsx';
import { OverviewIssues } from './overview-issues.tsx';
import { OverviewProjects } from './overview-projects.tsx';
import { WallDisplay } from './wall-display.tsx';

export function OverviewPage() {
  const {
    monitors,
    incidents,
    nowEpoch,
    runCheckNow,
    openEditMonitorForm,
    connectionLost,
    setSelectedMonitorKey,
    setSelectedProjectFilter,
  } = useMonitorStore();
  const navigate = useNavigate();
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<ReadonlySet<string> | null>(null);
  const location = useLocation();
  // Kept in history state, so a reloaded wall screen comes back as a wall screen.
  const isWall = (location.state as { wall?: boolean } | null)?.wall === true;
  const openWall = () => navigate('/', { state: { wall: true } });
  const closeWall = () => navigate('/', { replace: true });

  const pointAt = useCallback(
    (keys: readonly string[] | null) => setHighlight(keys && new Set(keys)),
    [],
  );
  const today = startOfUtcDay(nowEpoch);
  // The lists follow the koru a moment later, so dragging never waits for them.
  const shownDay = useDeferredValue(selectedDay);

  const showDay = useCallback(
    (day: number) => {
      setSelectedDay(day === today ? null : day);
      document.querySelector('.overview-hero')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
      });
    },
    [today],
  );

  const openProject = useCallback(
    (project: string | null) => {
      setSelectedProjectFilter(project);
      navigate('/monitors');
    },
    [navigate, setSelectedProjectFilter],
  );
  const showAll = useCallback(() => openProject(null), [openProject]);
  const inspect = useCallback(
    (key: string) => {
      setSelectedMonitorKey(key);
      openProject(null);
    },
    [openProject, setSelectedMonitorKey],
  );

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.key.toLowerCase() !== 'f' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target?.closest('input, textarea, select, [role="dialog"]') ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      event.preventDefault();
      navigate('/', { state: isWall ? null : { wall: true }, replace: isWall });
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isWall, navigate]);

  const hero = (
    <OverviewHero
      monitors={monitors}
      nowEpoch={nowEpoch}
      selectedDay={selectedDay}
      onSelectDay={setSelectedDay}
      highlight={highlight}
      connectionLost={connectionLost}
      isWall={isWall}
      onOpenWall={openWall}
      onInspect={inspect}
      onEdit={openEditMonitorForm}
      onRunCheck={runCheckNow}
      onShowIssues={() =>
        document
          .getElementById('needs-attention')
          ?.scrollIntoView({ block: 'start' })
      }
    />
  );

  if (isWall) {
    return <WallDisplay onClose={closeWall}>{hero}</WallDisplay>;
  }

  return (
    <div className="monitor-pane min-w-0 flex-1 overflow-y-auto">
      {hero}

      {monitors.length === 0 ? null : (
        <div className="overview-body">
          <NotificationReminder />
          <OverviewIssues
            monitors={monitors}
            incidents={incidents}
            nowEpoch={nowEpoch}
            onInspect={inspect}
            onPoint={pointAt}
            onShowAll={showAll}
          />
          <div className="overview-columns">
            <div className="space-y-8">
              <OverviewProjects
                monitors={monitors}
                today={today}
                selectedDay={shownDay}
                onSelectDay={showDay}
                onOpen={openProject}
                onPoint={pointAt}
              />
            </div>

            <div className="space-y-8">
              <section aria-label="Recent activity">
                <div className="overview-section-title">
                  <h2>Recent activity</h2>
                  <button
                    type="button"
                    onClick={() => navigate('/incidents')}
                    className="pressable rounded-[4px] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                  >
                    All incidents
                  </button>
                </div>
                <OverviewActivity
                  incidents={incidents}
                  monitors={monitors}
                  nowEpoch={nowEpoch}
                  onInspect={inspect}
                  onPoint={pointAt}
                />
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
