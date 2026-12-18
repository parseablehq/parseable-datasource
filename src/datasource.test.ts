import { of, throwError } from 'rxjs';

jest.mock('@grafana/data', () => ({
  DataSourceWithBackend: class {},
  FieldType: { number: 'number', time: 'time', boolean: 'boolean', string: 'string', other: 'other' },
  guessFieldTypeFromValue: jest.fn(),
}));
jest.mock('@grafana/runtime', () => ({
  DataSourceWithBackend: class {},
  getBackendSrv: jest.fn(),
  getTemplateSrv: jest.fn(),
}));

import { DataSource } from './datasource';

describe('Parseable edition guards', () => {
  function bareDataSource(): DataSource {
    return Object.create(DataSource.prototype) as DataSource;
  }

  it.each([
    [{ license: { plan: 'OSS' } }, true],
    [{ license: { plan: 'Enterprise' } }, false],
    [{ license: { plan: 'enterprise' } }, false],
    [{ license: { plan: 'EnterpriseSelfHosted' } }, false],
    [{ license: {} }, true],
    [{}, true],
  ])('classifies about response %p as OSS=%p', async (about, expected) => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => of({ data: about }));

    await expect(datasource.isOssEdition()).resolves.toBe(expected);
    await datasource.isOssEdition();
    expect(datasource.doFetch).toHaveBeenCalledTimes(1);
  });

  it('defaults to OSS when the about request fails', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => throwError(() => new Error('unavailable')));

    await expect(datasource.isOssEdition()).resolves.toBe(true);
  });

  it('rejects a saved PromQL query on OSS before execution', async () => {
    const datasource = bareDataSource();
    jest.spyOn(datasource, 'isOssEdition').mockResolvedValue(true);

    const error = await new Promise<Error>((resolve, reject) => {
      datasource
        .query({
          range: { from: {}, to: {}, raw: { from: 'now-1h', to: 'now' } },
          targets: [{ refId: 'A', queryText: 'up', queryLanguage: 'promql', stream: 'metrics', payload: '' }],
        } as any)
        .subscribe({ error: resolve, complete: () => reject(new Error('query unexpectedly completed')) });
    });

    expect(error.message).toContain('PromQL is unavailable in Parseable OSS');
  });

  it('keeps executing PromQL when Parseable reports Enterprise', async () => {
    const datasource = bareDataSource() as any;
    jest.spyOn(datasource, 'isOssEdition').mockResolvedValue(false);
    datasource.uid = 'test';
    datasource.executePromQLQuery = jest.fn().mockResolvedValue([]);

    await new Promise<void>((resolve, reject) => {
      datasource
        .query({
          range: { from: {}, to: {}, raw: { from: 'now-1h', to: 'now' } },
          targets: [{ refId: 'A', queryText: 'up', queryLanguage: 'promql', stream: 'metrics', payload: '' }],
        } as any)
        .subscribe({ error: reject, complete: resolve });
    });

    expect(datasource.executePromQLQuery).toHaveBeenCalledTimes(1);
  });
});
