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

  it('classifies a successful PromQL probe as Enterprise and caches it', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => of({ data: {} }));

    await expect(datasource.isOssEdition()).resolves.toBe(false);
    await datasource.isOssEdition();
    expect(datasource.doFetch).toHaveBeenCalledTimes(1);
  });

  it('classifies an OSS web UI HTML fallback as OSS', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => of({ data: '<!doctype html><html></html>' }));

    await expect(datasource.isOssEdition()).resolves.toBe(true);
  });

  it('classifies a missing PromQL route as OSS', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => throwError(() => ({ status: 404 })));

    await expect(datasource.isOssEdition()).resolves.toBe(true);
  });

  it('classifies a non-404 PromQL response as Enterprise', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest.fn(() => throwError(() => ({ status: 400, data: { status: 'error' } })));

    await expect(datasource.isOssEdition()).resolves.toBe(false);
  });

  it('defaults to OSS and retries when the PromQL probe cannot connect', async () => {
    const datasource = bareDataSource() as any;
    datasource.doFetch = jest
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('unavailable')))
      .mockReturnValueOnce(of({ data: { status: 'success' } }));

    await expect(datasource.isOssEdition()).resolves.toBe(true);
    await expect(datasource.isOssEdition()).resolves.toBe(false);
    expect(datasource.doFetch).toHaveBeenCalledTimes(2);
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
