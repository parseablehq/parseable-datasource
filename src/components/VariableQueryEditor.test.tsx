import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('@grafana/ui', () => {
  const React = require('react');
  return {
    Alert: ({ title, children }: any) => React.createElement('section', { role: 'alert' }, title, children),
    AsyncSelect: () => React.createElement('div'),
    InlineField: ({ children }: any) => React.createElement('label', null, children),
    Input: (props: any) => React.createElement('input', props),
    Select: () => React.createElement('div'),
  };
});

import type { DataSource } from '../datasource';
import { VariableQueryEditor } from './VariableQueryEditor';

describe('VariableQueryEditor OSS flow', () => {
  it('preserves an old PromQL variable, warns, and offers SQL without loading PromQL metadata', async () => {
    const datasource = {
      isOssEdition: jest.fn().mockResolvedValue(true),
      getPromLabels: jest.fn(),
      getPromMetricNames: jest.fn(),
    } as unknown as DataSource;
    const onChange = jest.fn();

    render(
      <VariableQueryEditor
        datasource={datasource}
        query={{ qryType: 'query_result', stream: 'metrics', expr: 'up' }}
        onChange={onChange}
      />
    );

    await screen.findByPlaceholderText('SELECT DISTINCT "field" FROM "dataset"');
    expect(screen.getByRole('alert')).toHaveTextContent('PromQL variable unavailable in Parseable OSS');
    expect(screen.getByRole('alert')).toHaveTextContent('Replace this saved PromQL variable with a SQL query.');
    expect((datasource as any).getPromLabels).not.toHaveBeenCalled();
    expect((datasource as any).getPromMetricNames).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('SELECT DISTINCT "field" FROM "dataset"'), {
      target: { value: 'SELECT DISTINCT "host" FROM "metrics"' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(
        'SELECT DISTINCT "host" FROM "metrics"',
        'SELECT DISTINCT "host" FROM "metrics"'
      )
    );
  });
});
