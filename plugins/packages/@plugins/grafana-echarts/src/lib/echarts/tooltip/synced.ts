import { type CallbackDataParams } from 'echarts/types/dist/shared';
import { buildTooltipModel } from './model';
import { nearestIndex, NULL_SCAN_PROXIMITY_PX, scanForValue } from './proximity';
import { timeHeader } from './timeHeader';
import {
  type SyncedTooltip,
  type TooltipFieldResolver,
  type TooltipModel,
  type TooltipRowOptions,
  type TooltipValueFormatterResolver,
} from './types';

/** The drawn points of a series in time order: the times and the field values. */
export interface SyncedSeries {
  name: string;
  color: string;
  x: ArrayLike<number>;
  /** The ECharts data index of each point. It is not the index of the point when the newest row is first. */
  dataIndexes: ArrayLike<number>;
  /** The times of all rows of its frame. A line that connects over a null does not draw that row. */
  frameTimes: ArrayLike<number>;
  values: ArrayLike<number | null | undefined>;
  /**
   * The values with 0 at each time where only another series of the stack has a value. Core finds the point of a
   * stacked series in the stacked values, so the series has a point there, but no value to show.
   * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/utils.ts (`preparePlotData2`)
   */
  stackedValues?: ArrayLike<number | null | undefined>;
  /**
   * What core does with a null when it joins the series: `expand` also makes the rows next to it null, `retain` keeps
   * it, and `remove` makes it a row with no value.
   * https://github.com/grafana/grafana/blob/main/public/app/core/components/GraphNG/utils.ts
   */
  nulls: 'expand' | 'retain' | 'remove';
}

/** The parts of the synced tooltip of a chart with series on a time axis. */
export interface SyncedSeriesTooltip {
  series: SyncedSeries[];
  resolveValueFormatter: TooltipValueFormatterResolver;
  resolveField?: TooltipFieldResolver;
  rowOptions: TooltipRowOptions;
  timeZone: string;
}

export interface SeriesAtTime {
  time: number;
  /** `point` is the index in the arrays of the series. */
  items: Array<{ seriesIndex: number; point: number }>;
}

/** The times of all series, sorted: the rows of the frame that core joins the series into. */
export function joinTimes(series: readonly SyncedSeries[]): Float64Array {
  const times = new Set<number>();
  for (const { frameTimes } of series) {
    for (let i = 0; i < frameTimes.length; i++) {
      times.add(frameTimes[i]);
    }
  }
  return Float64Array.from(times).sort();
}

/**
 * The points of the All tooltip, as core. The row of `times` nearest to `time` gives the header, and the earlier row
 * wins on a tie. A series with no value in that row shows its nearest value, counted in rows. If the row is null for the
 * series, its nearest value must be in `NULL_SCAN_PROXIMITY_PX` of the pointer.
 * Core: `cursor.dataIdx` of uPlot, `hover.prox` in
 * https://github.com/grafana/grafana/blob/main/public/app/core/components/TimeSeries/utils.ts
 */
export function seriesAtTime(
  series: readonly SyncedSeries[],
  times: ArrayLike<number>,
  time: number,
  timeToX: (time: number) => number
): SeriesAtTime | null {
  const row = nearestIndex(times, time);
  // Core does not change the nulls when all the series have the same times.
  const sameTimes = series.every(({ frameTimes }) => frameTimes.length === times.length);

  const findPoint = ({ x, values, stackedValues = values, nulls }: SyncedSeries): number | null => {
    const nearest = nearestIndex(x, times[row]);
    const inRow = x[nearest] === times[row];
    if (inRow && stackedValues[nearest] != null) {
      return nearest;
    }
    const before = x[nearest] < times[row] ? nearest : nearest - 1;
    const left = scanForValue(stackedValues, before, -1);
    const right = scanForValue(stackedValues, before + 1, 1);
    // A null is a gap. An `undefined` cell only has no row at that time, for example after "Join by field".
    let isNull = inRow && values[nearest] === null && (nulls !== 'remove' || sameTimes);
    if (nulls === 'expand' && !sameTimes) {
      const end = scanForValue(values, before + 1, 1) ?? values.length;
      for (let i = (scanForValue(values, before, -1) ?? -1) + 1; !isNull && i < end; i++) {
        isNull = values[i] === null;
      }
    }
    const distanceTo = (index: number | null) => {
      if (index == null) {
        return Infinity;
      }
      return Math.abs(isNull ? timeToX(x[index]) - timeToX(time) : nearestIndex(times, x[index]) - row);
    };
    const toLeft = distanceTo(left);
    const toRight = distanceTo(right);
    if (isNull && Math.min(toLeft, toRight) > NULL_SCAN_PROXIMITY_PX) {
      return null;
    }
    return toLeft <= toRight ? left : right;
  };

  const items = series.flatMap((one, seriesIndex) => {
    const point = findPoint(one);
    return point == null || one.values[point] == null ? [] : [{ seriesIndex, point }];
  });
  return items.length === 0 ? null : { time: times[row], items };
}

/**
 * `prepare` runs at the first hover, not at each render. Many times have the same points, so the model of the last
 * points is kept.
 */
export function buildSyncedSeriesTooltip(prepare: () => SyncedSeriesTooltip): SyncedTooltip {
  let parts: (SyncedSeriesTooltip & { times: Float64Array }) | undefined;
  let last: { key: string; model: TooltipModel | null } | undefined;
  return (time, timeToX) => {
    if (!parts) {
      const prepared = prepare();
      parts = { ...prepared, times: joinTimes(prepared.series) };
    }
    const { series, times, resolveValueFormatter, resolveField, rowOptions, timeZone } = parts;
    const at = seriesAtTime(series, times, time, timeToX);
    if (at == null) {
      return null;
    }
    const key = JSON.stringify(at);
    if (last?.key === key) {
      return last.model;
    }
    // The params that the tooltip formatter of ECharts gives, so the rows are the rows of the tooltip of the panel.
    // https://echarts.apache.org/en/option.html#tooltip.formatter
    const params = at.items.map(({ seriesIndex, point }): CallbackDataParams => {
      const { name, color, values, dataIndexes } = series[seriesIndex];
      const value = [at.time, values[point]];
      return {
        componentType: 'series',
        componentSubType: '',
        componentIndex: seriesIndex,
        seriesIndex,
        seriesName: name,
        name: '',
        dataIndex: dataIndexes[point],
        data: value,
        value,
        color,
        $vars: [],
      };
    });
    const model = buildTooltipModel(params, resolveValueFormatter, {
      rowOptions,
      resolveField,
      formatHeader: () => timeHeader(at.time, timeZone),
    });
    last = { key, model: model.rows.length > 0 ? model : null };
    return last.model;
  };
}
