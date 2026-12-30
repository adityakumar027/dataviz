import { type RenderHandle, type RenderOptions, type RenderState } from '@grafana/viz-contract/renderer-api';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { fixturePickedSpec, fixtureSpec } from 'test/rendererFixtures';
import { render } from './index';
import { themeOf } from './toPanelProps';

// The legend of the user: hide, show and color the items (`renderer.34` to `renderer.37`). `prometheus-line` has 17
// series, one for each route. A click on a legend label shows only that series.
const KEPT = '/api/health';
const OTHER = '/api/search/';

function sizedElement(): HTMLElement {
  const el = document.createElement('div');
  el.style.width = '600px';
  el.style.height = '300px';
  document.body.appendChild(el);
  return el;
}

const handles: RenderHandle[] = [];

function draw(spec: unknown, options: RenderOptions = {}, el = sizedElement()) {
  const states: RenderState[] = [];
  const handle = render(el, spec, { ...options, onState: (state) => states.push(state) });
  handles.push(handle);
  return { el, states, handle };
}

const chartOf = (el: HTMLElement) => getInstanceByDom(el.querySelector('[_echarts_instance_]') as HTMLElement)!;
const seriesNames = (el: HTMLElement) => (chartOf(el).getOption().series as Array<{ name: string }>).map((s) => s.name);
const waitForState = (el: HTMLElement, state: string) =>
  waitFor(() => expect(el.getAttribute('data-viz-state')).toBe(state));

/** A viz spec with the series of `prometheus-line`, and one `refresh` that changes nothing in it. */
const spec = () => fixtureSpec('prometheus-line');

/**
 * A scatter spec whose `byName` overrides hide every value field from the chart, the case of issue #1259. The legend
 * of the Renderer still lists them, so a click there draws one (`renderer.69`).
 */
const scatterHiddenInArea = () => {
  const input: any = spec();
  input.panel.options = { ...input.panel.options, seriesType: 'scatter' };
  input.panel.fieldConfig = {
    defaults: {},
    overrides: ['y', 'z'].map((name) => ({
      matcher: { id: 'byName', options: name },
      properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
    })),
  };
  input.data = {
    ...input.data,
    results: {
      A: {
        status: 200,
        frames: [
          {
            schema: {
              refId: 'A',
              fields: [
                { name: 'x', type: 'number', typeInfo: { frame: 'float64' } },
                { name: 'y', type: 'number', typeInfo: { frame: 'float64' } },
                { name: 'z', type: 'number', typeInfo: { frame: 'float64' } },
              ],
            },
            data: {
              values: [
                [1, 2, 3],
                [10, 20, 30],
                [7, 8, 9],
              ],
            },
          },
        ],
      },
    },
  };
  return input;
};

/** The user shows only `KEPT`, and the chart draws it. */
async function showOnlyKept(el: HTMLElement) {
  await waitForState(el, 'ready');
  expect(seriesNames(el)).toHaveLength(17);
  await userEvent.click(within(el).getByText(KEPT));
  await waitFor(() => expect(seriesNames(el)).toEqual([KEPT]));
}

let consoleError: jest.SpyInstance;
beforeEach(() => {
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  act(() => handles.splice(0).forEach((handle) => handle.destroy()));
  consoleError.mockRestore();
  document.body.innerHTML = '';
  document.body.style.width = '';
  localStorage.clear();
});

describe('the legend changes of the user', () => {
  // contract-rule: renderer.34
  it('draws with a legend action, and gives the App no new state and no new viz spec', async () => {
    const input = spec();
    const before = JSON.stringify(input);
    const { el, states } = draw(input);
    await showOnlyKept(el);
    expect(states.map((state) => state.state)).toEqual(['ready']);
    expect(JSON.stringify(input)).toBe(before);
  });

  // contract-rule: renderer.35
  it.each([
    ['a new viz spec with the same data', (next: Record<string, unknown>) => next],
    ['a new theme', (next: Record<string, unknown>) => ({ ...next, theme: 'light' })],
    ['a new time zone', (next: Record<string, unknown>) => ({ ...next, timeZone: 'utc' })],
  ])('keeps the legend changes after update with %s', async (_name, change) => {
    const { el, handle } = draw(spec());
    await showOnlyKept(el);
    act(() => handle.update(change(spec())));
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toEqual([KEPT]);
  });

  // contract-rule: renderer.35
  it('keeps the legend changes after a refresh', async () => {
    const onRefresh = jest.fn();
    const { el, handle } = draw(spec(), { onRefresh });
    await showOnlyKept(el);
    await userEvent.click(within(el).getByRole('button', { name: /refresh/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // `refresh.12`: the App calls `update` with the new viz spec, and then `setRefreshed`.
    act(() => {
      handle.update(spec());
      handle.setRefreshed(onRefresh.mock.calls[0][0].id, true);
    });
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toEqual([KEPT]);
    // `renderer.37`: the refresh does not send them to the Source.
    expect(JSON.stringify(onRefresh.mock.calls)).not.toMatch(/hideSeriesFrom|hideFrom/);
  });

  // contract-rule: renderer.35
  it('gives a legend override priority over an override of the viz spec', async () => {
    const { el, handle } = draw(spec());
    await showOnlyKept(el);
    // The new viz spec shows only `OTHER`, with the same override that the legend writes.
    const next: any = spec();
    next.panel.fieldConfig = {
      defaults: next.panel.fieldConfig.defaults,
      overrides: [
        {
          __systemRef: 'hideSeriesFrom',
          matcher: {
            id: 'byNames',
            options: { mode: 'exclude', names: [OTHER], prefix: 'All except:', readOnly: true },
          },
          properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: true } }],
        },
      ],
    };
    act(() => handle.update(next));
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toEqual([KEPT]);
  });

  // contract-rule: renderer.36
  it('finds an item by its name, and keeps the change for a name that is not in the new data', async () => {
    const { el, handle } = draw(spec());
    await showOnlyKept(el);
    // The new data has no `KEPT`, so the chart shows no series, as a Grafana panel does.
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toEqual([]);
    // `KEPT` comes back in a later `update`, and the change applies to it again.
    act(() => handle.update(spec()));
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toEqual([KEPT]);
  });

  // contract-rule: renderer.36
  it('lets the user change the legend again after the chart has no series', async () => {
    const { el, handle } = draw(spec());
    await showOnlyKept(el);
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    await waitForState(el, 'ready');
    // A click on the legend item of the new data shows that series.
    await userEvent.click(within(el).getByText('api-0'));
    await waitFor(() => expect(seriesNames(el).length).toBeGreaterThan(0));
  });

  // contract-rule: renderer.37
  it('starts a new render with no legend changes, and keeps no legend changes in localStorage', async () => {
    const first = draw(spec());
    await showOnlyKept(first.el);
    expect(localStorage.length).toBe(0);
    const second = draw(spec());
    await waitForState(second.el, 'ready');
    expect(seriesNames(second.el)).toHaveLength(17);
  });

  // contract-rule: renderer.37
  it('starts a second render into the same element with no legend changes', async () => {
    const el = sizedElement();
    const first = draw(spec(), {}, el);
    await showOnlyKept(el);
    first.handle.destroy();
    draw(spec(), {}, el);
    await waitForState(el, 'ready');
    expect(seriesNames(el)).toHaveLength(17);
  });
});

describe('the legend overrides and the overrides of the viz spec', () => {
  const RED = themeOf('dark').visualization.getColorByName('red');
  const BLUE = themeOf('dark').visualization.getColorByName('blue');
  const lineOf = (el: HTMLElement, name: string) =>
    (chartOf(el).getOption().series as Array<{ name: string; lineStyle: { color: string; type: unknown } }>).find(
      (series) => series.name === name
    )?.lineStyle;

  // contract-rule: fixtures.20
  // contract-rule: renderer.69
  it('replaces only the color of an override of the viz spec, also after an update', async () => {
    const { el, handle } = draw(fixtureSpec('options-legend'));
    await waitForState(el, 'ready');
    // The override of the viz spec: a red, dashed line.
    const dash = lineOf(el, KEPT)?.type;
    expect(lineOf(el, KEPT)?.color).toBe(RED);
    expect(dash).not.toBe(lineOf(el, OTHER)?.type);

    const item = within(el).getByTestId(`data-testid VizLegend series ${KEPT}`);
    await userEvent.click(within(item).getByTestId('series-icon'));
    await userEvent.click(await screen.findByRole('button', { name: 'blue color' }));
    await waitFor(() => expect(lineOf(el, KEPT)).toEqual(expect.objectContaining({ color: BLUE, type: dash })));

    act(() => handle.update(fixtureSpec('options-legend')));
    await waitForState(el, 'ready');
    expect(lineOf(el, KEPT)).toEqual(expect.objectContaining({ color: BLUE, type: dash }));
  });

  // contract-rule: renderer.69
  it('draws a series that the user shows with the legend, when an override of the viz spec hides it', async () => {
    const hidden: any = spec();
    hidden.panel.fieldConfig.overrides = [
      {
        matcher: { id: 'byName', options: KEPT },
        properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
      },
    ];
    const { el } = draw(hidden);
    await waitForState(el, 'ready');
    expect(seriesNames(el)).not.toContain(KEPT);
    await userEvent.click(within(el).getByText(KEPT));
    await waitFor(() => expect(seriesNames(el)).toEqual([KEPT]));
  });

  // contract-rule: renderer.69
  it('lists a scatter field that an override of the viz spec hides, before and after each legend click', async () => {
    const scatter: any = fixturePickedSpec('pick-numeric-only');
    const [frame] = scatter.data.results.A.frames;
    frame.schema.fields = ['duration', 'size', 'cost'].map((name) => ({ name, type: 'number' }));
    frame.data.values = [
      [1, 2],
      [3, 4],
      [5, 6],
    ];
    const hideCost = {
      matcher: { id: 'byName', options: 'cost' },
      properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
    };
    scatter.panel.options = { seriesType: 'scatter' };
    scatter.panel.fieldConfig = { defaults: {}, overrides: [hideCost] };
    const { el } = draw(scatter);
    await waitForState(el, 'ready');
    const expectChart = (drawn: string[]) =>
      waitFor(() => {
        expect(seriesNames(el)).toEqual(drawn);
        expect(within(el).getByText('size')).toBeInTheDocument();
        expect(within(el).getByText('cost')).toBeInTheDocument();
      });
    await expectChart(['size']);
    await userEvent.click(within(el).getByText('cost'));
    await expectChart(['cost']);
    await userEvent.click(within(el).getByText('size'));
    await expectChart(['size']);
    // The second click on the only shown series shows each series, as in Grafana.
    await userEvent.click(within(el).getByText('size'));
    await expectChart(['size', 'cost']);
  });

  // contract-rule: renderer.69
  it('keeps the chart and the legend when an override of the viz spec hides every value field', async () => {
    const { el } = draw(scatterHiddenInArea());
    await waitForState(el, 'ready');
    // The legend lists the field the viz spec hides, so a click there draws it.
    expect(seriesNames(el)).toEqual([]);
    await userEvent.click(within(el).getByText('y'));
    await waitFor(() => expect(seriesNames(el)).toEqual(['y']));
  });

  // contract-rule: renderer.70
  it('shows no legend when an option hides it, and keeps the legend overrides', async () => {
    const { el, handle } = draw(spec());
    await showOnlyKept(el);
    const next: any = spec();
    next.panel.options = { ...next.panel.options, legend: { showLegend: false } };
    act(() => handle.update(next));
    await waitForState(el, 'ready');
    // No legend item, so the user cannot make a legend override.
    expect(within(el).queryByTestId(/VizLegend series/)).toBeNull();
    expect(seriesNames(el)).toEqual([KEPT]);
  });
});

describe('a right legend in a narrow frame', () => {
  const right = () => {
    const input: any = spec();
    input.panel = {
      ...input.panel,
      options: {
        ...input.panel.options,
        legend: { showLegend: true, displayMode: 'list', placement: 'right', calcs: [] },
      },
    };
    return input;
  };
  const wrapsInline = (el: HTMLElement, label: string) => {
    let node: HTMLElement | null = within(el).getByText(label).parentElement;
    while (node !== null && !node.querySelector('[_echarts_instance_]')) {
      if (getComputedStyle(node).flexWrap === 'wrap') {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  };

  it('lays the entries out inline and wrapping, like a bottom legend', async () => {
    document.body.style.width = '784px';
    const { el } = draw(right());
    await waitForState(el, 'ready');

    expect(wrapsInline(el, KEPT)).toBe(true);
  });

  it('keeps the stacked right legend on a wide page', async () => {
    document.body.style.width = '1400px';
    const { el } = draw(right());
    await waitForState(el, 'ready');

    expect(wrapsInline(el, KEPT)).toBe(false);
  });
});
