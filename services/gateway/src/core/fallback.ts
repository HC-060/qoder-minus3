export interface FallbackInput {
  computationAvailable: boolean;
  computationUnavailableReason: string | null;
  presetAvailable: boolean;
}

export type FallbackDecision =
  | {
      choice: 'real_computation';
      label: '真实计算';
      reason: string;
      presetDataKind: null;
    }
  | {
      choice: 'preset_data';
      label: '预置数据';
      reason: string;
      presetDataKind: 'synthetic';
    };

/**
 * Selects real computation first, otherwise a caller-confirmed synthetic preset.
 * It returns provenance metadata only; it never fabricates computation results.
 */
export function chooseFallback(input: FallbackInput): FallbackDecision {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Fallback input must be an object');
  }
  if (typeof input.computationAvailable !== 'boolean') {
    throw new TypeError('computationAvailable must be a boolean');
  }
  if (typeof input.presetAvailable !== 'boolean') {
    throw new TypeError('presetAvailable must be a boolean');
  }

  if (input.computationAvailable) {
    return {
      choice: 'real_computation',
      label: '真实计算',
      reason: '真实计算可用，优先使用真实计算',
      presetDataKind: null,
    };
  }

  if (
    typeof input.computationUnavailableReason !== 'string' ||
    input.computationUnavailableReason.trim().length === 0
  ) {
    throw new TypeError('真实计算不可用时必须提供 computationUnavailableReason');
  }
  if (!input.presetAvailable) {
    throw new Error('没有可用回退：真实计算与预置数据均不可用');
  }

  return {
    choice: 'preset_data',
    label: '预置数据',
    reason: input.computationUnavailableReason,
    presetDataKind: 'synthetic',
  };
}
