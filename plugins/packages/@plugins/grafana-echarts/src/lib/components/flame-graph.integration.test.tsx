import { type DataFrame, FieldType, toDataFrame } from '@grafana/data';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type EChartsType } from 'echarts';
import { getChart } from 'test/canvas';
import { cloneElement } from 'react';
import { getComponent, getSeriesCanvasEvents, height, waitForFinished, width } from 'test/panel';
import { clickAt, dispatch, DISPATCH_SETTLE_MS, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

const frameWith = (level: number[], value: number[], label: string[], self = value): DataFrame =>
  toDataFrame({
    meta: { preferredVisualisationType: 'flamegraph' },
    fields: [
      { name: 'level', type: FieldType.number, values: level },
      { name: 'value', type: FieldType.number, values: value, config: { unit: 'ms' } },
      { name: 'self', type: FieldType.number, values: self, config: { unit: 'ms' } },
      { name: 'label', type: FieldType.string, values: label },
    ],
  });

const LABELS = ['total', 'render', 'draw', 'paint', 'io'];
const profile = (value = [1000, 600, 400, 30, 300], label = LABELS) =>
  frameWith([0, 1, 2, 2, 1], value, label, [100, 170, 400, 30, 300]);
const chain = (levels: number) =>
  frameWith([...Array(levels).keys()], Array(levels).fill(1), Array(levels).fill('recurse'));
/** A root with a chain of frames for each count of levels, side by side. The frames of chain n are named `b<n>`. */
const branches = (...counts: number[]) => {
  const rows = counts.flatMap((levels, n) => Array.from({ length: levels }, (_, row) => ({ level: row + 1, n })));
  return frameWith(
    [0, ...rows.map(({ level }) => level)],
    [counts.length, ...rows.map(() => 1)],
    ['total', ...rows.map(({ n }) => `b${n}`)]
  );
};

const panel = (frame: DataFrame, options: Partial<PanelOptions>) =>
  getComponent([frame], 'flamegraph', options, {}, {}, 'hierarchy');

const renderPanel = async (frame = profile(), options: Partial<PanelOptions> = {}) => {
  let element = panel(frame, options);
  const { container, rerender } = render(element);
  const chart = getChart(container).chart!;
  const show = async (next: typeof element) => {
    element = next;
    await act(async () => rerender(element));
    await waitForFinished(chart);
  };
  const paintedLabels = async () =>
    (await getSeriesCanvasEvents(container)).defaultEvents
      .filter(({ type }) => type === 'fillText')
      .map(({ props }) => props.text)
      .sort();
  await waitForFinished(chart);
  return {
    chart,
    paintedLabels,
    refresh: (next: DataFrame, nextOptions = options) => show(panel(next, nextOptions)),
    resize: (size: { width?: number; height?: number }) =>
      show(cloneElement(element, {}, cloneElement(element.props.children, size))),
  };
};

interface SeriesData {
  count: () => number;
  getName: (index: number) => string;
  getItemGraphicEl: (index: number) => DrawnElement;
}
interface DrawnElement {
  shape: { x: number; y: number; width: number };
  style: { fill: string; x?: number; align?: string };
  isGroup?: boolean;
  incremental?: number;
  childAt: (index: number) => DrawnElement;
}

const drawnRects = (chart: EChartsType) => {
  const internals = chart as unknown as {
    getModel: () => { getSeriesByIndex: (index: number) => { getData: () => SeriesData } };
  };
  const data = internals.getModel().getSeriesByIndex(0).getData();
  return Array.from({ length: data.count() }, (_, index) => {
    const drawn = data.getItemGraphicEl(index);
    const [rect, label] = drawn.isGroup ? [drawn.childAt(0), drawn.childAt(1)] : [drawn];
    return { name: data.getName(index), rect, label };
  });
};
const drawnFrames = (chart: EChartsType) =>
  drawnRects(chart).map(({ name, rect: { shape } }) => ({ name, x: shape.x, y: shape.y, width: shape.width }));
const frameOf = (chart: EChartsType, name: string) => drawnFrames(chart).find((frame) => frame.name === name)!;
const labelOf = (chart: EChartsType, name: string) => {
  const { x, align } = drawnRects(chart).find((frame) => frame.name === name)!.label!.style;
  return [x, align];
};

const click = async (chart: EChartsType, name: string) => {
  const { x, y, width } = frameOf(chart, name);
  await dispatch(chart, 'mousemove', x + width / 2, y + 10);
  await clickAt(chart, x + width / 2, y + 10);
  await waitForFinished(chart);
};

const resetButton = () => screen.queryByRole('button', { name: 'Reset zoom' });
const pinnedTooltip = () => screen.queryByRole('button', { name: 'Close' });

describe('flame graph', () => {
  it('focuses a clicked frame, and pins the tooltip on a click of the focused frame', async () => {
    const { chart } = await renderPanel();
    expect(resetButton()).toBeNull();

    await click(chart, 'render');
    expect(frameOf(chart, 'render').width).toBe(399);
    expect(frameOf(chart, 'io')).toBeUndefined();
    expect(pinnedTooltip()).toBeNull();

    await click(chart, 'render');
    expect(pinnedTooltip()).toBeInTheDocument();
  });

  it('focuses a clicked frame with the root at the bottom, and keeps the focus when the direction changes', async () => {
    const { chart, refresh } = await renderPanel(profile(), { flameGraphDirection: 'rootAtBottom' });
    const rows = () => drawnFrames(chart).map(({ name, y, width }) => [name, y, Math.round(width)]);

    await click(chart, 'render');
    expect(rows()).toEqual([
      ['total', 239, 399],
      ['render', 217, 399],
      ['draw', 195, 266],
      ['paint', 195, 19],
    ]);

    await refresh(profile(), { flameGraphDirection: 'rootAtTop' });
    expect(rows()).toEqual([
      ['total', 0, 399],
      ['render', 22, 399],
      ['draw', 44, 266],
      ['paint', 44, 19],
    ]);
  });

  it('draws the start again after a reset and after a click on the root, with no label of the zoom', async () => {
    const { chart, paintedLabels } = await renderPanel();
    const start = drawnFrames(chart);

    await click(chart, 'paint');
    expect(await paintedLabels()).toEqual(['paint', 'render', 'total']);
    await userEvent.click(resetButton()!);
    await waitForFinished(chart);
    expect(drawnFrames(chart)).toEqual(start);
    expect(await paintedLabels()).toEqual(['draw', 'io', 'render', 'total']);

    await click(chart, 'draw');
    await click(chart, 'total');
    expect(drawnFrames(chart)).toEqual(start);
    expect(resetButton()).toBeNull();
  });

  it('keeps the focus on a refresh and a resize, and drops it when the data has no such frame', async () => {
    const { chart, refresh, resize } = await renderPanel();
    await click(chart, 'render');

    await refresh(profile([1100, 500, 450, 10, 600]));
    expect(frameOf(chart, 'render').width).toBe(399);
    await resize({ width: 700 });
    expect(frameOf(chart, 'render').width).toBe(699);
    expect(resetButton()).toBeInTheDocument();

    await refresh(profile(undefined, ['total', 'other', 'draw', 'paint', 'io']));
    expect(drawnFrames(chart).map(({ name }) => name)).toEqual(['total', 'other', 'draw', 'paint', 'io']);
    expect(resetButton()).toBeNull();
  });

  it('writes the end of a cut name, the name after a zoom, and the full symbol after a change of the option', async () => {
    const symbol = 'github.com/grafana/app/render.(*Panel).Draw';
    const frame = frameWith([0, 1, 1], [1000, 150, 850], ['total', symbol, 'io']);
    const options: Partial<PanelOptions> = { flameGraphSymbolLabel: 'name', flameGraphTextAlign: 'right' };
    const { chart, paintedLabels, refresh } = await renderPanel(frame, options);
    expect(await paintedLabels()).toEqual(['el).Draw', 'io', 'total']);
    expect(labelOf(chart, symbol)).toEqual([55.5, 'right']);
    await dispatch(chart, 'mousemove', 30, 32);
    expect(tooltipText()).toContain(symbol);

    await click(chart, symbol);
    expect(await paintedLabels()).toEqual(['render.(*Panel).Draw', 'total']);
    expect(labelOf(chart, symbol)).toEqual([4.5, undefined]);

    await refresh(frame, { ...options, flameGraphSymbolLabel: 'full' });
    expect(await paintedLabels()).toEqual([symbol, 'total']);
  });

  it.each([
    ['toString', 53],
    ['__proto__', 66],
  ])('writes all of %s as the end of a cut name, also when the text cache of ECharts is full', async (end, width) => {
    const method = frameWith([0, 1, 1], [400, width, 400 - width], ['total', `java/lang/Object.${end}`, 'io']);
    // More names than the 500 texts that the cache holds.
    const rows = [...Array(540).keys()];
    const levels = rows.map((row) => row % 30);
    const names = rows.map((row) => `main.functionWithALongName${row}`);
    const { paintedLabels, refresh } = await renderPanel();
    for (let draw = 0; draw < 2; draw++) {
      await refresh(frameWith(levels, Array(540).fill(1), names));
      await refresh(method, { flameGraphTextAlign: 'right' });
      expect(await paintedLabels()).toContain(end);
    }
  });

  it('draws the labels without the letter spacing of the page, because ECharts measures them without it', async () => {
    const { chart } = await renderPanel();
    expect(chart.getDom().style.letterSpacing).toBe('normal');
  });

  it('shows the value, the self value and the shares, with the unit of the value field', async () => {
    const { chart } = await renderPanel();
    await dispatch(chart, 'mousemove', 5, 32);
    expect(tooltipText()).toBe('renderValue600 msSelf170 msOf total60%Of parent60%');
  });

  it('paints nothing on a hover, as core, so a deep profile does not paint its whole canvas again', async () => {
    const { chart } = await renderPanel();
    const contexts = [...chart.getDom().querySelectorAll('canvas')].map((canvas) => canvas.getContext('2d')!);
    contexts.forEach((context) => context.__clearDrawCalls());

    await dispatch(chart, 'mousemove', 5, 10);
    await dispatch(chart, 'mousemove', 5, 32);
    expect(tooltipText()).toContain('render');
    // ECharts applies the state of a hovered element in the next frame.
    await act(() => new Promise((resolve) => setTimeout(resolve, DISPATCH_SETTLE_MS)));
    expect(contexts.flatMap((context) => context.__getDrawCalls())).toEqual([]);
  });

  it('is as high as its levels in a box that scrolls, only when they do not fit in the panel', async () => {
    const { chart, refresh } = await renderPanel(chain(20));
    const box = chart.getDom().parentElement!;
    expect([chart.getHeight(), box.style.overflow]).toEqual([440, 'hidden auto']);

    await refresh(profile());
    expect([chart.getHeight(), box.style.overflow]).toEqual([parseInt(box.style.height, 10), '']);
  });

  it('is only as high as its suggestion card and does not scroll, so the wheel scrolls the list of cards', async () => {
    const card = getComponent([chain(60)], 'flamegraph', { isPreview: true }, {}, {}, 'hierarchy');
    const { chart } = getChart(render(card).container);
    await waitForFinished(chart!);

    const box = chart!.getDom().parentElement!;
    expect([chart!.getHeight(), box.style.overflow]).toEqual([parseInt(box.style.height, 10), '']);
    expect(drawnFrames(chart!).map(({ y }) => y)).toEqual(Array.from({ length: 12 }, (_, row) => row * 22));
  });

  it('makes the plot narrower by a classic scrollbar, so the scrollbar covers no frame', async () => {
    // jsdom has no layout: the scroll box gets a scrollbar of 11 px, and each other element keeps its size.
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!.get!;
    const isScrollBox = (element: HTMLElement) => element.style.overflow === 'hidden auto';
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return isScrollBox(this) ? width : 0;
    });
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return isScrollBox(this) ? width - 11 : clientWidth.call(this);
    });
    const { chart } = await renderPanel(chain(40));
    jest.restoreAllMocks();

    expect(chart.getWidth()).toBe(width - 11);
    expect(frameOf(chart, 'recurse').width).toBe(width - 12);
  });

  it('closes the tooltip of the hovered frame when the box scrolls, because the frame moves away', async () => {
    const { chart } = await renderPanel(chain(40));
    await dispatch(chart, 'mousemove', 5, 10);
    expect(tooltipText()).toContain('recurse');

    fireEvent.scroll(chart.getDom().parentElement!);
    await act(() => new Promise((resolve) => setTimeout(resolve, DISPATCH_SETTLE_MS)));
    expect(tooltipText()).toBe('');
  });

  it('draws a window of three panels of a higher chart, and moves it when the rows in view near its edge', async () => {
    const { chart } = await renderPanel(chain(1500));
    const box = chart.getDom().parentElement!;
    const { style } = chart.getDom();
    // The box is as high as each of the 1,500 levels, and the plot is a window of three panels of 260 px.
    expect([style.marginTop, chart.getHeight(), style.marginBottom]).toEqual(['0px', 780, `${1500 * 22 - 780}px`]);
    expect(drawnFrames(chart)).toHaveLength(36);

    // A scroll to the level 1,000 moves the window, so that the rows in view are in its middle.
    box.scrollTop = 1000 * 22;
    fireEvent.scroll(box);
    await waitForFinished(chart);
    expect([style.marginTop, chart.getHeight()]).toEqual([`${1000 * 22 - 260}px`, 780]);
    expect(drawnFrames(chart).map(({ y }) => y)).toEqual(Array.from({ length: 36 }, (_, row) => row * 22 - 4));

    // A scroll that keeps the rows in view half a panel from the edge does not move the window.
    box.scrollTop = 1000 * 22 + 100;
    fireEvent.scroll(box);
    expect(style.marginTop).toBe(`${1000 * 22 - 260}px`);

    // Rows in view that are 129 px from the lower edge move the window, and then the same from the upper edge.
    box.scrollTop = 1000 * 22 + 131;
    fireEvent.scroll(box);
    expect(style.marginTop).toBe('21871px');
    box.scrollTop = 1000 * 22;
    fireEvent.scroll(box);
    expect(style.marginTop).toBe('21740px');
  });

  it('draws the window from the lower edge of the chart up, with the root at the bottom', async () => {
    const { chart } = await renderPanel(chain(1500), { flameGraphDirection: 'rootAtBottom' });
    const box = chart.getDom().parentElement!;
    const { style } = chart.getDom();
    expect(box).toHaveStyle({ display: 'flex', flexDirection: 'column-reverse' });
    expect(chart.getDom()).toHaveStyle({ flexShrink: '0' });
    expect([style.marginTop, chart.getHeight(), style.marginBottom]).toEqual([`${1500 * 22 - 780}px`, 780, '0px']);
    expect(frameOf(chart, 'recurse').y).toBe(759);

    box.scrollTop = -1000 * 22;
    fireEvent.scroll(box);
    await waitForFinished(chart);
    expect([style.marginTop, chart.getHeight(), style.marginBottom]).toEqual(['10480px', 780, '21740px']);
    expect(drawnFrames(chart).map(({ y }) => y)).toEqual(Array.from({ length: 36 }, (_, row) => 763 - row * 22));
  });

  it('gives the box with the root at the bottom whole pixels, so Chromium does not scroll it past the root', async () => {
    const { chart, refresh, resize } = await renderPanel(chain(20), { flameGraphDirection: 'rootAtBottom' });
    const box = chart.getDom().parentElement!;
    await resize({ height: height + 0.3125 });
    expect([box.style.height, chart.getHeight(), frameOf(chart, 'recurse').y]).toEqual(['260px', 440, 419]);

    await refresh(profile());
    await resize({ height: height + 0.3125 });
    expect([box.style.height, chart.getHeight(), frameOf(chart, 'total').y]).toEqual(['260px', 260, 239]);
  });

  it('draws the window at the root when the direction changes, because the browser then scrolls to the root', async () => {
    const { chart, refresh } = await renderPanel(chain(1500));
    const box = chart.getDom().parentElement!;
    const { style } = chart.getDom();
    box.scrollTop = 1000 * 22;
    fireEvent.scroll(box);
    await waitForFinished(chart);
    expect(style.marginTop).toBe('21740px');

    box.scrollTop = 0;
    await refresh(chain(1500), { flameGraphDirection: 'rootAtBottom' });
    expect([style.marginTop, style.marginBottom]).toEqual([`${1500 * 22 - 780}px`, '0px']);
    expect(drawnFrames(chart)).toHaveLength(36);
  });

  it('is only as high as the zoomed branch, and a reset gives back the levels of a deeper sibling', async () => {
    // A root, a frame with no children, and a sibling of 2,500 levels.
    const { chart } = await renderPanel(branches(1, 2500));
    const box = chart.getDom().parentElement!;
    const { style } = chart.getDom();
    const scrollRange = () => [style.marginTop, chart.getHeight(), style.marginBottom, box.style.overflow];
    expect(scrollRange()).toEqual(['0px', 780, `${2501 * 22 - 780}px`, 'hidden auto']);

    // The zoom draws two rows, so the chart is as high as the panel and does not scroll.
    await click(chart, 'b0');
    expect(drawnFrames(chart).map(({ name }) => name)).toEqual(['total', 'b0']);
    expect(scrollRange()).toEqual(['0px', 260, '0px', '']);

    await userEvent.click(resetButton()!);
    await waitForFinished(chart);
    expect(scrollRange()).toEqual(['0px', 780, `${2501 * 22 - 780}px`, 'hidden auto']);
  });

  it('moves the window to the end of a chart that a zoom makes lower than the rows in view', async () => {
    // A root with a chain of 100 levels and a chain of 1,500 levels.
    const { chart } = await renderPanel(branches(100, 1500));
    const box = chart.getDom().parentElement!;
    const { style } = chart.getDom();
    box.scrollTop = 90 * 22;
    fireEvent.scroll(box);
    await waitForFinished(chart);

    // A zoom into a frame of the chain of 100 levels makes the chart 101 rows high. The window is then its last
    // three panels, the rows 65 to 100, and each of them is a frame of the branch.
    await click(chart, 'b0');
    const top = 101 * 22 - 780;
    expect([style.marginTop, chart.getHeight(), style.marginBottom]).toEqual([`${top}px`, 780, '0px']);
    expect(drawnFrames(chart).map(({ name, y }) => [name, y])).toEqual(
      Array.from({ length: 36 }, (_, row) => ['b0', (65 + row) * 22 - top])
    );
  });

  it('draws a profile of 3,000 frames or more in one step, not in the progressive steps of ECharts', async () => {
    // A root with 400 children of 1 px, each with a chain of 9 frames: 4,001 frames.
    const level = [0, ...Array.from({ length: 4000 }, (_, row) => 1 + (row % 10))];
    const value = [400, ...level.slice(1).map(() => 1)];
    const { chart } = await renderPanel(frameWith(level, value, level.map(String)));

    const rects = drawnRects(chart);
    expect(rects).toHaveLength(4001);
    expect(rects.filter(({ rect }) => rect.incremental)).toEqual([]);
  });

  it('colors a diff profile by the change of each frame, and shows both profiles and the change', async () => {
    const diff = toDataFrame({
      meta: { preferredVisualisationType: 'flamegraph' },
      fields: [
        { name: 'level', type: FieldType.number, values: [0, 1, 1] },
        { name: 'value', type: FieldType.number, values: [1000, 400, 200], config: { unit: 'ms' } },
        { name: 'self', type: FieldType.number, values: [400, 400, 200], config: { unit: 'ms' } },
        { name: 'label', type: FieldType.string, values: ['total', 'render', 'io'] },
        { name: 'valueRight', type: FieldType.number, values: [1000, 200, 600] },
        { name: 'selfRight', type: FieldType.number, values: [200, 200, 600] },
      ],
    });
    const { chart } = await renderPanel(diff);
    // Gray for no change, green for a share of 40% that is 20% now, red for a share of 20% that is 60% now.
    expect(drawnRects(chart).map(({ name, rect }) => [name, rect.style.fill])).toEqual([
      ['total', 'rgb(148, 142, 142)'],
      ['render', 'rgb(74, 156, 71)'],
      ['io', 'rgb(252, 0, 0)'],
    ]);

    await dispatch(chart, 'mousemove', 60, 32);
    expect(tooltipText()).toBe('renderBaseline400 ms (40%)Comparison200 ms (20%)Change-50%');
    await dispatch(chart, 'mousemove', 200, 32);
    expect(tooltipText()).toBe('ioBaseline200 ms (20%)Comparison600 ms (60%)Change+200%');
  });
});
