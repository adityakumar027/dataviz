import { type FieldConfigSource, FieldType, toDataFrame } from '@grafana/data';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import { fireEvent, screen } from '@testing-library/react';
import { toggleSeriesVisibilityConfig } from 'lib/grafana/fields/seriesConfig';
import { getComponent, renderWithGrafana } from 'test/panel';
import { dispatch, renderTooltipPanel, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

// "Series mapping" of core XY chart (#525), from the panel options to the chart, the legend and the tooltip.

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

const renderPanel = (options: Partial<PanelOptions>, fieldConfig?: FieldConfigSource) =>
  renderTooltipPanel({ frames: [frame()], seriesType: 'scatter', family: 'cartesian', options, fieldConfig });

const drawn = (chart: Awaited<ReturnType<typeof renderPanel>>) =>
  (chart.getOption().series as Array<{ name: string; data: unknown[] }>).map(({ name, data }) => [name, data[2]]);

describe('scatter: Series mapping (#525)', () => {
  it('draws the Manual series on a number x axis, in their order, with the short names', async () => {
    const chart = await renderPanel(manual);
    expect(chart.getOption().xAxis).toMatchObject([{ type: 'value', name: 'load' }]);
    expect(drawn(chart)).toEqual([
      ['mem', [10, 22]],
      ['cpu', [10, 30]],
    ]);
  });

  it('shows the short name in the tooltip header, and the fields that are not in the series', async () => {
    const chart = await renderPanel(manual);
    const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [10, 22]);
    await dispatch(chart, 'mousemove', x, y);
    expect(tooltipText()).toMatch(/^memload10server22time.*server cpu30$/);
  });

  it('writes the display name of the field on a click on a short legend name, and hides the other series', async () => {
    const onFieldConfigChange = jest.fn();
    renderWithGrafana(getComponent([frame()], 'scatter', manual, undefined, { onFieldConfigChange }));
    fireEvent.click(await screen.findByText('mem'));
    const names = ['server mem', 'server cpu'];
    const onlyMem = toggleSeriesVisibilityConfig(
      { defaults: {}, overrides: [] },
      'server mem',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );
    expect(onFieldConfigChange).toHaveBeenCalledWith(onlyMem, true);

    // A legend click does not change the names.
    expect(drawn(await renderPanel(manual, onlyMem))).toEqual([['mem', [10, 22]]]);
  });

  it('keeps the full name when an override hides the only other series', async () => {
    const hideFrom = { id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } };
    const hideCpu = { matcher: { id: 'byName', options: 'server cpu' }, properties: [hideFrom] };
    const chart = await renderPanel(manual, { defaults: {}, overrides: [hideCpu] });
    expect(drawn(chart)).toEqual([['server mem', [10, 22]]]);
  });

  it('draws only the saved Y field of the saved frame on the time axis in Auto mode', async () => {
    const chart = await renderTooltipPanel({
      frames: [frame(), frame()],
      seriesType: 'scatter',
      family: 'cartesian',
      options: { ...manual, mapping: 'auto', series: [{ ...series('server cpu'), x: undefined }] },
    });
    expect(chart.getOption().xAxis).toMatchObject([{ type: 'time' }]);
    expect(drawn(chart)).toEqual([['server cpu', [1783140814497, 30]]]);
  });

  it.each<[string, Partial<PanelOptions>]>([
    ['the Manual mapping with no series', { series: undefined }],
    ['a Manual series with no Y field', { series: [{ ...series('server mem'), y: undefined }] }],
    ['a Manual series with a Y field that is not in the data', { series: [series('disk')] }],
    [
      'the Auto mapping with a Y field that is not in the data',
      { mapping: 'auto', series: [{ ...series('disk'), x: undefined }] },
    ],
  ])('shows No data for %s', async (_name, options) => {
    renderWithGrafana(getComponent([frame()], 'scatter', { ...manual, ...options }));
    expect(await screen.findByText(/No data/)).toBeInTheDocument();
  });
});
