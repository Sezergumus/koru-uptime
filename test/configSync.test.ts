// Proves YAML sync is idempotent, ownership-aware, history-preserving, and atomic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/core/config.ts';
import { syncYamlMonitors } from '../src/core/configSync.ts';
import {
  confirmedDown,
  confirmedUp,
  down,
  monitorInput,
  temporaryStorage,
  up,
} from './storageHelpers.ts';

function monitorsFor(
  entries: { key: string; name?: string; port?: number; interval?: number }[],
) {
  const lines = entries
    .map(
      (entry) => `  - key: ${entry.key}
    name: ${entry.name ?? entry.key}
    type: TCP
    host: 127.0.0.1
    port: ${entry.port ?? 5432}
    interval_seconds: ${entry.interval ?? 60}`,
    )
    .join('\n');
  return parseConfig(`version: 1\nmonitors:\n${lines}\n`).monitors;
}

const at = () => Math.floor(Date.now() / 1000) - 1000;

test('first sync creates monitors and a repeat sync changes nothing', (t) => {
  const db = temporaryStorage(t).open();
  const desired = monitorsFor([{ key: 'a' }, { key: 'b' }]);
  const first = syncYamlMonitors(db, desired);
  assert.deepEqual(first.created, ['a', 'b']);
  const snapshot = JSON.stringify(db.listMonitors({ includeArchived: true }));
  const second = syncYamlMonitors(db, desired);
  assert.deepEqual(second, {
    created: [],
    updated: [],
    reactivated: [],
    archived: [],
    unchanged: 2,
  });
  assert.equal(
    JSON.stringify(db.listMonitors({ includeArchived: true })),
    snapshot,
  );
  assert.equal(db.getMonitor('a')?.source, 'yaml');
});

test('a monitoring change resets health and closes the incident while keeping history', (t) => {
  const db = temporaryStorage(t).open();
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  const now = at();
  db.commitTransition('a', down(now), confirmedDown(now - 2));
  const id = db.getMonitor('a')?.id;
  const result = syncYamlMonitors(db, monitorsFor([{ key: 'a', port: 6543 }]));
  assert.deepEqual(result.updated, ['a']);
  assert.equal(db.getMonitor('a')?.id, id);
  assert.equal(db.getState('a')?.health, 'UNKNOWN');
  assert.equal(db.getOpenIncident('a'), undefined);
  assert.equal(
    db.listIncidents('a')[0]?.resolutionReason,
    'configuration_changed',
  );
  assert.equal(db.listChecks('a').length, 1);
});

test('a name-only change keeps health and open incidents', (t) => {
  const db = temporaryStorage(t).open();
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  const now = at();
  db.commitTransition('a', down(now), confirmedDown(now - 2));
  const result = syncYamlMonitors(
    db,
    monitorsFor([{ key: 'a', name: 'Renamed' }]),
  );
  assert.deepEqual(result.updated, ['a']);
  assert.equal(db.getMonitor('a')?.name, 'Renamed');
  assert.equal(db.getState('a')?.health, 'DOWN');
  assert.ok(db.getOpenIncident('a'));
});

test('removed monitors are archived with history and returning keys reactivate as UNKNOWN', (t) => {
  const db = temporaryStorage(t).open();
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }, { key: 'b' }]));
  const now = at();
  db.commitTransition('a', up(now), confirmedUp);
  const id = db.getMonitor('a')?.id;
  const removed = syncYamlMonitors(db, monitorsFor([{ key: 'b' }]));
  assert.deepEqual(removed.archived, ['a']);
  assert.equal(db.getMonitor('a')?.mode, 'ARCHIVED');
  assert.equal(db.listChecks('a').length, 1);
  assert.equal(
    syncYamlMonitors(db, monitorsFor([{ key: 'b' }])).archived.length,
    0,
  );
  const back = syncYamlMonitors(db, monitorsFor([{ key: 'a' }, { key: 'b' }]));
  assert.deepEqual(back.reactivated, ['a']);
  assert.equal(db.getMonitor('a')?.id, id);
  assert.equal(db.getMonitor('a')?.mode, 'ACTIVE');
  assert.equal(db.getState('a')?.health, 'UNKNOWN');
  assert.equal(db.listChecks('a').length, 1);
});

test('YAML returns a paused YAML monitor to ACTIVE', (t) => {
  const db = temporaryStorage(t).open();
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  db.setMonitorMode('a', 'PAUSED');
  const result = syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  assert.deepEqual(result.updated, ['a']);
  assert.equal(db.getMonitor('a')?.mode, 'ACTIVE');
});

test('UI-owned monitors are never changed and a key collision fails the whole sync', (t) => {
  const db = temporaryStorage(t).open();
  db.createMonitor({ ...monitorInput('manual'), source: 'ui' });
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  const before = JSON.stringify(db.listMonitors({ includeArchived: true }));
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }]));
  assert.equal(db.getMonitor('manual')?.mode, 'ACTIVE');
  assert.throws(
    () =>
      syncYamlMonitors(
        db,
        monitorsFor([
          { key: 'fresh' },
          { key: 'manual' },
          { key: 'a', port: 1 },
        ]),
      ),
    { code: 'SOURCE_CONFLICT' },
  );
  assert.equal(
    JSON.stringify(db.listMonitors({ includeArchived: true })),
    before,
  );
  assert.equal(db.getMonitor('fresh'), undefined);
});

test('a failure part-way through rolls back every earlier change', (t) => {
  const db = temporaryStorage(t).open();
  syncYamlMonitors(db, monitorsFor([{ key: 'a' }, { key: 'old' }]));
  const before = JSON.stringify(db.listMonitors({ includeArchived: true }));
  const failing = {
    atomically: db.atomically.bind(db),
    listMonitors: db.listMonitors.bind(db),
    updateMonitor: db.updateMonitor.bind(db),
    setMonitorMode: db.setMonitorMode.bind(db),
    createMonitor(input: Parameters<typeof db.createMonitor>[0]) {
      if (input.key === 'boom') throw new Error('injected failure');
      return db.createMonitor(input);
    },
  };
  assert.throws(
    () =>
      syncYamlMonitors(
        failing,
        monitorsFor([{ key: 'a', port: 9 }, { key: 'new' }, { key: 'boom' }]),
      ),
    { code: 'DATABASE_ERROR' },
  );
  assert.equal(
    JSON.stringify(db.listMonitors({ includeArchived: true })),
    before,
  );
  assert.equal(db.getMonitor('new'), undefined);
  assert.equal(db.getMonitor('old')?.mode, 'ACTIVE');
});

test('sync inspects more than one page of stored monitors', (t) => {
  const db = temporaryStorage(t).open();
  db.atomically(() => {
    for (let index = 0; index < 1005; index++) {
      db.createMonitor(monitorInput(`m${String(index).padStart(4, '0')}`));
    }
  });
  const result = syncYamlMonitors(
    db,
    monitorsFor([{ key: 'm0000' }, { key: 'm1004' }]),
  );
  assert.equal(result.archived.length, 1003);
  assert.equal(db.getMonitor('m1003')?.mode, 'ARCHIVED');
});
