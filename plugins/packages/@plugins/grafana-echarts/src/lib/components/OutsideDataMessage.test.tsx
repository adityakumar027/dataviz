import { render, screen } from '@testing-library/react';
import React from 'react';
import { OutsideDataMessage } from './OutsideDataMessage';

const mockCoreTexts: Record<string, string> = {
  'timeseries.outside-range-plugin.data-outside-time-range': 'Daten außerhalb des Zeitbereichs',
  'timeseries.outside-range-plugin.zoom-to-data': 'Auf Daten zoomen',
};

jest.mock('@grafana/i18n', () => ({
  ...jest.requireActual('@grafana/i18n'),
  t: (key: string, text: string, { ns }: { ns?: string } = {}) => (ns === 'grafana' ? mockCoreTexts[key] : text),
}));

describe('OutsideDataMessage', () => {
  it('shows the texts of core in the language of the user', () => {
    render(<OutsideDataMessage dataRange={{ from: 1, to: 2 }} onChangeTimeRange={jest.fn()} />);

    expect(screen.getByText('Daten außerhalb des Zeitbereichs')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Auf Daten zoomen' })).toBeVisible();
  });
});
