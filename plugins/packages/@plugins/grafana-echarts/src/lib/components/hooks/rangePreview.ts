import { type AbsoluteTimeRange, dateTime } from '@grafana/data';
import { getTimeXTicks } from 'lib/echarts/axes/timeXTicks';
import { type EChartsType } from 'lib/echarts/echarts';
import { AXIS_FONT_SIZE } from 'lib/echarts/options/base';
import { rangeTransform, X_AXIS_LABEL_BAND } from 'lib/echarts/timePan';
import { readGridRect } from 'lib/echarts/touchNav';

/** The distance in px from the plot to the labels of the x axis (the ECharts default of `axisLabel.margin`). */
const LABEL_MARGIN = 8;

/** The px out of the plot that move with it: half of a point at the top, and half of an annotation marker (5 px). */
const EDGE = 5;

/**
 * The px at each side of the plot that hold the line of a y axis ("Show border"). The line is 1 px wide on the edge
 * of the grid. The edge is not on a whole px, and `readGridRect` gives it to 1 px, so the line can be in the first
 * px of the plot. With a pixel ratio of 3 it can be 1/6 px more.
 */
const AXIS_LINE = 2;

/** The tick options of the time x axis for `range` (`getTimeXTicks`). */
export function rangeTicks({ from, to }: AbsoluteTimeRange, timeZone: string, plotWidth: number) {
  const timeRange = { from: dateTime(from), to: dateTime(to), raw: { from: dateTime(from), to: dateTime(to) } };
  return getTimeXTicks(timeRange, timeZone, plotWidth);
}

/** A picture of the chart that shows a time range during a gesture. */
export interface RangePreview {
  /** Show `range`: move and scale the picture of the plot, and write the labels of the x axis. */
  show: (range: AbsoluteTimeRange) => void;
  /** Remove the picture and show the chart again. */
  clear: () => void;
}

/**
 * Show a moved time range during a pan or a pinch with no `setOption`, which lays out and draws every series again
 * (85 ms for 500 series). The chart has no new data until the release, so the pixels of the series only move.
 * A copy of the canvas goes over the chart: the plot area moves with a CSS transform, and the labels of the x axis
 * are DOM text from `getTimeXTicks`. The chart itself does not change, so `clear` shows the range of `start` again.
 * A pinch stretches the lines of the copy until the release. `null` when the chart has no grid.
 *
 * shortcut: the labels take the color and the font of the page. Give the label style of the axis to this function
 * if a host shows a difference.
 * https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/drawImage
 */
export function startRangePreview(
  chart: EChartsType,
  start: AbsoluteTimeRange,
  timeZone: string,
  plotWidth: number,
  /** The px under the plot that hold the labels: `X_AXIS_LABEL_BAND` plus the lane offset. */
  labelBand: number = X_AXIS_LABEL_BAND
): RangePreview | null {
  const grid = readGridRect(chart);
  const dom = chart.getDom();
  const canvases = Array.from(dom.querySelectorAll('canvas')).filter((c) => c.width > 0 && c.height > 0);
  if (!grid || canvases.length === 0) {
    return null;
  }
  // Canvas pixels for each CSS pixel.
  const ratio = canvases[0].width / chart.getWidth();
  const copy = (x: number, y: number, width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px`;
    const ctx = canvas.getContext('2d');
    for (const source of canvases) {
      ctx?.drawImage(source, x * ratio, y * ratio, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    }
    return { canvas, ctx };
  };
  type Area = { x: number; y: number; width: number; height: number };
  const position = (r: Area) => `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;`;
  const bottom = grid.y + grid.height;
  // The labels are `LABEL_MARGIN` under the plot, and the lanes of the markers move them further down.
  const labelsTop = LABEL_MARGIN + labelBand - X_AXIS_LABEL_BAND;
  // The parts that do not move: all of the chart without the parts that move and the labels of the x axis.
  const still = copy(0, 0, chart.getWidth(), chart.getHeight());
  still.ctx?.clearRect(
    grid.x * ratio,
    (bottom + LABEL_MARGIN) * ratio,
    grid.width * ratio,
    (labelBand - LABEL_MARGIN) * ratio
  );
  /** A part of the picture that moves in its own area. `originX` is the left edge of the plot in the part. */
  const moving = (area: Area, originX: number) => {
    still.ctx?.clearRect(area.x * ratio, area.y * ratio, area.width * ratio, area.height * ratio);
    const { canvas } = copy(area.x, area.y, area.width, area.height);
    // The scale of a pinch is from the left edge of the plot.
    canvas.style.transformOrigin = `${originX}px 0`;
    const clip = document.createElement('div');
    clip.style.cssText = `${position(area)}overflow:hidden`;
    clip.append(canvas);
    return { canvas, clip };
  };
  // The plot, with the points that are half out of its top edge. The tick marks and the line of a y axis are at the
  // sides of the plot, and they do not move: the part stops `AXIS_LINE` px in from each side and goes that far
  // under the plot, so the line of the y axis is in no part that moves.
  const plot = moving(
    {
      x: grid.x + AXIS_LINE,
      y: grid.y - EDGE,
      width: grid.width - 2 * AXIS_LINE,
      height: grid.height + EDGE + AXIS_LINE,
    },
    -AXIS_LINE
  );
  // The strip between the plot and the labels, which has the tick marks of the x axis and the annotation markers.
  // A marker on an edge of the plot is half out of it.
  const strip = moving(
    { x: grid.x - EDGE, y: bottom + AXIS_LINE, width: grid.width + 2 * EDGE, height: labelsTop - AXIS_LINE },
    EDGE
  );
  const labels = document.createElement('div');
  labels.style.cssText = `${position({ ...grid, y: bottom + labelsTop, height: 0 })}font-size:${AXIS_FONT_SIZE}px;line-height:1;white-space:nowrap`;
  const root = document.createElement('div');
  root.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  root.append(still.canvas, plot.clip, strip.clip, labels);
  dom.append(root);
  // The chart stays in the page and gets the events, but the copy is the only picture.
  canvases.forEach((c) => (c.style.opacity = '0'));

  return {
    show: (range) => {
      const { scale, shift } = rangeTransform(start, range, grid.width);
      plot.canvas.style.transform = strip.canvas.style.transform = `translateX(${shift}px) scaleX(${scale})`;
      const { formatter, ...label } = rangeTicks(range, timeZone, plotWidth).axisLabel;
      const values = 'customValues' in label ? label.customValues : [];
      const hidden = (i: number) =>
        ('showMinLabel' in label && i === 0) || ('showMaxLabel' in label && i === values.length - 1);
      labels.replaceChildren(
        ...values.flatMap((value, i) => {
          const x = ((value - range.from) / (range.to - range.from)) * grid.width;
          if (hidden(i) || x < 0 || x > grid.width) {
            return [];
          }
          const text = document.createElement('span');
          text.textContent = formatter(value);
          text.style.cssText = `position:absolute;left:${x}px;transform:translateX(-50%)`;
          return [text];
        })
      );
    },
    clear: () => {
      root.remove();
      canvases.forEach((c) => (c.style.opacity = ''));
    },
  };
}
