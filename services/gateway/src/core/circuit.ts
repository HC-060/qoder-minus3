export type CircuitState = 'normal' | 'open';

export interface CircuitDecision {
  previousState: CircuitState;
  state: CircuitState;
  changed: boolean;
  reason: 'manual_open' | 'manual_close' | 'already_normal' | 'already_open';
}

/** Applies a manual two-state transition; no automatic threshold is assumed. */
export function setCircuitState(
  currentState: CircuitState,
  requestedState: CircuitState,
): CircuitDecision {
  assertCircuitState(currentState, 'currentState');
  assertCircuitState(requestedState, 'requestedState');

  if (currentState === requestedState) {
    return {
      previousState: currentState,
      state: requestedState,
      changed: false,
      reason: requestedState === 'normal' ? 'already_normal' : 'already_open',
    };
  }

  return {
    previousState: currentState,
    state: requestedState,
    changed: true,
    reason: requestedState === 'open' ? 'manual_open' : 'manual_close',
  };
}

function assertCircuitState(value: string, name: string): asserts value is CircuitState {
  if (value !== 'normal' && value !== 'open') {
    throw new TypeError(`${name} must be "normal" or "open"`);
  }
}
