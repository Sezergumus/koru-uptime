// Confirms health transitions without performing persistence, logging, or scheduling.
import type { MonitorHealth, TransitionState } from '../shared/storageTypes.ts';
import type { ProbeResult } from '../shared/types.ts';
import { optionInteger } from './engineError.ts';
import { validateResult } from './storageValidation.ts';

export type HealthState = {
  readonly health: MonitorHealth;
  readonly failureStreak: number;
  readonly recoveryStreak: number;
  readonly firstFailureAt: number | null;
};

export function initialHealth(): HealthState {
  return {
    health: 'UNKNOWN',
    failureStreak: 0,
    recoveryStreak: 0,
    firstFailureAt: null,
  };
}

export function evaluateHealth(
  previous: HealthState,
  result: ProbeResult,
  thresholds: { failureThreshold: number; recoveryThreshold: number },
): { state: HealthState; transition: TransitionState | undefined } {
  validateResult(result);
  const failureThreshold = optionInteger(
    thresholds.failureThreshold,
    'Failure threshold',
    1,
    100,
  );
  const recoveryThreshold = optionInteger(
    thresholds.recoveryThreshold,
    'Recovery threshold',
    1,
    100,
  );
  if (result.status === 'CANCELLED')
    return { state: previous, transition: undefined };
  let state: HealthState;
  if (result.status === 'DOWN') {
    const failureStreak = Math.min(
      previous.failureStreak + 1,
      failureThreshold,
    );
    state = {
      health: failureStreak >= failureThreshold ? 'DOWN' : previous.health,
      failureStreak,
      recoveryStreak: 0,
      firstFailureAt: previous.firstFailureAt ?? result.checkedAt,
    };
  } else {
    const recoveryStreak = Math.min(
      previous.recoveryStreak + 1,
      recoveryThreshold,
    );
    const confirmed =
      previous.health === 'UP' ||
      previous.health === 'DEGRADED' ||
      recoveryStreak >= recoveryThreshold;
    state = {
      health: confirmed ? result.status : previous.health,
      failureStreak: 0,
      recoveryStreak,
      firstFailureAt: null,
    };
  }
  return {
    state,
    transition:
      state.health !== previous.health && state.health !== 'UNKNOWN'
        ? { ...state, health: state.health }
        : undefined,
  };
}
