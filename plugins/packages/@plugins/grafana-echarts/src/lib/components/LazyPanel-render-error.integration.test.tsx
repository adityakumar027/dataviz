import { FieldType, type PanelProps, toDataFrame } from '@grafana/data';
import { LegendDisplayMode } from '@grafana/schema';
import { render, screen } from '@testing-library/react';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { type ChartModule } from 'lib/echarts/charts/types';
import React, { type ReactElement } from 'react';
import { getComponent } from 'test/panel';
import { type PanelOptions } from 'types';
import { loadFamily } from 'lib/echarts/loadFamily';
import { makeLazyPanel } from './LazyPanel';
import { renderErrorMessage } from './renderErrorMessage';

// A chart module that throws while the panel renders, for each frame named `bad`.
const mockChartModule: ChartModule = {
  legend: { showLegend: false, displayMode: LegendDisplayMode.List, placement: 'bottom', calcs: [] },
  buildOption: () => null,
  buildLegendItems: () => [],
  getDataIssue: ({ frames }) => {
    if (frames.some((frame) => frame.name === 'bad')) {
      throw new Error('c is undefined');
    }
    return undefined;
  },
};

jest.mock('lib/echarts/charts/registry', () => ({ resolveChartModule: () => mockChartModule }));
jest.mock('lib/components/EChart', () => ({ EChart: () => <div>Chart</div> }));
jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  PanelDataErrorView: ({ message }: { message?: string }) => <div>{message}</div>,
}));

const frame = (name: string) => toDataFrame({ name, fields: [{ name: 'value', type: FieldType.number, values: [1] }] });

// The props of the Grafana panel, from the test panel element.
const panelProps = (name: string) =>
  (getComponent([frame(name)], 'line') as ReactElement<{ children: ReactElement<PanelProps<PanelOptions>> }>).props
    .children.props;

const families: ChartFamily[] = [
  'cartesian',
  'part-to-whole',
  'geo',
  'heatmap',
  'hierarchy',
  'multivariate',
  'stream',
  'timeline',
  'status-history',
];

describe('LazyPanel render error', () => {
  it.each(families)('shows the generic message for %s, and logs the raw error', async (family) => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const LazyPanel = makeLazyPanel(family, () => loadFamily(family));

    const { container } = render(<LazyPanel {...panelProps('bad')} />);

    expect(await screen.findByText(renderErrorMessage(family))).toBeInTheDocument();
    expect(screen.getByText(/^This data can't be shown as a .+\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/c is undefined/)).toBeNull();
    expect(container.querySelector('[data-viz-state="error"]')).not.toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      'ECharts panel render error',
      expect.objectContaining({ message: 'c is undefined', stack: expect.any(String) })
    );
    consoleError.mockRestore();
  });

  it('shows the Grafana error view, and the next data renders the chart again', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const LazyPanel = makeLazyPanel('cartesian', () => loadFamily('cartesian'));

    const { container, rerender } = render(<LazyPanel {...panelProps('bad')} />);

    expect(await screen.findByText(renderErrorMessage('cartesian'))).toBeInTheDocument();
    expect(container.querySelector('[data-viz-state="error"]')).not.toBeNull();
    expect(consoleError).toHaveBeenCalledWith('ECharts panel render error', expect.any(Error));

    rerender(<LazyPanel {...panelProps('good')} />);

    expect(await screen.findByText('Chart')).toBeInTheDocument();
    expect(container.querySelector('[data-viz-state="error"]')).toBeNull();
    consoleError.mockRestore();
  });

  // The chunk load and `preload` are one promise, so a `preload` that rejects is a chunk that does not load.
  const failedLoad = () => Promise.reject(new Error('Loading chunk echarts failed'));

  it('leaves no unhandled rejection when the panel code does not load and no panel renders', async () => {
    // Grafana can load the entry file and render no panel, for example for suggestions.
    const LazyPanel = makeLazyPanel('cartesian', () => loadFamily('cartesian'), failedLoad);
    // Jest fails a test that leaves a rejection with no handler. Node reports it after the current task.
    await new Promise((resolve) => setTimeout(resolve));
    expect(LazyPanel).toBeInstanceOf(Function);
  });

  it('shows the error view when the panel code does not load, and logs the error', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const LazyPanel = makeLazyPanel('cartesian', () => loadFamily('cartesian'), failedLoad);

    const { container } = render(<LazyPanel {...panelProps('good')} />);

    expect(await screen.findByText(renderErrorMessage('cartesian'))).toBeInTheDocument();
    expect(container.querySelector('[data-viz-state="error"]')).not.toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      'ECharts panel render error',
      expect.objectContaining({ message: 'Loading chunk echarts failed' })
    );
    consoleError.mockRestore();
  });

  // The early load fails and settles before a panel renders, as with no network when Grafana loads the entry file.
  const settledFailure = async (preload: () => Promise<void>) => {
    const LazyPanel = makeLazyPanel('cartesian', () => loadFamily('cartesian'), preload);
    await new Promise((resolve) => setTimeout(resolve));
    return LazyPanel;
  };

  it('loads the panel code again for the first panel when the early load failed', async () => {
    const preload = jest.fn<Promise<void>, []>().mockResolvedValue(undefined).mockImplementationOnce(failedLoad);
    const LazyPanel = await settledFailure(preload);

    const { container } = render(<LazyPanel {...panelProps('good')} />);

    expect(await screen.findByText('Chart')).toBeInTheDocument();
    expect(container.querySelector('[data-viz-state="error"]')).toBeNull();
    expect(preload).toHaveBeenCalledTimes(2);
  });

  it('shows the error view when the second load also fails', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const preload = jest.fn(failedLoad);
    const LazyPanel = await settledFailure(preload);

    render(<LazyPanel {...panelProps('good')} />);

    expect(await screen.findByText(renderErrorMessage('cartesian'))).toBeInTheDocument();
    expect(preload).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });
});
