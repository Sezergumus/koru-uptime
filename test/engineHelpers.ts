// Combines owned temporary storage and a fake clock with deterministic engine cleanup.
import type { TestContext } from 'node:test';
import {
  type EngineOptions,
  type EngineStorage,
  MonitoringEngine,
} from '../src/core/engine.ts';
import { FakeRuntime } from './fakeRuntime.ts';
import { monitorInput, temporaryStorage } from './storageHelpers.ts';

export function fastMonitor(key = 'api') {
  return {
    ...monitorInput(key),
    intervalSeconds: 1,
    config: {
      type: 'HTTP' as const,
      url: `http://127.0.0.1:8080/${key}`,
      timeoutMs: 100,
    },
  };
}

export function engineFixture(
  t: TestContext,
  options: EngineOptions = {},
  overrides: Partial<EngineStorage> = {},
) {
  const fixture = temporaryStorage(t);
  const db = fixture.open();
  const clock = new FakeRuntime();
  const storage: EngineStorage = {
    assertOwned: db.assertOwned.bind(db),
    listMonitors: db.listMonitors.bind(db),
    getMonitor: db.getMonitor.bind(db),
    getState: db.getState.bind(db),
    resetForRestart: db.resetForRestart.bind(db),
    appendChecks: db.appendChecks.bind(db),
    commitTransition: db.commitTransition.bind(db),
    runMaintenance: db.runMaintenance.bind(db),
    finishObservation: db.finishObservation.bind(db),
    close: db.close.bind(db),
    ...overrides,
  };
  const engine = new MonitoringEngine(storage, {
    initialSpreadMs: 0,
    jitter: 0,
    random: () => 0.5,
    ...options,
    runtime: clock,
  });
  fixture.cleanup(async () => {
    const stopped = engine.shutdown();
    void stopped.catch(() => undefined);
    await clock.advance(5000);
    await stopped.catch((error: unknown) => {
      if (!engine.failure) throw error;
    });
  });
  return { ...fixture, db, clock, engine };
}
