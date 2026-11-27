/** Contract v0.1 data_kind values; cached data keeps its original category. */
export type DataKind =
  | 'observation'
  | 'forecast'
  | 'reanalysis'
  | 'remote_sensing_inference'
  | 'user_input'
  | 'synthetic';

export interface PresetDataItem<TValue = unknown> {
  data_kind: DataKind;
  value: TValue;
}

export interface FallbackInput<TValue = unknown> {
  computationAvailable: boolean;
  computationUnavailableReason: string | null;
  presetItems: readonly PresetDataItem<TValue>[];
}

export type FallbackDecision<TValue = unknown> =
  | {
      choice: 'real_computation';
      label: '真实计算';
      reason: string;
      presetItems: null;
    }
  | {
      choice: 'preset_data';
      label: '预置数据';
      reason: string;
      presetItems: readonly PresetDataItem<TValue>[];
    };

/**
 * Selects real computation first, otherwise caller-provided preset items.
 * Every preset item keeps its own contract data_kind; no provenance is invented.
 */
export function chooseFallback<TValue = unknown>(
  input: FallbackInput<TValue>,
): FallbackDecision<TValue> {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Fallback input must be an object');
  }
  if (typeof input.computationAvailable !== 'boolean') {
    throw new TypeError('computationAvailable must be a boolean');
  }
  if (!Array.isArray(input.presetItems)) {
    throw new TypeError('presetItems must be an array');
  }
  for (const item of input.presetItems) {
    assertPresetItem(item);
  }

  if (input.computationAvailable) {
    return {
      choice: 'real_computation',
      label: '真实计算',
      reason: '真实计算可用，优先使用真实计算',
      presetItems: null,
    };
  }

  if (
    typeof input.computationUnavailableReason !== 'string' ||
    input.computationUnavailableReason.trim().length === 0
  ) {
    throw new TypeError('真实计算不可用时必须提供 computationUnavailableReason');
  }
  if (input.presetItems.length === 0) {
    throw new Error('没有可用回退：真实计算与预置数据均不可用');
  }

  return {
    choice: 'preset_data',
    label: '预置数据',
    reason: input.computationUnavailableReason,
    presetItems: input.presetItems,
  };
}

function assertPresetItem(item: PresetDataItem<unknown>): void {
  if (item === null || typeof item !== 'object') {
    throw new TypeError('Each preset item must be an object');
  }
  if (!isDataKind(item.data_kind)) {
    throw new TypeError('Each preset item must carry a valid contract data_kind');
  }
}

function isDataKind(value: unknown): value is DataKind {
  return (
    value === 'observation' ||
    value === 'forecast' ||
    value === 'reanalysis' ||
    value === 'remote_sensing_inference' ||
    value === 'user_input' ||
    value === 'synthetic'
  );
}
