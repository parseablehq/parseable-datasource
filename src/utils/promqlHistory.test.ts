import type { UserStorage } from '@grafana/data';
import { clearPromqlHistory, getPromqlHistory, recordPromqlQuery } from './promqlHistory';

function memoryStorage(initial: Record<string, string> = {}): UserStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: jest.fn(async (key: string) => values.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
  };
}

describe('PromQL history', () => {
  it('stores history per datasource, newest first, without duplicates', async () => {
    const storage = memoryStorage();

    await recordPromqlQuery(storage, 'one', 'up');
    await recordPromqlQuery(storage, 'one', 'rate(up[5m])');
    await recordPromqlQuery(storage, 'one', 'up');

    await expect(getPromqlHistory(storage, 'one')).resolves.toEqual(['up', 'rate(up[5m])']);
    await expect(getPromqlHistory(storage, 'two')).resolves.toEqual([]);
  });

  it('trims history to ten entries and ignores blank queries', async () => {
    const storage = memoryStorage();

    for (let index = 0; index < 12; index++) {
      await recordPromqlQuery(storage, 'one', `query-${index}`);
    }
    await recordPromqlQuery(storage, 'one', '   ');

    const history = await getPromqlHistory(storage, 'one');
    expect(history).toHaveLength(10);
    expect(history[0]).toBe('query-11');
    expect(history[9]).toBe('query-2');
  });

  it('clears history and tolerates malformed or unavailable storage', async () => {
    const storage = memoryStorage({ 'parseable-datasource:promql-history:one': 'invalid' });
    await expect(getPromqlHistory(storage, 'one')).resolves.toEqual([]);

    await recordPromqlQuery(storage, 'one', 'up');
    await clearPromqlHistory(storage, 'one');
    await expect(getPromqlHistory(storage, 'one')).resolves.toEqual([]);

    const unavailable: UserStorage = {
      getItem: jest.fn().mockRejectedValue(new Error('unavailable')),
      setItem: jest.fn().mockRejectedValue(new Error('unavailable')),
    };
    await expect(recordPromqlQuery(unavailable, 'one', 'up')).resolves.toBeUndefined();
    await expect(getPromqlHistory(unavailable, 'one')).resolves.toEqual([]);
  });
});
