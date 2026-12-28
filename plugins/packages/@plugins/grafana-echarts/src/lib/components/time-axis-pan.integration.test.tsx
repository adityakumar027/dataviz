import { DataTopic, FieldType, toDataFrame } from '@grafana/data';
import { act, render } from '@testing-library/react';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { ANNOTATION_LANE_SIZE } from 'lib/echarts/options/annotationMarkers';
import { getPlotRect } from 'lib/echarts/plotArea';
import { X_AXIS_LABEL_BAND } from 'lib/echarts/timePan';
import { defaultTimeRange, getComponent, height } from 'test/panel';
import { dragXAxis, msPerAxisPixel } from 'test/xAxisDrag';

// Viz contract 26.2, rule 6: in the Grafana panel, a drag of the x-axis labels calls `onChangeTimeRange` with the
// moved range, as core `XAxisInteractionAreaPlugin`.
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/XAxisInteractionAreaPlugin.tsx

const from = defaultTimeRange.from.valueOf();
const to = defaultTimeRange.to.valueOf();
const timeFrame = toDataFrame({
  fields: [
    { name: 'time', type: FieldType.time, values: [0, 1, 2, 3].map((i) => from + (i * (to - from)) / 3) },
    { name: 'cpu', type: FieldType.number, values: [10, 40, 20, 50], config: { displayName: 'cpu' } },
  ],
});

// Two annotation frames, as two dashboard annotation queries give: a point, then a region.
const pointFrame = toDataFrame({
  meta: { dataTopic: DataTopic.Annotations },
  fields: [
    { name: 'time', type: FieldType.time, values: [from + 1_000_000] },
    { name: 'color', type: FieldType.string, values: ['red'] },
  ],
});
const regionFrame = toDataFrame({
  meta: { dataTopic: DataTopic.Annotations },
  fields: [
    { name: 'time', type: FieldType.time, values: [from + 2_000_000] },
    { name: 'timeEnd', type: FieldType.time, values: [from + 2_400_000] },
    { name: 'isRegion', type: FieldType.boolean, values: [true] },
    { name: 'color', type: FieldType.string, values: ['blue'] },
  ],
});

const renderPanel = (frame = timeFrame) => {
  const onChangeTimeRange = jest.fn();
  const { container, unmount } = render(
    getComponent([frame], 'line', { animation: { enabled: false } }, undefined, { onChangeTimeRange })
  );
  const chart = getInstanceByDom(container.querySelector<HTMLElement>('[_echarts_instance_]')!)!;
  return { chart, onChangeTimeRange, unmount };
};

describe('time axis pan in the Grafana panel', () => {
  // contract-rule: 26.2-rule-6-grafana-panel, 26.2-rule-1-time-axes
  it('calls onChangeTimeRange with the range moved by the drag', async () => {
    const { chart, onChangeTimeRange, unmount } = renderPanel();
    const perPixel = msPerAxisPixel(chart);

    dragXAxis(chart, 120, height);
    unmount();

    expect(onChangeTimeRange).toHaveBeenCalledTimes(1);
    const [range] = onChangeTimeRange.mock.calls[0];
    expect(range.from).toBeCloseTo(from - 120 * perPixel, -1);
    expect(range.to).toBeCloseTo(to - 120 * perPixel, -1);
  });

  it('removes the picture of the drag on release, and shows the canvases of the chart again', async () => {
    const { chart, unmount } = renderPanel();
    const dom = chart.getDom();
    const canvases = () => Array.from(dom.querySelectorAll('canvas'));
    const own = canvases();
    const drawImage = jest.spyOn(CanvasRenderingContext2D.prototype, 'drawImage');

    dragXAxis(chart, 120, height);
    const after = canvases();
    unmount();

    // The drag made the picture from the canvases of the chart.
    expect(drawImage).toHaveBeenCalled();
    drawImage.mockRestore();
    expect(after).toEqual(own);
    expect(own.map((canvas) => canvas.style.opacity)).toEqual(own.map(() => ''));
  });

  it('does not change the x axis for a drag of less than 5 px', async () => {
    const { chart, onChangeTimeRange, unmount } = renderPanel();

    dragXAxis(chart, 4, height);
    const [xAxis] = chart.getOption().xAxis as Array<{ min: number; max: number }>;
    unmount();

    expect(onChangeTimeRange).not.toHaveBeenCalled();
    expect({ from: xAxis.min, to: xAxis.max }).toEqual({ from, to });
  });

  // Core "Bar alignment" (#122): the bars of After are on a hidden x axis, which moves with the first x axis.
  it('moves the hidden x axis of "Bar alignment" with the drag', async () => {
    const bars = toDataFrame({
      fields: [
        timeFrame.fields[0],
        { name: 'cpu', type: FieldType.number, values: [10, 40, 20, 50], config: { custom: { barAlignment: 1 } } },
      ],
    });
    const onChangeTimeRange = jest.fn();
    const { container, unmount } = render(
      getComponent([bars], 'bar', { animation: { enabled: false } }, undefined, { onChangeTimeRange })
    );
    const chart = getInstanceByDom(container.querySelector<HTMLElement>('[_echarts_instance_]')!)!;
    const offset = () => {
      const [first, hidden] = chart.getOption().xAxis as Array<{ min: number }>;
      return { first: first.min, offset: hidden.min - first.min };
    };
    const before = offset();

    dragXAxis(chart, 120, height);
    const after = offset();
    unmount();

    expect(after.first).not.toBe(before.first);
    expect(after.offset).toBe(before.offset);
  });

  // Issue #1081: a second annotation frame moves the time labels one lane down, so a press under the plot that is
  // further than the base band is still on the labels and starts the pan.
  it('starts the pan from a press under the lane of a second annotation frame', async () => {
    const onChangeTimeRange = jest.fn();
    const { container, unmount } = render(
      getComponent(
        [timeFrame],
        'line',
        { animation: { enabled: false }, editorMode: 'advanced', annotations: { multiLane: true } },
        { annotations: [pointFrame, regionFrame] },
        { onChangeTimeRange }
      )
    );
    const chart = getInstanceByDom(container.querySelector<HTMLElement>('[_echarts_instance_]')!)!;
    const grid = getPlotRect(chart)!;
    const x = Number(chart.convertToPixel({ xAxisIndex: 0 }, (from + to) / 2));
    // Under the plot by the base band plus one lane, which is inside the band that two lanes make.
    const y = grid.y + grid.height + X_AXIS_LABEL_BAND + ANNOTATION_LANE_SIZE;

    act(() => {
      chart.getZr().handler.dispatch('mousedown', { zrX: x, zrY: y });
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: x + 60 }));
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 120 }));
    });
    unmount();

    expect(onChangeTimeRange).toHaveBeenCalledTimes(1);
  });
});
