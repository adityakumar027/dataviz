import { getInstanceByDom } from 'echarts/core';
import { type ContinuousVisualMapOption } from 'echarts/types/dist/shared';
import { type EChartsType } from 'lib/echarts/echarts';

/**
 * The value range that the handles of the color scale select. A handle at the end of the scale gives no limit
 * (an infinite end), as in ECharts (`unboundedRange`). Thus that end goes with the scale of new data.
 * https://echarts.apache.org/en/option.html#visualMap-continuous.range
 */
export type HeatmapRange = [from: number, to: number];

/** The range that the user picked, and the options of the color scale that it is for. */
export interface PickedHeatmapRange {
  key: string;
  range: HeatmapRange;
}

type ColorScale = ContinuousVisualMapOption & { min: number; max: number };

const isColorScale = (value: unknown): value is ColorScale =>
  typeof value === 'object' && value !== null && 'min' in value && 'max' in value;

/** The color scale with the handles is the last visualMap (`getHeatmapVisualMap`). */
function getColorScale(option: object | undefined): ColorScale | undefined {
  const maps: unknown = option && 'visualMap' in option ? option.visualMap : undefined;
  const last: unknown = Array.isArray(maps) ? maps[maps.length - 1] : undefined;
  return isColorScale(last) ? last : undefined;
}

/** `undefined` when the range has all values. */
function toHeatmapRange([from, to]: number[], { min, max }: ColorScale): HeatmapRange | undefined {
  const [noFrom, noTo] = [from <= min, to >= max];
  return noFrom && noTo ? undefined : [noFrom ? -Infinity : from, noTo ? Infinity : to];
}

/**
 * The range of the chart in `dom`, or `undefined` when it has all values. `renderItem` gets only the root element
 * of the chart.
 * https://echarts.apache.org/en/api.html#echartsInstance.getOption
 */
export function readHeatmapRange(dom?: HTMLElement): HeatmapRange | undefined {
  const scale = getColorScale(dom && getInstanceByDom(dom)?.getOption());
  return scale?.range && toHeatmapRange(scale.range, scale);
}

const isRangeEvent = (event: unknown): event is { selected: number[] } =>
  typeof event === 'object' && event !== null && 'selected' in event && Array.isArray(event.selected);

/** Call `onPick` with the range of each step of a drag of the handles. Returns a function that stops this. */
export function watchHeatmapRange(chart: EChartsType, onPick: (range: HeatmapRange | undefined) => void): () => void {
  // New data can change the scale during a drag, but the drag goes on with the ends of the scale at the press.
  let scale: ColorScale | undefined;
  const readScale = () => {
    scale = getColorScale(chart.getOption());
  };
  const readRange = (event: unknown) => {
    if (scale && isRangeEvent(event)) {
      onPick(toHeatmapRange(event.selected, scale));
    }
  };
  // https://echarts.apache.org/en/api.html#echartsInstance.getZr
  chart.getZr().on('mousedown', readScale);
  // https://echarts.apache.org/en/api.html#events.datarangeselected
  chart.on('datarangeselected', readRange);
  return () => {
    if (!chart.isDisposed()) {
      chart.getZr().off('mousedown', readScale);
      chart.off('datarangeselected', readRange);
    }
  };
}

/**
 * Set the range on a new option. The scale stays full when it is hidden, because no handle can show the other cells
 * again, and when no part of the range is on it.
 */
export function applyHeatmapRange(option: object, [from, to]: HeatmapRange): void {
  const scale = getColorScale(option);
  if (scale && scale.show !== false && from <= scale.max && to >= scale.min) {
    // ECharts moves an infinite end to the end of the scale.
    scale.range = [from, to];
  }
}
