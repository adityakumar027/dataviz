import { createTheme } from '@grafana/data';
import { renderHook } from '@testing-library/react';
import { graphic } from 'echarts/core';
import { init } from 'lib/echarts/echarts';
import { registerTestFamily } from 'test/registerTestFamily';
import { zoomOutTimeRange } from 'lib/grafana/time/zoomOut';
import { type EChartsTooltipController } from '../tooltip/types';
import { type TouchTime, useTouchGestures } from './useTouchGestures';

registerTestFamily('cartesian');

const range = { from: 1_700_000_000_000, to: 1_700_000_600_000 };
// One minute more than the range on each side.
const bounds = { from: range.from - 60_000, to: range.to + 60_000 };
// The limits of the two y axes of the chart.
const yLimits = [
  { min: 0, max: 100 },
  { min: 0, max: 1000 },
];
const LEAVE = { type: 'updateAxisPointer', currTrigger: 'leave' };

/** A point of a touch: x, y, and the identifier of the finger (its index in the list when not given). */
type TouchPoint = [number, number, number?];

/**
 * A touch event with the touches that the hook reads. jsdom has no `Touch` constructor. `changed` is the list of
 * the fingers that the event is about. The default is `points`, or finger 0 when `points` is empty.
 */
function touch(dom: HTMLElement, type: string, points: TouchPoint[], changed?: TouchPoint[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const list = (from: TouchPoint[]) =>
    from.map(([clientX, clientY, id], i) => ({ clientX, clientY, identifier: id ?? i }));
  const touches = list(points);
  Object.defineProperty(event, 'touches', { value: touches });
  // ZRender reads these two lists when it gets the touch.
  Object.defineProperty(event, 'targetTouches', { value: touches });
  Object.defineProperty(event, 'changedTouches', {
    value: changed ? list(changed) : touches.length > 0 ? touches : list([[0, 0]]),
  });
  dom.dispatchEvent(event);
  return event;
}

function mount(time: TouchTime, nav = true) {
  const dom = document.createElement('div');
  // The grid is from x 40 and from y 10 to y 270, so y 280 is on the x-axis labels.
  const chart = init(dom, null, { width: 400, height: 300 });
  chart.setOption({
    animation: false,
    grid: { left: 40, right: 10, top: 10, bottom: 30 },
    xAxis: { type: 'time', min: range.from, max: range.to },
    yAxis: yLimits.map((limits) => ({ type: 'value', ...limits })),
    series: yLimits.map(({ max }, yAxisIndex) => ({
      type: 'line',
      yAxisIndex,
      data: [
        [range.from, max / 4],
        [range.to, max / 2],
      ],
    })),
  });
  const pinAt = jest.fn();
  const dismiss = jest.fn();
  const openOneClickLink = jest.fn(() => false);
  const theme = createTheme();
  const getPoints = () => undefined;
  const container = { current: dom };
  const initialProps: { time: TouchTime | null; pinned?: boolean } = { time };
  const hook = renderHook(
    (props) => {
      const pinned = props.pinned === true;
      const state = { pinned, pinnedItem: pinned ? { seriesIndex: 0, dataIndex: 0 } : undefined };
      const tooltip = { state, pinAt, dismiss, openOneClickLink } as unknown as Pick<
        EChartsTooltipController,
        'state' | 'pinAt' | 'dismiss' | 'openOneClickLink'
      >;
      return useTouchGestures(chart, container, tooltip, props.time, theme, getPoints, nav);
    },
    { initialProps }
  );
  const shownFrom = () => (chart.getOption().xAxis as Array<{ min: number }>)[0].min;
  const shownY = () =>
    (chart.getOption().yAxis as Array<{ min: number; max: number }>).map(({ min, max }) => [min, max]);
  const tap = (x: number, y: number) => {
    touch(dom, 'touchstart', [[x, y]]);
    touch(dom, 'touchend', []);
  };
  /** A long press, then a drag to the second point, then the release. */
  const pressAndDrag = (from: [number, number], to: [number, number]) => {
    touch(dom, 'touchstart', [from]);
    jest.advanceTimersByTime(400);
    touch(dom, 'touchmove', [to]);
    touch(dom, 'touchend', []);
  };
  return {
    chart,
    dom,
    hook,
    pinAt,
    dismiss,
    openOneClickLink,
    shownFrom,
    shownY,
    tap,
    /** A pan: a long press on the x-axis labels, then a drag of `dx` px. */
    panBy: (dx: number) => pressAndDrag([200, 280], [200 + dx, 280]),
    /** A y select of the band from y 60 to y 150 of the plot. */
    selectY: () => pressAndDrag([200, 150], [200, 60]),
    doubleTap: () => {
      tap(200, 150);
      tap(200, 150);
    },
  };
}

const time = (host?: TouchTime['host']) => ({
  range,
  onChangeTimeRange: jest.fn(),
  timeZone: 'utc',
  plotWidth: 400,
  host,
});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('useTouchGestures, pan of the time range', () => {
  it('pans past the range in the Grafana panel, which has no host', () => {
    const t = time();
    const { chart, panBy } = mount(t);
    panBy(300);
    expect(t.onChangeTimeRange).toHaveBeenCalledTimes(1);
    const next = t.onChangeTimeRange.mock.calls[0][0];
    expect(next.from).toBeLessThan(bounds.from);
    expect(next.to - next.from).toBe(range.to - range.from);
    chart.dispose();
  });

  it('shows the moved range on a picture during the drag, and does not draw the chart again', () => {
    const t = time();
    const { chart } = mount(t);
    const dom = chart.getDom();
    const setOption = jest.spyOn(chart, 'setOption');
    touch(dom, 'touchstart', [[200, 280]]);
    jest.advanceTimersByTime(400);
    touch(dom, 'touchmove', [[235, 280]]);

    expect(setOption).not.toHaveBeenCalled();
    const [still, plot, strip] = Array.from(dom.querySelectorAll('canvas')).slice(-3);
    expect(plot.style.transform).toMatch(/^translateX\(35(\.\d+)?px\) scaleX\(1\)$/);
    expect(strip.style.transform).toBe(plot.style.transform);
    // The line of a y axis ("Show border") is 1 px wide on a side of the grid: from 0.5 px out of it to 0.5 px in it,
    // and to the next device px at most. No part that moves has those px, and the picture that does not move
    // keeps them.
    const edges = [range.from, range.to].map((time) => Number(chart.convertToPixel({ xAxisIndex: 0 }, time)));
    const bottom = 270;
    const hasAxisLine = ([x, y, width, height]: number[]) =>
      y < bottom + 1 && y + height > 0 && edges.some((edge) => x < edge + 1 && x + width > edge - 1);
    const areaOf = (canvas: HTMLCanvasElement) => {
      const { left, top, width, height } = canvas.parentElement!.style;
      return [left, top, width, height].map(parseFloat);
    };
    expect(hasAxisLine(areaOf(plot))).toBe(false);
    expect(hasAxisLine(areaOf(strip))).toBe(false);
    const erased = (still.getContext('2d')!.clearRect as jest.Mock).mock.calls;
    expect(erased).toHaveLength(3);
    expect(erased.filter(hasAxisLine)).toEqual([]);
    // The part with the series is the plot without 2 px at each side. The strip under the plot is 5 px wider than
    // the plot on each side, for the annotation markers on the edges.
    expect(areaOf(plot).filter((_, i) => i % 2 === 0)).toEqual([42, 315]);
    expect(areaOf(strip).filter((_, i) => i % 2 === 0)).toEqual([35, 329]);
    // The labels of 22:12:20 to 22:22:20.
    expect(still.parentElement?.textContent).toBe('22:1522:20');

    touch(dom, 'touchend', []);
    expect(still.isConnected).toBe(false);
    expect(dom.querySelector('canvas')?.style.opacity).toBe('');
    expect(setOption).toHaveBeenCalledTimes(1);
    expect(t.onChangeTimeRange).toHaveBeenCalledTimes(1);
    chart.dispose();
  });

  it('stops at the end of the bounds of a host, with the same width', () => {
    const t = time({ bounds });
    const { chart, panBy, shownFrom } = mount(t);
    panBy(300);
    expect(t.onChangeTimeRange).toHaveBeenCalledWith({ from: bounds.from, to: range.to - 60_000 });
    expect(shownFrom()).toBe(bounds.from);
    chart.dispose();
  });

  it('shows the range again when a host with no bounds draws no new range', () => {
    const t = time({});
    const { chart, hook, panBy, shownFrom } = mount(t);
    panBy(100);
    expect(t.onChangeTimeRange).toHaveBeenCalledTimes(1);
    expect(shownFrom()).toBeLessThan(range.from);
    // The host is busy, then it gives the same range.
    hook.rerender({ time: null });
    expect(shownFrom()).toBeLessThan(range.from);
    hook.rerender({ time: t });
    expect(shownFrom()).toBe(range.from);
    chart.dispose();
  });
});

describe('useTouchGestures, y range select', () => {
  it('zooms each y axis to the band, and a double tap gives the limits back', () => {
    const t = time();
    const { chart, selectY, doubleTap, shownY } = mount(t);
    // The band is from 46 % to 81 % of the plot height, on the scale of each axis.
    const band = [chart.convertFromPixel({ yAxisIndex: 0 }, 150), chart.convertFromPixel({ yAxisIndex: 0 }, 60)];
    expect(band[0]).toBeGreaterThan(40);
    expect(band[1]).toBeLessThan(90);

    selectY();
    const [first, second] = shownY();
    expect(first[0]).toBeCloseTo(band[0], 6);
    expect(first[1]).toBeCloseTo(band[1], 6);
    expect(second[0]).toBeCloseTo(band[0] * 10, 6);
    expect(second[1]).toBeCloseTo(band[1] * 10, 6);

    doubleTap();
    expect(shownY()).toEqual([
      [0, 100],
      [0, 1000],
    ]);
    expect(t.onChangeTimeRange).not.toHaveBeenCalled();
    chart.dispose();
  });

  it('does not put the old limits on the y axes after an option rebuild, and zooms the time range out', () => {
    const t = time();
    const { chart, selectY, doubleTap, shownY } = mount(t);
    selectY();
    // A refresh builds the option again: the y axes get the limits of the new data.
    chart.setOption({
      yAxis: [
        { min: -300, max: 300 },
        { min: 0, max: 5000 },
      ],
    });

    doubleTap();
    expect(shownY()).toEqual([
      [-300, 300],
      [0, 5000],
    ]);
    expect(t.onChangeTimeRange).toHaveBeenCalledWith(zoomOutTimeRange(range));
    chart.dispose();
  });
});

describe('useTouchGestures, crosshair of a pin', () => {
  it('hides the crosshair when the pin of a tap goes', () => {
    const t = time();
    const { chart, hook, pinAt, tap } = mount(t);
    const dispatchAction = jest.spyOn(chart, 'dispatchAction');
    tap(200, 150);
    expect(pinAt).toHaveBeenCalledTimes(1);
    hook.rerender({ time: t, pinned: true });
    expect(dispatchAction).not.toHaveBeenCalledWith(LEAVE);
    // A touch outside the chart dismisses the pin.
    hook.rerender({ time: t, pinned: false });
    expect(dispatchAction).toHaveBeenCalledWith(LEAVE);
    chart.dispose();
  });

  it('keeps the crosshair when a pin of the mouse goes', () => {
    const t = time();
    const { chart, hook } = mount(t);
    const dispatchAction = jest.spyOn(chart, 'dispatchAction');
    hook.rerender({ time: t, pinned: true });
    hook.rerender({ time: t, pinned: false });
    expect(dispatchAction).not.toHaveBeenCalledWith(LEAVE);
    chart.dispose();
  });
});

describe('useTouchGestures, one-click links', () => {
  it('opens the link of a tapped item and hides its tooltip, and does not pin', () => {
    const { chart, openOneClickLink, pinAt, tap } = mount(time());
    const onOut = jest.fn();
    chart.getZr().on('globalout', onOut);
    openOneClickLink.mockReturnValue(true);
    tap(200, 150);
    expect(openOneClickLink).toHaveBeenCalledTimes(1);
    expect(onOut).toHaveBeenCalledTimes(1);
    expect(pinAt).not.toHaveBeenCalled();
    chart.dispose();
  });

  it('opens no link at the end of a drag, which pins the item', () => {
    const { chart, dom, openOneClickLink, pinAt } = mount(time());
    openOneClickLink.mockReturnValue(true);
    touch(dom, 'touchstart', [[100, 150]]);
    touch(dom, 'touchmove', [[160, 150]]);
    touch(dom, 'touchend', []);
    expect(openOneClickLink).not.toHaveBeenCalled();
    expect(pinAt).toHaveBeenCalledWith(null, [160, 150]);
    chart.dispose();
  });
});

describe('useTouchGestures, a touch on an element that ECharts drags', () => {
  it('goes to ECharts with no page scroll, and a touch on the plot does not', () => {
    const { chart, dom } = mount(time());
    const zr = chart.getZr();
    // As a handle of the heatmap color legend.
    zr.add(new graphic.Rect({ draggable: true, z: 100, shape: { x: 100, y: 100, width: 40, height: 40 } }));
    zr.refreshImmediately();
    const canvas = dom.querySelector('canvas')!;
    const toECharts = jest.fn();
    for (const type of ['touchstart', 'touchmove', 'touchend']) {
      canvas.addEventListener(type, toECharts);
    }

    expect(touch(canvas, 'touchstart', [[120, 120]]).defaultPrevented).toBe(true);
    touch(canvas, 'touchmove', [[120, 160]]);
    touch(canvas, 'touchend', []);
    expect(toECharts).toHaveBeenCalledTimes(3);

    touch(canvas, 'touchstart', [[300, 50]]);
    touch(canvas, 'touchend', []);
    expect(toECharts).toHaveBeenCalledTimes(3);
    chart.dispose();
  });

  it('takes the next touch again when the finger on the element lifts before a finger outside the chart', () => {
    const { chart, dom } = mount(time());
    const zr = chart.getZr();
    zr.add(new graphic.Rect({ draggable: true, z: 100, shape: { x: 100, y: 100, width: 40, height: 40 } }));
    zr.refreshImmediately();
    const canvas = dom.querySelector('canvas')!;
    const toECharts = jest.fn();
    canvas.addEventListener('touchstart', toECharts);

    // Finger 0 is on the element. Finger 1 goes down outside the chart: the chart gets no event for it.
    touch(canvas, 'touchstart', [[120, 120, 0]]);
    expect(toECharts).toHaveBeenCalledTimes(1);
    // Finger 0 lifts. `touches` still has finger 1, and the end of finger 1 does not come to the chart.
    touch(canvas, 'touchend', [[900, 900, 1]], [[120, 120, 0]]);

    // The next touch on the plot is for the hook, not for the brush of ECharts.
    touch(canvas, 'touchstart', [[300, 50, 0]]);
    expect(toECharts).toHaveBeenCalledTimes(1);
    chart.dispose();
  });

  it('keeps the touch for ECharts when a second finger on the chart lifts first', () => {
    const { chart, dom } = mount(time());
    const zr = chart.getZr();
    zr.add(new graphic.Rect({ draggable: true, z: 100, shape: { x: 100, y: 100, width: 40, height: 40 } }));
    zr.refreshImmediately();
    const canvas = dom.querySelector('canvas')!;
    const toECharts = jest.fn();
    canvas.addEventListener('touchmove', toECharts);

    touch(canvas, 'touchstart', [[120, 120, 0]]);
    // Finger 1 goes down on the plot and lifts. Finger 0 is still on the element.
    touch(
      canvas,
      'touchstart',
      [
        [120, 120, 0],
        [300, 50, 1],
      ],
      [[300, 50, 1]]
    );
    touch(canvas, 'touchend', [[120, 120, 0]], [[300, 50, 1]]);
    touch(canvas, 'touchmove', [[120, 160, 0]]);
    expect(toECharts).toHaveBeenCalledTimes(1);
    chart.dispose();
  });
});

describe('useTouchGestures, a pinned chart with no pin navigation', () => {
  it('takes a horizontal drag as the drag of a chart with no pin: the tooltip follows the finger', () => {
    const t = time();
    const { chart, dom, hook, pinAt, dismiss } = mount(t, false);
    hook.rerender({ time: t, pinned: true });
    touch(dom, 'touchstart', [[100, 150]]);
    touch(dom, 'touchmove', [[160, 150]]);
    touch(dom, 'touchend', []);
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(pinAt).toHaveBeenCalledWith(null, [160, 150]);
    chart.dispose();
  });

  it('keeps the pin navigation on a chart that has it', () => {
    const t = time();
    const { chart, dom, hook, pinAt, dismiss } = mount(t);
    hook.rerender({ time: t, pinned: true });
    touch(dom, 'touchstart', [[100, 150]]);
    touch(dom, 'touchmove', [[160, 150]]);
    touch(dom, 'touchend', []);
    expect(dismiss).not.toHaveBeenCalled();
    expect(pinAt).not.toHaveBeenCalledWith(null, [160, 150]);
    chart.dispose();
  });
});
