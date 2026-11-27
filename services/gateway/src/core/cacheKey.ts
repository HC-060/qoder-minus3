import { canonicalStringify, type JsonValue } from './canonical';

export interface CacheKeyInput {
  sceneId: string;
  revision: number;
  aoi: JsonValue;
  dataVersion: string;
}

/**
 * Builds a deterministic cache key from scene, revision, canonical AOI and
 * caller-supplied data version. The AOI digest is non-cryptographic.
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
  if (typeof input.dataVersion !== 'string' || input.dataVersion.length === 0) {
    throw new TypeError('dataVersion must be a non-empty string');
  }

  const aoiDigest = hashAoi(canonicalStringify(input.aoi));
  return [
    'v1',
    encodeURIComponent(input.sceneId),
    String(input.revision),
    `aoi-${aoiDigest}`,
    `data-${encodeURIComponent(input.dataVersion)}`,
  ].join(':');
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
