import { canonicalStringify, type JsonValue } from './canonical';
import { sha256Hex } from './sha256';

export interface CacheKeyInput {
  sceneId: string;
  revision: number;
  aoi: JsonValue;
  dataVersions: readonly string[];
}

/**
 * Sorts source version strings, concatenates them without ambiguity and returns
 * the first eight hexadecimal characters of their SHA-256 digest.
 */
export function createDataVersion(sourceVersions: readonly string[]): string {
  if (!Array.isArray(sourceVersions) || sourceVersions.length === 0) {
    throw new TypeError('dataVersions must contain at least one source version');
  }
  for (const version of sourceVersions) {
    if (typeof version !== 'string' || version.length === 0) {
      throw new TypeError('Each source version must be a non-empty string');
    }
  }

  const sortedVersions = [...sourceVersions].sort();
  const payload = sortedVersions
    .map((version) => `${version.length}:${version}`)
    .join('');
  return sha256Hex(payload).slice(0, 8);
}

/**
 * Builds a deterministic cache key from scene, revision, canonical AOI and the
 * SHA-256-derived data version. The AOI digest is non-cryptographic.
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

  const dataVersion = createDataVersion(input.dataVersions);
  const aoiDigest = hashAoi(canonicalStringify(input.aoi));
  return [
    'v1',
    encodeURIComponent(input.sceneId),
    String(input.revision),
    `aoi-${aoiDigest}`,
    `data-${dataVersion}`,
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
