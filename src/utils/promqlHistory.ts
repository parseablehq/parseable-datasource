/**
 * Per-datasource PromQL query history, persisted in Grafana user storage.
 * Surfaces recent queries as suggestions in the Monaco completion provider.
 */

import type { UserStorage } from '@grafana/data';

const MAX_ENTRIES = 10;
const STORAGE_PREFIX = 'parseable-datasource:promql-history:';

function storageKey(dsUid: string): string {
  return STORAGE_PREFIX + dsUid;
}

async function safeRead(storage: UserStorage, key: string): Promise<string[]> {
  try {
    const raw = await storage.getItem(key);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((q): q is string => typeof q === 'string' && q.length > 0);
  } catch {
    return [];
  }
}

async function safeWrite(storage: UserStorage, key: string, value: string[]): Promise<void> {
  try {
    await storage.setItem(key, JSON.stringify(value));
  } catch {
    /* User storage unavailable — history must not block querying. */
  }
}

export async function getPromqlHistory(storage: UserStorage, dsUid: string): Promise<string[]> {
  if (!dsUid) {
    return [];
  }
  return safeRead(storage, storageKey(dsUid));
}

/**
 * Push a query to the front of history; dedupe (move-to-front), trim to
 * MAX_ENTRIES. No-op on blank queries.
 */
export async function recordPromqlQuery(storage: UserStorage, dsUid: string, query: string): Promise<void> {
  if (!dsUid || !query || !query.trim()) {
    return;
  }
  const trimmed = query.trim();
  const key = storageKey(dsUid);
  const current = await safeRead(storage, key);
  const deduped = [trimmed, ...current.filter((q) => q !== trimmed)].slice(0, MAX_ENTRIES);
  await safeWrite(storage, key, deduped);
}

export async function clearPromqlHistory(storage: UserStorage, dsUid: string): Promise<void> {
  if (!dsUid) {
    return;
  }
  await safeWrite(storage, storageKey(dsUid), []);
}
