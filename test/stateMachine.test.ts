// Checks confirmation, flapping suppression, warnings, and cancellation as pure transitions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateHealth, initialHealth } from '../src/core/stateMachine.ts';
import type { ProbeResult } from '../src/shared/types.ts';

const thresholds = { failureThreshold: 3, recoveryThreshold: 2 };
const result = (
  status: 'UP' | 'DOWN' | 'DEGRADED',
  checkedAt: number,
): ProbeResult =>
  status === 'UP'
    ? { status, checkedAt, latencyMs: 1 }
    : {
        status,
        checkedAt,
        latencyMs: 1,
        errorCode: status === 'DOWN' ? 'TIMEOUT' : 'CERTIFICATE_EXPIRING',
      };

test('three consecutive failures confirm DOWN at the third result with the original first failure', () => {
  let state = initialHealth();
  for (const at of [10, 11]) {
    const next = evaluateHealth(state, result('DOWN', at), thresholds);
    assert.equal(next.state.health, 'UNKNOWN');
    assert.equal(next.transition, undefined);
    state = next.state;
  }
  const confirmed = evaluateHealth(state, result('DOWN', 12), thresholds);
  assert.equal(confirmed.transition?.health, 'DOWN');
  assert.equal(confirmed.transition?.firstFailureAt, 10);
  assert.equal(
    evaluateHealth(confirmed.state, result('DOWN', 13), thresholds).transition,
    undefined,
  );
});

test('success and failure each reset the opposite streak so intermittent failures cannot confirm an outage', () => {
  let state = initialHealth();
  for (const [index, status] of (
    ['DOWN', 'DOWN', 'UP', 'DOWN', 'UP', 'DOWN'] as const
  ).entries()) {
    const next = evaluateHealth(state, result(status, index), thresholds);
    assert.equal(next.transition, undefined);
    state = next.state;
  }
  const healthy = evaluateHealth(
    evaluateHealth(state, result('UP', 20), thresholds).state,
    result('UP', 21),
    thresholds,
  );
  assert.equal(healthy.state.health, 'UP');
  assert.equal(healthy.state.firstFailureAt, null);
  assert.equal(healthy.state.failureStreak, 0);
});

test('recovery from DOWN needs two consecutive successes and a failure interrupts recovery', () => {
  const state = {
    ...initialHealth(),
    health: 'DOWN' as const,
    failureStreak: 3,
    firstFailureAt: 0,
  };
  const first = evaluateHealth(state, result('UP', 10), thresholds);
  assert.equal(first.state.health, 'DOWN');
  const interrupted = evaluateHealth(
    first.state,
    result('DOWN', 11),
    thresholds,
  );
  assert.equal(interrupted.state.recoveryStreak, 0);
  assert.equal(
    evaluateHealth(interrupted.state, result('UP', 12), thresholds).transition,
    undefined,
  );
  const recovered = evaluateHealth(
    evaluateHealth(interrupted.state, result('UP', 12), thresholds).state,
    result('UP', 13),
    thresholds,
  );
  assert.equal(recovered.transition?.health, 'UP');
  assert.equal(state.firstFailureAt, 0);
});

test('warning results count as successes and the latest success chooses the confirmed health', () => {
  const warning = evaluateHealth(
    initialHealth(),
    result('DEGRADED', 1),
    thresholds,
  );
  assert.equal(warning.state.health, 'UNKNOWN');
  const healthy = evaluateHealth(warning.state, result('UP', 2), thresholds);
  assert.equal(healthy.transition?.health, 'UP');
  const degraded = evaluateHealth(
    healthy.state,
    result('DEGRADED', 3),
    thresholds,
  );
  assert.equal(degraded.transition?.health, 'DEGRADED');
  assert.equal(
    evaluateHealth(degraded.state, result('UP', 4), thresholds).transition
      ?.health,
    'UP',
  );
});

test('cancellation is an identity operation even during pending failure confirmation', () => {
  const previous = evaluateHealth(
    initialHealth(),
    result('DOWN', 10),
    thresholds,
  ).state;
  const next = evaluateHealth(
    previous,
    { status: 'CANCELLED', checkedAt: 11, latencyMs: 0 },
    thresholds,
  );
  assert.equal(next.state, previous);
  assert.equal(next.transition, undefined);
});

test('threshold one confirms immediately and long-lived streaks remain bounded', () => {
  let state = evaluateHealth(initialHealth(), result('UP', 1), {
    failureThreshold: 1,
    recoveryThreshold: 1,
  }).state;
  assert.equal(state.health, 'UP');
  for (let index = 2; index < 1000; index++)
    state = evaluateHealth(state, result('DOWN', index), thresholds).state;
  assert.equal(state.health, 'DOWN');
  assert.equal(state.failureStreak, 3);
  assert.equal(state.firstFailureAt, 2);
  assert.throws(
    () =>
      evaluateHealth(state, result('UP', 1001), {
        failureThreshold: 0,
        recoveryThreshold: 2,
      }),
    { code: 'INVALID_OPTIONS' },
  );
});
