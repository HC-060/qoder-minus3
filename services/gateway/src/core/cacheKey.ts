import { canonicalStringify, type JsonValue } from './canonical';
import { sha256Hex } from './sha256';

const VERSION_LABEL_PATTERN = /^[a-z][a-z0-9_]*:[\s\S]+$/;

export interface CacheKeyInput {
  sceneId: string;
  revision: number;
  aoi: JsonValue;
  /** Tagged dimensions such as source:, dataset:, model: and method:. */
  dataVersions: readonly string[];
  /** Field snapshots referenced by the scene; content changes invalidate the key. */
  fields: readonly JsonValue[];
}

/**
 * Sorts tagged version dimensions, concatenates them without ambiguity and
 * returns the first eight hexadecimal characters of their SHA-256 digest.
 */
export function createDataVersion(sourceVersions: readonly string[]): string {
  if (!Array.isArray(sourceVersions) || sourceVersions.length === 0) {
    throw new TypeError('dataVersions must contain at least one tagged version');
  }
  for (const version of sourceVersions) {
    if (typeof version !== 'string' || !VERSION_LABEL_PATTERN.test(version)) {
      throw new TypeError('Each version must use the label:value format');
    }
  }

  const sortedVersions = [...sourceVersions].sort();
  const payload = sortedVersions
    .map((version) => `${version.length}:${version}`)
    .join('');
  return sha256Hex(payload).slice(0, 8);
}

/**
 * Builds a deterministic cache key from scene, revision, canonical AOI, tagged
 * data/model/method versions and the referenced Field content snapshot.
 */
export function createCacheKey(input: CacheKeyInput): string {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Cache key input must be an object');
  }
  if (typeof input.sceneId !== 'string' || input.sceneId.length === 0) {
    throw new TypeError('sceneId must be a non-empty string');
  }
  if (!Number.isInteger(input.revision) || input.revision < 1) {
    throw new TypeError('revision must be an integer greater than or equal to 1');
  }
  if (!Array.isArray(input.dataVersions) || input.dataVersions.length === 0) {
    throw new TypeError('dataVersions must contain at least one tagged version');
  }
  assertModelAndMethodVersions(input.dataVersions);

  const fieldSetVersion = createFieldSetVersion(input.fields);
  const dataVersion = createDataVersion([
    ...input.dataVersions,
    `fields:${fieldSetVersion}`,
  ]);
  const aoiDigest = hashAoi(canonicalStringify(input.aoi));
  return [
    'v1',
    encodeURIComponent(input.sceneId),
    String(input.revision),
    `aoi-${aoiDigest}`,
    `data-${dataVersion}`,
  ].join(':');
}

function assertModelAndMethodVersions(versions: readonly string[]): void {
  if (!versions.some((version) => version.startsWith('model:'))) {
    throw new TypeError('Cache keys require a model: version');
  }
  if (!versions.some((version) => version.startsWith('method:'))) {
    throw new TypeError('Cache keys require a method: version');
  }
}

function createFieldSetVersion(fields: readonly JsonValue[]): string {
  if (!Array.isArray(fields)) {
    throw new TypeError('fields must be an array of Field snapshots');
  }

  const seenIds = new Set<string>();
  const entries = fields.map((field) => {
    if (field === null || typeof field !== 'object' || Array.isArray(field)) {
      throw new TypeError('Each Field snapshot must be an object');
    }
    const fieldId = (field as Record<string, JsonValue>).field_id;
    if (typeof fieldId !== 'string' || fieldId.length === 0) {
      throw new TypeError('Each Field snapshot must have a non-empty field_id');
    }
    if (seenIds.has(fieldId)) {
      throw new TypeError(`Duplicate Field snapshot: ${fieldId}`);
    }
    seenIds.add(fieldId);

    return { fieldId, canonical: canonicalStringify(field) };
  });

  entries.sort((left, right) => {
    if (left.fieldId < right.fieldId) return -1;
    if (left.fieldId > right.fieldId) return 1;
    if (left.canonical < right.canonical) return -1;
    if (left.canonical > right.canonical) return 1;
    return 0;
  });

  const payload = entries
    .map(
      ({ fieldId, canonical }) =>
        `${fieldId.length}:${fieldId}${canonical.length}:${canonical}`,
    )
    .join('');
  return sha256Hex(payload);
}

function hashAoi(canonicalAoi: string): string {
  // FNV-1a over UTF-16 code units; stable without Node crypto or system state.
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;

  for (let index = 0; index < canonicalAoi.length; index += 1) {
    hash ^= BigInt(canonicalAoi.charCodeAt(index));
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, '0');
}
