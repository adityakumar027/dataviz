import { type RenderHandle, type RenderOptions, type RenderState } from '@grafana/viz-contract/renderer-api';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { doubleClickPlot } from 'test/doubleClick';
import { withLayout } from 'test/layout';
import { fixtureSets, fixtureSpec } from 'test/rendererFixtures';
import { dragXAxis } from 'test/xAxisDrag';
import { dragYAxis } from 'test/yAxisDrag';
import { render } from './index';
import { TITLE_HEIGHT_PX, TOOLBAR_HEIGHT_PX } from './layout';
import { FIRST_SHRINK } from './ToolbarSlot';

/** An element with an inline size: the jsdom shim of `jest-setup.js` reads `clientWidth` from the style. */
function sizedElement(width = 600, height = 300): HTMLElement {
  const el = document.createElement('div');
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  document.body.appendChild(el);
  return el;
}

/** The handles of a test. Each one is destroyed before the DOM is cleared, so React unmounts its portals first. */
const handles: RenderHandle[] = [];

function draw(spec: unknown, options: RenderOptions = {}, el = sizedElement()) {
  const states: RenderState[] = [];
  const handle = render(el, spec, { ...options, onState: (state) => states.push(state) });
  handles.push(handle);
  return { el, states, handle };
}

const waitForState = (el: HTMLElement, state: string) =>
  waitFor(() => expect(el.getAttribute('data-viz-state')).toBe(state));

const chartOf = (el: HTMLElement) => getInstanceByDom(el.querySelector('[_echarts_instance_]') as HTMLElement)!;

/** The callbacks of each `ResizeObserver` of a test, so a test can report a size change. */
const resizeCallbacks: ResizeObserverCallback[] = [];
const OriginalResizeObserver = global.ResizeObserver;
const resize = () => act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));

let consoleError: jest.SpyInstance;
beforeEach(() => {
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  global.ResizeObserver = class extends OriginalResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super(callback);
      resizeCallbacks.push(callback);
    }
  };
});
afterEach(() => {
  act(() => handles.splice(0).forEach((handle) => handle.destroy()));
  consoleError.mockRestore();
  global.ResizeObserver = OriginalResizeObserver;
  resizeCallbacks.length = 0;
  document.body.innerHTML = '';
});

describe('the handle', () => {
  // contract-rule: renderer.2
  it('returns at once, in the rendering state', () => {
    const { el, handle, states } = draw(fixtureSpec('smoke-timeseries'));
    expect(handle).toEqual({
      update: expect.any(Function),
      setRefreshed: expect.any(Function),
      setAnnotated: expect.any(Function),
      toImage: expect.any(Function),
      toReport: expect.any(Function),
      destroy: expect.any(Function),
    });
    expect(el.getAttribute('data-viz-state')).toBe('rendering');
    expect(states).toEqual([]);
  });

  // contract-rule: renderer.4
  it('draws a new viz spec into the same element with update', async () => {
    const { el, handle, states } = draw(fixtureSpec('smoke-timeseries'));
    await waitForState(el, 'ready');
    act(() => handle.update(fixtureSpec('no-data')));
    await waitForState(el, 'no-data');
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    await waitForState(el, 'ready');
    expect(states.map((state) => state.state)).toEqual(['ready', 'no-data', 'ready']);
    expect(el.querySelectorAll('[_echarts_instance_]')).toHaveLength(1);
  });

  it('gives the same state no second onState after an update with the same viz spec', async () => {
    const { el, handle, states } = draw(fixtureSpec('smoke-timeseries'));
    await waitForState(el, 'ready');
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    await waitForState(el, 'ready');
    expect(states).toHaveLength(1);
  });

  // contract-rule: state.1
  it.each([
    ['the same chart', 'smoke-barchart'],
    ['a new chart', 'smoke-piechart'],
  ])('ignores a late finished event of the earlier spec after update, with %s', async (_name, next) => {
    const { el, handle } = draw(fixtureSpec('smoke-timeseries'));
    await waitFor(() => expect(el.querySelector('[_echarts_instance_]')).not.toBeNull());
    const earlier = chartOf(el);
    act(() => {
      handle.update(fixtureSpec(next));
      // React did not commit the new view yet, so this event comes from the draw of the earlier spec.
      earlier.trigger('finished');
      expect(el.getAttribute('data-viz-state')).toBe('rendering');
    });
    await waitForState(el, 'ready');
  });

  // contract-rule: renderer.5
  it('removes the chart and the attributes on destroy, and then update and setRefreshed do nothing', async () => {
    const el = withLayout(document.createElement('div'));
    el.style.width = '600px';
    document.body.appendChild(el);
    const onRefresh = jest.fn();
    const { handle, states } = draw(fixtureSpec('smoke-timeseries'), { onRefresh }, el);
    await waitForState(el, 'ready');
    expect(el.style.height).toBe('400px');
    // A busy refresh, so that only `destroy` stops its late result.
    await userEvent.click(within(el).getByRole('button', { name: /refresh/i }));
    act(() => handle.destroy());
    expect(el.childElementCount).toBe(0);
    expect(el.hasAttribute('data-viz-state')).toBe(false);
    expect(el.style.height).toBe('');
    act(() => {
      handle.update(fixtureSpec('no-data'));
      handle.setRefreshed(onRefresh.mock.calls[0][0].id, false, 'late');
    });
    expect(el.childElementCount).toBe(0);
    expect(states).toHaveLength(1);
  });

  it('destroys the first Renderer when a second render uses the same element', async () => {
    const el = sizedElement();
    const first = draw(fixtureSpec('smoke-timeseries'), {}, el);
    await waitForState(el, 'ready');
    const second = draw(fixtureSpec('no-data'), {}, el);
    await waitForState(el, 'no-data');
    act(() => first.handle.update(fixtureSpec('smoke-timeseries')));
    expect(el.getAttribute('data-viz-state')).toBe('no-data');
    expect(el.querySelectorAll('[_echarts_instance_]')).toHaveLength(0);
    expect(second.states.map((state) => state.state)).toEqual(['no-data']);
  });

  // contract-rule: renderer.5
  it.each([
    ['destroy', (handle: RenderHandle) => handle.destroy()],
    ['render again into el', (_handle: RenderHandle, el: HTMLElement) => draw(fixtureSpec('no-data'), {}, el)],
  ])('lets onState %s without a React error', async (_name, call) => {
    const el = sizedElement();
    let handle: RenderHandle | undefined;
    const onState = jest.fn(() => call(handle!, el));
    handle = render(el, fixtureSpec('no-data'), { onState });
    handles.push(handle);
    await waitFor(() => expect(onState).toHaveBeenCalledTimes(1));
    expect(consoleError).not.toHaveBeenCalledWith(expect.stringMatching(/synchronously unmount a root/));
  });

  // contract-rule: renderer.10
  it('fills el and follows a size change', async () => {
    const { el } = draw(fixtureSpec('smoke-timeseries'));
    await waitForState(el, 'ready');
    expect(chartOf(el).getWidth()).toBe(600);
    el.style.width = '500px';
    resize();
    await waitFor(() => expect(chartOf(el).getWidth()).toBe(500));
  });

  // contract-rule: renderer.10
  it('sets no height on an el that is not in the document, so a later stylesheet height applies', async () => {
    const el = withLayout(document.createElement('div'));
    el.style.width = '600px';
    draw(fixtureSpec('smoke-timeseries'), {}, el);
    expect(el.style.height).toBe('');
    // A stylesheet height: jsdom has no layout, so the test gives `clientHeight`.
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 250 });
    document.body.appendChild(el);
    resize();
    expect(el.style.height).toBe('');
    // The box of the chart. The legend takes a part of it.
    await waitFor(() => expect((el.firstElementChild as HTMLElement).style.height).toBe('250px'));
  });

  // contract-rule: renderer.10
  it('sets no height on a hidden el, so its stylesheet height applies when it shows', async () => {
    const el = withLayout(document.createElement('div'));
    el.style.width = '600px';
    el.style.display = 'none';
    document.body.appendChild(el);
    draw(fixtureSpec('smoke-timeseries'), {}, el);
    expect(el.style.height).toBe('');
    // A stylesheet height: jsdom has no layout, so the test gives `clientHeight`.
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 250 });
    el.style.display = '';
    resize();
    expect(el.style.height).toBe('');
    await waitFor(() => expect((el.firstElementChild as HTMLElement).style.height).toBe('250px'));
  });

  // contract-rule: renderer.10
  it('sets defaultHeightPx on an el with no height when it goes into the document', () => {
    const el = withLayout(document.createElement('div'));
    el.style.width = '600px';
    const { handle } = draw(fixtureSpec('smoke-timeseries'), {}, el);
    document.body.appendChild(el);
    resize();
    expect(el.style.height).toBe('400px');
    act(() => handle.destroy());
    expect(el.style.height).toBe('');
  });

  it('keeps on destroy a height that the App set after render', () => {
    const el = withLayout(document.createElement('div'));
    el.style.width = '600px';
    document.body.appendChild(el);
    const { handle } = draw(fixtureSpec('smoke-timeseries'), {}, el);
    expect(el.style.height).toBe('400px');
    el.style.height = '250px';
    act(() => handle.destroy());
    expect(el.style.height).toBe('250px');
  });

  it('asks the App for the brushed time range', async () => {
    const spec = fixtureSpec('prometheus-line');
    const { from, to } = (spec.data as { range: { from: number; to: number } }).range;
    const onRefresh = jest.fn();
    const { el } = draw(spec, { onRefresh });
    await waitForState(el, 'ready');
    act(() => {
      chartOf(el).trigger('brushend', { areas: [{ coordRange: [from + 60_000, to - 60_000] }] });
    });
    expect(onRefresh.mock.calls).toEqual([
      [{ id: expect.any(String), cause: 'timeRange', from: String(from + 60_000), to: String(to - 60_000) }],
    ]);
    expect(within(el).getByRole('button', { name: 'Refresh' })).toBeDisabled();
  });

  // contract-rule: renderer.46
  it('moves the x axis during a pan with onRefresh, asks the App one time, and puts the axis back on a failure', async () => {
    const spec = fixtureSpec('prometheus-line');
    const { from, to } = (spec.data as { range: { from: number; to: number } }).range;
    const onRefresh = jest.fn();
    const { el, handle } = draw(spec, { onRefresh });
    await waitForState(el, 'ready');
    const chart = chartOf(el);
    const axis = () => (chart.getOption().xAxis as Array<{ min: number; max: number }>)[0];

    dragXAxis(chart, 120, chart.getHeight());
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // Past the start of the data: the pan has no ends.
    expect(axis().min).toBeLessThan(from);
    expect(axis().max - axis().min).toBeCloseTo(to - from, -1);

    act(() => handle.setRefreshed(onRefresh.mock.calls[0][0].id, false, 'bad_data: parse error'));
    expect(axis()).toEqual(expect.objectContaining({ min: from, max: to }));
  });

  // Issue #559: the y-axis pan is a local view of the chart.
  it('moves the y axis with a drag of its labels, and does not ask the App', async () => {
    const onRefresh = jest.fn();
    const { el } = draw(fixtureSpec('prometheus-line'), { onRefresh });
    await waitForState(el, 'ready');
    const chart = chartOf(el);
    const axis = () => (chart.getOption().yAxis as Array<{ min: number; max: number }>)[0];
    const before = axis();

    dragYAxis(chart, 60);
    expect(axis().min).toBeGreaterThan(before.min);
    expect(axis().max - axis().min).toBeCloseTo(before.max - before.min, 6);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  // The busy state and its end are in one render, so the chart never sees the busy state.
  it.each<[string, (handle: RenderHandle, id: string) => void]>([
    [
      'throws',
      () => {
        throw new Error('no network');
      },
    ],
    ['calls setRefreshed with a failure', (handle, id) => handle.setRefreshed(id, false, 'bad_data')],
  ])('puts the x axis back after a pan when onRefresh %s before it returns', async (_name, fail) => {
    const spec = fixtureSpec('prometheus-line');
    const { from, to } = (spec.data as { range: { from: number; to: number } }).range;
    const onRefresh = jest.fn((request: { id: string }) => fail(drawn.handle, request.id));
    const drawn = draw(spec, { onRefresh });
    await waitForState(drawn.el, 'ready');
    const chart = chartOf(drawn.el);

    dragXAxis(chart, 120, chart.getHeight());
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from, max: to })]);
  });

  it('zooms within the supplied data without an App refresh callback', async () => {
    const spec = fixtureSpec('prometheus-line');
    const { from, to } = (spec.data as { range: { from: number; to: number } }).range;
    const { el } = draw(spec);
    await waitForState(el, 'ready');
    const chart = chartOf(el);
    act(() => chart.trigger('brushend', { areas: [{ coordRange: [from + 120_000, to - 120_000] }] }));
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from + 120_000, max: to - 120_000 })]);

    expect(within(el).queryByRole('button', { name: 'Reset time range' })).not.toBeInTheDocument();
  });

  // contract-rule: renderer.73
  // contract-rule: renderer.75
  // contract-rule: delivery.30
  it('keeps local zoom out centered and stops a pan at the end of the data', async () => {
    const spec = fixtureSpec('prometheus-line');
    const { from, to } = (spec.data as { range: { from: number; to: number } }).range;
    const { el } = draw(spec);
    await waitForState(el, 'ready');
    const chart = chartOf(el);
    act(() => chart.trigger('brushend', { areas: [{ coordRange: [from + 180_000, to - 360_000] }] }));
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from + 180_000, max: to - 360_000 })]);
    expect(doubleClickPlot(chart)).toBe(true);
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from, max: to - 180_000 })]);

    // The chart draws once for the drag, on release, and the pan stops at the end of the data also.
    const setOption = jest.spyOn(chart, 'setOption');
    dragXAxis(chart, -600, chart.getHeight());
    expect((setOption.mock.calls[0][0] as { xAxis: unknown }).xAxis).toEqual([
      expect.objectContaining({ min: from + 180_000, max: to }),
    ]);
    setOption.mockRestore();
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from + 180_000, max: to })]);
    dragXAxis(chart, 600, chart.getHeight());
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from, max: to - 180_000 })]);
    expect(doubleClickPlot(chart)).toBe(true);
    expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: from, max: to - 180_000 })]);
  });

  describe('data outside the time range', () => {
    const first = 1790352600000;
    const last = 1790353440000;
    const zoomButton = (el: HTMLElement) => within(el).queryByRole('button', { name: 'Zoom to data' });
    const specOf = (from: number, to: number) => {
      const spec = fixtureSpec('prometheus-line');
      return { ...spec, data: { ...(spec.data as object), range: { from, to } } };
    };
    const nextDay = () => specOf(first + 24 * 3_600_000, last + 24 * 3_600_000);

    it('zooms from an empty part of the supplied range to the data in that range', async () => {
      const { el } = draw(specOf(first + 60_000, last + 60_000));
      await waitForState(el, 'ready');
      const chart = chartOf(el);
      expect(zoomButton(el)).not.toBeInTheDocument();

      act(() => chart.trigger('brushend', { areas: [{ coordRange: [last + 1000, last + 30_000] }] }));
      await userEvent.click(zoomButton(el)!);

      expect(chart.getOption().xAxis).toEqual([expect.objectContaining({ min: first + 60_000, max: last })]);
      expect(zoomButton(el)).not.toBeInTheDocument();
    });

    it('shows only the message when the supplied range has no data, because the zoom stops at its ends', async () => {
      const { el } = draw(nextDay());
      await waitForState(el, 'ready');

      expect(within(el).getByText('Data outside time range')).toBeVisible();
      expect(zoomButton(el)).not.toBeInTheDocument();
    });

    it('asks the App for the range of the data, and disables the button while the App is busy', async () => {
      const onRefresh = jest.fn();
      const { el, handle } = draw(nextDay(), { onRefresh });
      await waitForState(el, 'ready');

      await userEvent.click(zoomButton(el)!);
      expect(onRefresh.mock.calls).toEqual([
        [{ id: expect.any(String), cause: 'timeRange', from: String(first), to: String(last) }],
      ]);
      expect(zoomButton(el)).toBeDisabled();

      act(() => handle.setRefreshed(onRefresh.mock.calls[0][0].id, false, 'bad_data: parse error'));
      expect(zoomButton(el)).toBeEnabled();
    });
  });

  // contract-rule: renderer.13
  it.each(
    fixtureSets().flatMap(
      (set) =>
        [
          [set, 'without onRefresh', {}],
          [set, 'with onRefresh', { onRefresh: jest.fn() }],
        ] as Array<[string, string, RenderOptions]>
    )
  )('shows no panel editor for %s %s: no input of options or field config', async (set, _mode, options) => {
    const { el } = draw(fixtureSpec(set), options);
    await waitFor(() => expect(el.getAttribute('data-viz-state')).not.toBe('rendering'));
    for (const role of ['textbox', 'checkbox', 'switch', 'combobox', 'spinbutton', 'slider', 'radio'] as const) {
      expect([role, within(el).queryAllByRole(role)]).toEqual([role, []]);
    }
  });
});

describe('refresh', () => {
  // contract-rule: refresh.1
  it('shows Refresh and the time picker only with onRefresh', async () => {
    const without = draw(fixtureSpec('smoke-timeseries'));
    await waitForState(without.el, 'ready');
    expect(within(without.el).queryByRole('button', { name: /refresh/i })).toBeNull();

    const withRefresh = draw(fixtureSpec('smoke-timeseries'), { onRefresh: jest.fn() });
    await waitForState(withRefresh.el, 'ready');
    expect(within(withRefresh.el).getByRole('button', { name: /refresh/i })).toBeInTheDocument();
    expect(within(withRefresh.el).getByTestId(/TimePicker Open Button/i)).toBeInTheDocument();
  });

  it('gives the chart the height of el minus the bar', async () => {
    const { el } = draw(fixtureSpec('smoke-timeseries'), { onRefresh: jest.fn() });
    await waitForState(el, 'ready');
    // In the root of the Renderer, the box of the chart is after the bar. The legend takes a part of it.
    const root = el.firstElementChild as HTMLElement;
    expect(root.style.height).toBe('300px');
    expect((root.lastElementChild as HTMLElement).style.height).toBe(`${300 - TOOLBAR_HEIGHT_PX}px`);
  });

  // contract-rule: refresh.2
  // contract-rule: refresh.4
  // contract-rule: refresh.5
  it('calls onRefresh, is busy with the old chart, and shows the result of setRefreshed', async () => {
    const onRefresh = jest.fn();
    const { el, handle } = draw(fixtureSpec('smoke-timeseries'), { onRefresh });
    await waitForState(el, 'ready');
    await userEvent.click(within(el).getByRole('button', { name: /refresh/i }));
    expect(onRefresh).toHaveBeenCalledWith({ id: expect.any(String), cause: 'refresh' });
    const fieldset = el.querySelector('fieldset')!;
    expect(fieldset).toBeDisabled();
    expect(el.querySelector('[_echarts_instance_]')).not.toBeNull();

    act(() => handle.setRefreshed(onRefresh.mock.calls[0][0].id, false, 'bad_data: parse error'));
    expect(fieldset).not.toBeDisabled();
    expect(within(el).getByRole('status').textContent).toBe('Refresh failed: bad_data: parse error');

    await userEvent.click(within(el).getByRole('button', { name: /refresh/i }));
    expect(within(el).getByRole('status').textContent).toBe('');
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    expect(fieldset).not.toBeDisabled();
  });

  // contract-rule: refresh.3
  it('calls onRefresh with a relative range for a quick range of the time picker', async () => {
    const onRefresh = jest.fn();
    const { el } = draw(fixtureSpec('smoke-timeseries'), { onRefresh });
    await waitForState(el, 'ready');
    await userEvent.click(within(el).getByTestId(/TimePicker Open Button/i));
    await userEvent.click(await screen.findByText('6 hours'));
    expect(onRefresh).toHaveBeenCalledWith({ id: expect.any(String), cause: 'timeRange', from: 'now-6h', to: 'now' });
  });

  it('omits time navigation and zoom buttons from the picker', async () => {
    const { el } = draw(fixtureSpec('smoke-timeseries'), { onRefresh: jest.fn() });
    await waitForState(el, 'ready');
    expect(within(el).getByTestId(/TimePicker Open Button/i)).toBeVisible();
    expect(within(el).queryByRole('button', { name: 'Reset time range' })).not.toBeInTheDocument();
    expect(within(el).queryByRole('button', { name: /move time range backwards/i })).not.toBeInTheDocument();
    expect(within(el).queryByRole('button', { name: /move time range forwards/i })).not.toBeInTheDocument();
    expect(within(el).queryByRole('button', { name: /zoom out time range/i })).not.toBeInTheDocument();
  });
});

describe('the title', () => {
  const titleOf = (spec: Record<string, unknown>) => (spec.panel as { title: string }).title;
  /** The box of the chart: the last child of the root of the Renderer. */
  const chartBox = (el: HTMLElement) => (el.firstElementChild as HTMLElement).lastElementChild as HTMLElement;

  // contract-rule: renderer.88
  it('shows panel.title above the chart as text, also when the title has markup', async () => {
    const spec = fixtureSpec('title');
    expect(titleOf(spec)).toMatch(/<b>/);
    const { el } = draw(spec);
    await waitForState(el, 'ready');
    const heading = within(el).getByRole('heading', { level: 2 });
    expect(heading.textContent).toBe(titleOf(spec));
    expect(heading.querySelector('*')).toBeNull();
    // The title is before the box of the chart.
    expect(heading.compareDocumentPosition(chartBox(el)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // contract-rule: renderer.88
  it('cuts a wide title with an ellipsis and shows the full title on hover', async () => {
    const spec = fixtureSpec('title');
    (spec.panel as { title: string }).title = 'A very long title '.repeat(20);
    const { el } = draw(spec, {}, sizedElement(200, 300));
    await waitForState(el, 'ready');
    const heading = within(el).getByRole('heading', { level: 2 });
    // jsdom has no layout, so the test checks the styles that cut the text, not its width.
    expect(heading).toHaveStyle({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    expect(heading).toHaveAttribute('title', titleOf(spec));
  });

  // contract-rule: renderer.88
  it.each([
    ['without onRefresh', {}, 300 - TITLE_HEIGHT_PX],
    ['with onRefresh', { onRefresh: jest.fn() }, 300 - TOOLBAR_HEIGHT_PX - TITLE_HEIGHT_PX],
  ])('gives the chart the height of el minus the title %s', async (_mode, options: RenderOptions, height) => {
    const { el } = draw(fixtureSpec('title'), options);
    await waitForState(el, 'ready');
    expect((el.firstElementChild as HTMLElement).style.height).toBe('300px');
    expect(chartBox(el).style.height).toBe(`${height}px`);
  });

  // contract-rule: renderer.88
  it.each([
    ['no panel.title', undefined],
    ['an empty panel.title', ''],
  ])('shows no title and gives the chart the full height for %s', async (_name, title) => {
    const spec = fixtureSpec('title');
    (spec.panel as { title?: string }).title = title;
    const { el } = draw(spec);
    await waitForState(el, 'ready');
    expect(within(el).queryByRole('heading')).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');
  });
});

// `delivery.41`: `toolbarEnd` follows each check of `delivery.31` for `toolbarStart`.
describe.each([
  ['toolbarStart', 'start'],
  ['toolbarEnd', 'end'],
] as const)('the toolbar with %s', (option, place) => {
  // In the root of the Renderer, the box of the chart is after the bar and the title.
  const chartBox = (el: HTMLElement) => (el.firstElementChild as HTMLElement).lastElementChild as HTMLElement;
  const slotOf = (el: HTMLElement) => within(el).queryByTestId(`renderer-toolbar-${place}`);

  /** An element of the App with one button, as `toolbarStart` or `toolbarEnd`. */
  function appElement(): HTMLElement {
    const start = document.createElement('div');
    start.id = 'app-controls';
    start.innerHTML = '<button type="button">Chart: Time series</button>';
    return start;
  }

  // contract-rule: renderer.79
  it(`is above the title and the chart, and shows only with onRefresh or ${option}`, async () => {
    const neither = draw(fixtureSpec('title'));
    await waitForState(neither.el, 'ready');
    expect(slotOf(neither.el)).toBeNull();
    expect(chartBox(neither.el).style.height).toBe(`${300 - TITLE_HEIGHT_PX}px`);

    const start = appElement();
    const { el } = draw(fixtureSpec('title'), { [option]: start });
    await waitForState(el, 'ready');
    const heading = within(el).getByRole('heading', { level: 2 });
    expect(start.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chartBox(el).style.height).toBe(`${300 - TOOLBAR_HEIGHT_PX - TITLE_HEIGHT_PX}px`);
  });

  // contract-rule: renderer.82
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('takes no height with no onRefresh while the element is empty, and follows its children', async () => {
    const start = document.createElement('div');
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(el, 'ready');
    expect(slotOf(el)).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');

    act(() => start.appendChild(document.createElement('button')));
    await waitFor(() => expect(el.contains(start)).toBe(true));
    expect(chartBox(el).style.height).toBe(`${300 - TOOLBAR_HEIGHT_PX}px`);

    act(() => start.replaceChildren());
    await waitFor(() => expect(slotOf(el)).toBeNull());
    expect(chartBox(el).style.height).toBe('300px');
  });

  // contract-rule: renderer.82
  it('shows with onRefresh also while the element is empty', async () => {
    const { el } = draw(fixtureSpec('prometheus-line'), {
      [option]: document.createElement('div'),
      onRefresh: jest.fn(),
    });
    await waitForState(el, 'ready');
    expect(slotOf(el)).toBeInTheDocument();
  });

  // contract-rule: renderer.83
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('gives the chart the height that the bar leaves, also after the bar grows', async () => {
    const start = appElement();
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(el, 'ready');
    expect(chartBox(el).style.height).toBe(`${300 - TOOLBAR_HEIGHT_PX}px`);

    // jsdom has no layout, so the bar reports the height that its new content would give.
    const bar = slotOf(el)!.parentElement!;
    const original = HTMLElement.prototype.getBoundingClientRect;
    const spy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return this === bar ? ({ height: 64 } as DOMRect) : original.call(this);
    });
    resize();
    expect(chartBox(el).style.height).toBe(`${300 - 64}px`);
    spy.mockRestore();
  });

  // contract-rule: renderer.84
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('moves an element from the document, does not change it, and shows the children that the App changes', async () => {
    const start = appElement();
    const elsewhere = document.createElement('section');
    elsewhere.appendChild(start);
    document.body.appendChild(elsewhere);
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(el, 'ready');
    expect(el.contains(start)).toBe(true);
    expect(elsewhere.childNodes).toHaveLength(0);
    expect(start.id).toBe('app-controls');
    expect(start.attributes).toHaveLength(1);
    act(() => {
      start.innerHTML = '<button type="button">Chart: Bar chart</button>';
    });
    expect(within(el).getByRole('button', { name: 'Chart: Bar chart' })).toBeInTheDocument();
  });

  // contract-rule: renderer.85
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it(`does not use a ${option} that is not an element, and writes the error`, async () => {
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: 'controls' as unknown as HTMLElement });
    await waitForState(el, 'ready');
    expect(slotOf(el)).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');
    expect(consoleError).toHaveBeenCalledWith('grafana-viz:', expect.any(TypeError));
  });

  // contract-rule: renderer.85
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it(`takes a null ${option} as no element, with no error`, async () => {
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: null });
    await waitForState(el, 'ready');
    expect(slotOf(el)).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');
    expect(consoleError).not.toHaveBeenCalledWith('grafana-viz:', expect.anything());
  });

  // contract-rule: renderer.85
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it.each([
    ['is el', (el: HTMLElement) => el],
    ['contains el', (el: HTMLElement) => el.parentElement!],
  ])(`does not use a ${option} that %s, and writes the error`, async (_, startOf) => {
    const el = sizedElement();
    const parent = document.createElement('div');
    parent.appendChild(el);
    document.body.appendChild(parent);
    const start = startOf(el);
    expect(() => draw(fixtureSpec('prometheus-line'), { [option]: start }, el)).not.toThrow();
    await waitForState(el, 'ready');
    expect(slotOf(el)).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');
    expect(consoleError).toHaveBeenCalledWith('grafana-viz:', expect.any(TypeError));
    parent.remove();
  });

  // contract-rule: renderer.86
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('takes the element out on destroy, with its children', async () => {
    const start = appElement();
    const { el, handle } = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(el, 'ready');
    act(() => handle.destroy());
    expect(start.parentNode).toBeNull();
    expect(el.contains(start)).toBe(false);
    expect(start.id).toBe('app-controls');
    expect(start.attributes).toHaveLength(1);
    expect(start.textContent).toBe('Chart: Time series');
  });

  // contract-rule: renderer.86
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('leaves the element in the toolbar of another handle on destroy', async () => {
    const start = appElement();
    const first = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(first.el, 'ready');
    const second = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(second.el, 'ready');
    expect(second.el.contains(start)).toBe(true);
    act(() => first.handle.destroy());
    expect(second.el.contains(start)).toBe(true);
    expect(start.textContent).toBe('Chart: Time series');
  });

  // contract-rule: renderer.84
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it('keeps the element in the toolbar after update', async () => {
    const start = appElement();
    const { el, handle } = draw(fixtureSpec('prometheus-line'), { [option]: start });
    await waitForState(el, 'ready');
    act(() => handle.update(fixtureSpec('no-data')));
    await waitForState(el, 'no-data');
    expect(slotOf(el)?.contains(start)).toBe(true);
  });

  // contract-rule: renderer.80
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it.each([
    ['prometheus-line', 'ready'],
    ['no-data', 'no-data'],
    ['error-invalid-spec', 'error'],
    ['error-all-queries-failed', 'error'],
  ] as const)('shows the element, and Refresh with onRefresh, in the state of %s', async (set, state) => {
    for (const onRefresh of [undefined, jest.fn()]) {
      const start = appElement();
      const { el } = draw(fixtureSpec(set), { [option]: start, onRefresh });
      await waitForState(el, state);
      expect(slotOf(el)?.contains(start)).toBe(true);
      const refresh = within(el).queryByRole('button', { name: /refresh/i });
      expect(refresh !== null).toBe(onRefresh !== undefined);
    }
  });

  // contract-rule: renderer.80
  // contract-rule: delivery.31
  // contract-rule: delivery.41
  it.each([
    ['error-invalid-spec', false],
    ['error-unsupported-spec-version', false],
    ['error-unsupported-panel-type', true],
    ['error-all-queries-failed', true],
  ] as const)('in the error state of %s, shows the time picker: %s', async (set, shows) => {
    const { el } = draw(fixtureSpec(set), { [option]: appElement(), onRefresh: jest.fn() });
    await waitForState(el, 'error');
    expect(within(el).getByRole('button', { name: /refresh/i })).toBeInTheDocument();
    expect(within(el).queryByTestId(/TimePicker Open Button/i) !== null).toBe(shows);
  });

  it('keeps the controls of the App enabled while a refresh is busy', async () => {
    const start = appElement();
    const { el } = draw(fixtureSpec('prometheus-line'), { [option]: start, onRefresh: jest.fn() });
    await waitForState(el, 'ready');
    await userEvent.click(within(el).getByRole('button', { name: /refresh/i }));
    expect(within(el).getByRole('button', { name: /refresh/i })).toBeDisabled();
    expect(within(start).getByRole('button')).toBeEnabled();
  });
});

describe('the place in the toolbar', () => {
  const chartBox = (el: HTMLElement) => (el.firstElementChild as HTMLElement).lastElementChild as HTMLElement;
  const endOf = (el: HTMLElement) => within(el).queryByTestId('renderer-toolbar-end');
  const following = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  function appElement(label = 'Save'): HTMLElement {
    const element = document.createElement('div');
    element.id = `app-${label}`;
    element.innerHTML = `<button type="button">${label}</button>`;
    return element;
  }

  // contract-rule: renderer.81
  it('puts the element at the start, lets it give up width first, and keeps the time controls whole', async () => {
    const start = appElement('Chart');
    const { el } = draw(fixtureSpec('prometheus-line'), { toolbarStart: start, onRefresh: jest.fn() });
    await waitForState(el, 'ready');
    const refresh = within(el).getByRole('button', { name: /refresh/i });
    const slot = within(el).getByTestId('renderer-toolbar-start');
    expect(following(start, refresh)).toBe(true);
    expect(slot).toHaveStyle({ flexShrink: String(FIRST_SHRINK), overflow: 'hidden' });
    expect(getComputedStyle(slot).minWidth).toMatch(/^0(px)?$/);
    expect(refresh.closest('fieldset')).toHaveStyle({ flexShrink: '0' });
    expect(start.parentElement?.parentElement).toHaveStyle({ flexWrap: 'nowrap' });
  });

  // contract-rule: renderer.113
  // contract-rule: delivery.41
  it('puts toolbarEnd after the time controls and toolbarStart before them, and shrinks toolbarStart first', async () => {
    const start = appElement('Chart');
    const end = appElement();
    const { el } = draw(fixtureSpec('prometheus-line'), { toolbarStart: start, toolbarEnd: end, onRefresh: jest.fn() });
    await waitForState(el, 'ready');
    const refresh = within(el).getByRole('button', { name: /refresh/i });
    const picker = within(el).getByTestId(/TimePicker Open Button/i);
    expect(following(start, picker)).toBe(true);
    expect(following(refresh, end)).toBe(true);
    const controls = refresh.closest('fieldset')!;
    expect(following(controls, end)).toBe(true);
    expect(endOf(el)).toHaveStyle({ flexShrink: '1', flexGrow: '0', minWidth: '0' });
    expect(within(el).getByTestId('renderer-toolbar-start')).toHaveStyle({ flexShrink: String(FIRST_SHRINK) });
  });

  // contract-rule: renderer.114
  // contract-rule: delivery.41
  it('takes no height with no onRefresh while both elements are empty, and shows for a child of toolbarEnd', async () => {
    const start = document.createElement('div');
    const end = document.createElement('div');
    const { el } = draw(fixtureSpec('prometheus-line'), { toolbarStart: start, toolbarEnd: end });
    await waitForState(el, 'ready');
    expect(endOf(el)).toBeNull();
    expect(chartBox(el).style.height).toBe('300px');

    act(() => end.appendChild(document.createElement('button')));
    await waitFor(() => expect(endOf(el)?.contains(end)).toBe(true));
    expect(chartBox(el).style.height).toBe(`${300 - TOOLBAR_HEIGHT_PX}px`);

    act(() => end.replaceChildren());
    await waitFor(() => expect(endOf(el)).toBeNull());
    expect(chartBox(el).style.height).toBe('300px');
  });

  // contract-rule: renderer.115
  // contract-rule: delivery.41
  it('uses an element given as toolbarStart and toolbarEnd at the start only, and writes the error', async () => {
    const both = appElement();
    let drawn: ReturnType<typeof draw> | undefined;
    expect(
      () => (drawn = draw(fixtureSpec('prometheus-line'), { toolbarStart: both, toolbarEnd: both }))
    ).not.toThrow();
    await waitForState(drawn!.el, 'ready');
    expect(within(drawn!.el).getByTestId('renderer-toolbar-start').contains(both)).toBe(true);
    expect(endOf(drawn!.el)).toBeNull();
    expect(consoleError).toHaveBeenCalledWith('grafana-viz:', expect.any(TypeError));
  });

  // contract-rule: renderer.115
  // contract-rule: delivery.41
  it.each([
    ['toolbarEnd in toolbarStart', true],
    ['toolbarStart in toolbarEnd', false],
  ])('does not use %s as toolbarEnd, does not move the child, and writes the error', async (_, endInStart) => {
    const outer = appElement();
    const inner = appElement();
    outer.appendChild(inner);
    const [toolbarStart, toolbarEnd] = endInStart ? [outer, inner] : [inner, outer];
    let drawn: ReturnType<typeof draw> | undefined;
    expect(() => (drawn = draw(fixtureSpec('prometheus-line'), { toolbarStart, toolbarEnd }))).not.toThrow();
    await waitForState(drawn!.el, 'ready');
    expect(inner.parentNode).toBe(endInStart ? outer : within(drawn!.el).getByTestId('renderer-toolbar-start'));
    expect(endOf(drawn!.el)).toBeNull();
    expect(consoleError).toHaveBeenCalledWith('grafana-viz:', expect.any(TypeError));
  });
});
