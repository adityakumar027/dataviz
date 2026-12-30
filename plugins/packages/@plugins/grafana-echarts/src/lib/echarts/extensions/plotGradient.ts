import type { LinearGradientObject } from 'echarts';
import type * as core from 'echarts/core';
import type { EChartsExtension } from './initializeECharts';

/** The colors of the core gradient mode "Scheme" of one field, over the values of its y axis. */
export interface SchemeGradient {
  /** The y value and the color of each stop, from the lowest value. With `range`, the value is a fraction of the range. */
  stops: Array<[number, string]>;
  /** One color band from each stop to the next stop (thresholds). If not, the colors blend. */
  discrete: boolean;
  /** The gradient range: the hard, then the soft limit of the field. An end with no limit is the data range of the y axis. */
  range?: { min?: number; max?: number };
}

// A gradient over the plot area of a line series. Core draws the gradient of a series from the top to the bottom of
// the plot (`plot.bbox`), so each series shows a part of one gradient. ECharts sizes a gradient that is not `global`
// to the bounding box of the line or of the area, so each series shows a full gradient of its own.
// Core: https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/config/gradientFills.ts
// ECharts: https://echarts.apache.org/en/option.html#color

/**
 * A gradient of `getPlotGradient`. The `plotGradient` key marks it. ECharts keeps the key when it copies an option,
 * so the hook finds the gradient again on each update. A linear gradient with no key is not changed.
 */
export interface PlotGradient extends LinearGradientObject {
  plotGradient: true;
}

/**
 * A vertical gradient from the top (offset 0) to the bottom (offset 1) of the plot. The coordinates are fractions
 * of the plot area. `registerLinePlotGradients` changes them to px of the canvas before a line series draws.
 */
export function getPlotGradient(colorStops: LinearGradientObject['colorStops']): PlotGradient {
  return { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops, global: false, plotGradient: true };
}

function isPlotGradient(color: unknown): color is PlotGradient {
  return typeof color === 'object' && color !== null && 'plotGradient' in color && color.plotGradient === true;
}

/**
 * A gradient of `getScaleGradient`: the colors of the core gradient mode "Scheme", at values of the value axis.
 * The `scaleGradient` key marks it, and has the stops. `registerLinePlotGradients` gives the px and the color stops.
 */
export interface ScaleGradient extends LinearGradientObject {
  scaleGradient: SchemeGradient;
}

export function getScaleGradient(scaleGradient: SchemeGradient): ScaleGradient {
  return { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [], global: true, scaleGradient };
}

function isScaleGradient(color: unknown): color is ScaleGradient {
  return typeof color === 'object' && color !== null && 'scaleGradient' in color;
}

/**
 * Core `scaleGradient`: the px of the two ends of a scheme gradient on the value axis, and its color stops.
 * The gradient starts at the stop at or below the axis minimum, and ends at the first stop at or above the axis
 * maximum. `scale` is the axis range, `dataRange` gives the data range of the axis, and `toPx` gives the px of a value.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/config/gradientFills.ts
 */
export function getScaleGradientStops(
  { stops: schemeStops, discrete, range }: SchemeGradient,
  [scaleMin, scaleMax]: [number, number],
  dataRange: () => [number, number],
  toPx: (value: number) => number
): { from: number; to: number; colorStops: LinearGradientObject['colorStops'] } {
  let stops = schemeStops;
  if (range) {
    const [dataMin, dataMax] = range.min == null || range.max == null ? dataRange() : [0, 0];
    const min = range.min ?? dataMin;
    const max = range.max ?? dataMax;
    stops = schemeStops.map(([fraction, color]): [number, string] => [min + (max - min) * fraction, color]);
  }
  let first = 0;
  let last = 0;
  for (let i = 0; i < stops.length; i++) {
    if (stops[i][0] <= scaleMin) {
      first = i;
    }
    last = i;
    if (stops[i][0] >= scaleMax) {
      break;
    }
  }
  // An infinite stop is at the end of the axis: the first threshold step is at -Infinity.
  const px = (i: number) => {
    const value = stops[i][0];
    // An infinite stop is at the end of the axis: the first threshold step is at -Infinity.
    const position = toPx(
      value === Number.NEGATIVE_INFINITY ? scaleMin : value === Number.POSITIVE_INFINITY ? scaleMax : value
    );
    // 0 or less has no position on a log axis. Core draws it one decade below the axis minimum (uPlot `clampScale`):
    // https://github.com/leeoniya/uPlot/blob/1.6.32/src/opts.js
    return Math.round(Number.isFinite(position) ? position : toPx(scaleMin / 10));
  };
  const from = px(first);
  const to = px(last);
  // One color: one stop, or two ends at the same px. Also for a px that is not a number, which the canvas does
  // not accept.
  if (first === last || from === to || !Number.isFinite(from) || !Number.isFinite(to)) {
    const color = stops[last]?.[1] ?? 'transparent';
    return {
      from: 0,
      to: 1,
      colorStops: [
        { offset: 0, color },
        { offset: 1, color },
      ],
    };
  }
  const colorStops: LinearGradientObject['colorStops'] = [];
  for (let i = first; i <= last; i++) {
    const offset = Math.min(Math.max((from - px(i)) / (from - to), 0), 1);
    // A band keeps the color of the stop below it up to this stop.
    if (discrete && i > first) {
      colorStops.push({ offset, color: stops[i - 1][1] });
    }
    colorStops.push({ offset, color: stops[i][1] });
  }
  return { from, to, colorStops };
}

/** The style objects of a line series option that can have a gradient color. */
function isColorStyle(style: unknown): style is { color?: unknown } {
  return typeof style === 'object' && style !== null;
}

/**
 * Size the plot gradients of each line series to the plot area, in px of the canvas (`global: true`), and the scale
 * gradients to the px of their values on the value axis. The hook runs after ECharts sizes the grid and before the
 * series draw, also on a resize.
 * https://echarts.apache.org/en/option.html#series-line.lineStyle.color
 * https://echarts.apache.org/en/option.html#series-line.areaStyle.color
 */
function install({ helper, registerUpdateLifecycle }: Pick<typeof core, 'helper' | 'registerUpdateLifecycle'>): void {
  registerUpdateLifecycle('series:beforeupdate', (ecModel) => {
    // The data range of each value axis, for this update: each series and each style of the axis reads it one time.
    const dataRanges = new Map<object, [number, number]>();
    ecModel.eachSeriesByType('line', (seriesModel) => {
      const plot = seriesModel.coordinateSystem?.getArea?.();
      if (!plot) {
        return;
      }
      // A copy of the keys only: each style is the object of the series option, so the color below changes the option.
      const option: Record<string, unknown> = { ...seriesModel.option };
      // The value axis of the series: the y axis, or the x axis of a horizontal chart.
      const coordSys = seriesModel.coordinateSystem;
      const baseAxis = seriesModel.getBaseAxis();
      const axis = baseAxis ? coordSys.getOtherAxis?.(baseAxis) : undefined;
      for (const style of [option.lineStyle, option.areaStyle]) {
        if (isColorStyle(style) && isScaleGradient(style.color) && baseAxis && axis) {
          const vertical = axis.dim === 'y';
          const scale = axis.scale.getExtent();
          const base = baseAxis.scale.getExtent()[0];
          // The range of the shown series on the same value axis, with the stacked values of a series in a stack.
          const dataRange = (): [number, number] => {
            const known = dataRanges.get(axis);
            if (known) {
              return known;
            }
            let min = Number.POSITIVE_INFINITY;
            let max = Number.NEGATIVE_INFINITY;
            ecModel.eachSeries((other) => {
              const otherBase = other.getBaseAxis();
              if (otherBase && other.coordinateSystem?.getOtherAxis?.(otherBase) === axis) {
                const data = other.getData();
                const dim = helper.dataStack.getStackedDimension(data, data.mapDimension(axis.dim));
                const [low, high] = data.getDataExtent(dim);
                min = Math.min(min, low);
                max = Math.max(max, high);
              }
            });
            // A flat series, or no data: the range of the axis, as core.
            const range: [number, number] = max > min ? [min, max] : [scale[0], scale[1]];
            dataRanges.set(axis, range);
            return range;
          };
          const { from, to, colorStops } = getScaleGradientStops(
            style.color.scaleGradient,
            [scale[0], scale[1]],
            dataRange,
            (value) => coordSys.dataToPoint(vertical ? [base, value] : [value, base])[vertical ? 1 : 0]
          );
          const sized: ScaleGradient = {
            ...style.color,
            ...(vertical ? { x: 0, x2: 0, y: from, y2: to } : { x: from, x2: to, y: 0, y2: 0 }),
            colorStops,
          };
          style.color = sized;
        }
        if (isColorStyle(style) && isPlotGradient(style.color)) {
          const sized: PlotGradient = {
            ...style.color,
            x: plot.x,
            y: plot.y,
            x2: plot.x,
            y2: plot.y + plot.height,
            global: true,
          };
          style.color = sized;
        }
      }
    });
  });
}

export const registerLinePlotGradients: EChartsExtension = {
  id: '@grafana/line-plot-gradients',
  revision: 1,
  afterUse: install,
};
