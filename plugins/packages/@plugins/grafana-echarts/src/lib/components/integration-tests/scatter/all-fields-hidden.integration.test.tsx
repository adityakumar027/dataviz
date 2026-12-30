import { type FieldConfigSource, FieldMatcherID, FieldType, toDataFrame } from '@grafana/data';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import { screen } from '@testing-library/react';
import { toggleSeriesVisibilityConfig } from 'lib/grafana/fields/seriesConfig';
import { getComponent, renderWithGrafana } from 'test/panel';
import { type PanelOptions } from 'types';

// Every field hidden (issue #1259): a "Hide in area" override that hides every value field shows the "No data"
// message of core XY chart, while a legend click that hides every series keeps the chart and the legend, so the
// user can show the fields again. The Renderer hides through the legend for the same reason (`renderer.69`).

const frame = () =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: [1783140694497, 1783140754497, 1783140814497] },
      { name: 'load', type: FieldType.number, values: [1, 2, 10] },
      { name: 'server cpu', type: FieldType.number, values: [5, 8, 30] },
      { name: 'server mem', type: FieldType.number, values: [12, 9, 22] },
    ],
  });

const series = (y: string) => ({
  frame: { matcher: { id: 'byIndex', options: 0 } },
  x: { matcher: { id: 'byName', options: 'load' } },
  y: { matcher: { id: 'byName', options: y } },
});
const manual: Partial<PanelOptions> = {
  animation: { enabled: false },
  mapping: 'manual',
  series: [series('server mem'), series('server cpu')],
};

const hiddenInArea = (...names: string[]): FieldConfigSource => ({
  defaults: {},
  overrides: names.map((name) => ({
    matcher: { id: FieldMatcherID.byName, options: name },
    properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
  })),
});

const hiddenByLegend = (seriesNames: string[]): FieldConfigSource =>
  toggleSeriesVisibilityConfig({ defaults: {}, overrides: [] }, [], SeriesVisibilityChangeMode.SetExactly, seriesNames);

describe('cartesian: every field hidden (issue #1259)', () => {
  it('shows No data when a Hide in area override hides every Y field, as core XY chart', async () => {
    renderWithGrafana(
      getComponent(
        [frame()],
        'scatter',
        manual,
        undefined,
        undefined,
        'cartesian',
        hiddenInArea('server mem', 'server cpu')
      )
    );
    expect(await screen.findByText(/No data/)).toBeInTheDocument();
  });

  it('keeps the chart and the legend when the legend hides every series, so a click can show them again', () => {
    renderWithGrafana(
      getComponent(
        [frame()],
        'scatter',
        manual,
        undefined,
        undefined,
        'cartesian',
        hiddenByLegend(['server mem', 'server cpu'])
      )
    );
    expect(screen.queryByText(/No data/)).toBeNull();
    expect(screen.getByText('mem')).toBeInTheDocument();
    expect(screen.getByText('cpu')).toBeInTheDocument();
  });
});
