import { type DataFrame } from '@grafana/data';
import { toSymlog } from 'lib/echarts/axes/symlog';
import { getSymlogThresholds } from 'lib/echarts/axes/yAxes';
import { collectTimeSeriesFields, forEachTimeSeriesField } from 'lib/echarts/converters/frames';
import { nearestCategoryIndex } from 'lib/echarts/options/annotations';
import { resolvePanelStacking } from 'lib/echarts/options/bars';
import { buildExemplarDiamondSeries } from 'lib/echarts/options/exemplarMarkers';
import { getCartesianSeriesColor } from 'lib/echarts/style';
import { buildExemplarTooltipModel } from 'lib/echarts/tooltip/exemplar';
import { type TooltipModel } from 'lib/echarts/tooltip/types';
import { readExemplarFrames } from 'lib/grafana/exemplars';
import { isNumberField } from 'lib/grafana/narrowing';
import { type CartesianContext } from './types';

// The exemplar markers of the cartesian panel, as core Time series and core Candlestick: a diamond at the time and
// the value of each exemplar of each query, on the first Y axis.
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/plugins/ExemplarsPlugin.tsx

interface Marker {
  x: number;
  y: number;
  color: string;
}

/** The value of the exemplar in the field `name`, or `undefined` when its frame has no such field. */
type ReadLabel = (name: string) => unknown;

/** Gives the marker of an exemplar, or `undefined` when the exemplar has none. */
type PlaceExemplar = (time: number, value: number, label: ReadLabel) => Marker | undefined;

/**
 * The markers of a time axis. An exemplar belongs to the series of its query (`refId`). The color is the color of the
 * first of these series that has the labels of the exemplar, else of the first one. When the legend hides one of
 * them, only the exemplars with all the labels of a drawn one show. Core compares the labels with the series of all
 * the queries, so it mixes two queries that have the same labels.
 */
export function buildTimeExemplarSeries(ctx: CartesianContext) {
  // Not the joined frames of stacked series: the join adds a `name` label to each field.
  const fields = collectTimeSeriesFields(ctx.frames);
  const exemplars = readExemplarFrames(ctx.annotations, ctx.replaceVariables);
  if (fields.length === 0 || exemplars.length === 0) {
    return [];
  }
  const drawnSeries: Array<{ refId?: string; labels: Array<[string, string]>; color: string }> = [];
  forEachTimeSeriesField(ctx.frames, ({ frame: { refId }, field }) => {
    const color = getCartesianSeriesColor(field, ctx.frames, ctx.theme);
    drawnSeries.push({ refId, labels: Object.entries(field.labels ?? {}), color });
  });
  const sourceRefIds: Array<string | undefined> = [];
  forEachTimeSeriesField(ctx.sourceFrames ?? ctx.frames, ({ frame }) => sourceRefIds.push(frame.refId));
  const symlog = getSymlogThresholds(fields, resolvePanelStacking(ctx.options))[0];

  return buildExemplarSeries(ctx, exemplars, ({ refId }) => {
    // A transformation can give the series a new refId. Then an exemplar can belong to each series.
    const isOwn = (other?: string) => !refId || !sourceRefIds.includes(refId) || other === refId;
    const series = drawnSeries.filter((drawn) => isOwn(drawn.refId));
    const allDrawn = sourceRefIds.filter(isOwn).length === series.length;

    return (x, y, label) => {
      if (!allDrawn && !series.some(({ labels }) => labels.every(([name, value]) => label(name) === value))) {
        return undefined;
      }
      // An exemplar does not always have each label of its series, so the color compares the labels that it has.
      const match = series.find(({ labels }) => {
        const shared = labels.filter(([name]) => label(name) !== undefined);
        return shared.length > 0 && shared.every(([name, value]) => label(name) === value);
      });
      return { x, y: symlog == null ? y : toSymlog(y, symlog), color: (match ?? series[0]).color };
    };
  });
}

/**
 * The markers of a candlestick, in the color of the first number field, as core. A marker is at the candle nearest to
 * its time, as an annotation (see `toCategoryAnnotationMarks`). `categoryTimes` are the times of the candles.
 */
export function buildCandlestickExemplarSeries(ctx: CartesianContext, categoryTimes: number[]) {
  const field = ctx.frames.flatMap((frame) => frame.fields).find(isNumberField);
  const exemplars = readExemplarFrames(ctx.annotations, ctx.replaceVariables);
  if (!field || categoryTimes.length === 0 || exemplars.length === 0) {
    return [];
  }
  const color = getCartesianSeriesColor(field, ctx.frames, ctx.theme);
  return buildExemplarSeries(ctx, exemplars, () => (time, y) => {
    const x = nearestCategoryIndex(time, categoryTimes);
    return x >= 0 && x < categoryTimes.length ? { x, y, color } : undefined;
  });
}

/** The series with the markers of the exemplars. No series when there is no marker. */
function buildExemplarSeries(
  ctx: CartesianContext,
  exemplars: DataFrame[],
  placeIn: (frame: DataFrame) => PlaceExemplar
) {
  const markers: Array<Marker & { tooltip: () => TooltipModel }> = [];
  for (const frame of exemplars) {
    const place = placeIn(frame);
    const columns = new Map(frame.fields.map((field): [string, unknown[]] => [field.name, field.values]));
    const times: unknown[] = frame.fields[0].values;
    for (let rowIndex = 0; rowIndex < frame.length; rowIndex++) {
      const label: ReadLabel = (name) => columns.get(name)?.[rowIndex];
      const time = times[rowIndex];
      const value = label('Value');
      if (typeof time !== 'number' || typeof value !== 'number' || !Number.isFinite(time) || !Number.isFinite(value)) {
        continue;
      }
      const marker = place(time, value, label);
      if (marker) {
        // With no frame name, the value field has the label `Value`, as core Time series. Core Heatmap shows the frame name.
        const tooltip = () =>
          buildExemplarTooltipModel({ ...frame, name: undefined }, rowIndex, ctx.theme, ctx.timeZone);
        markers.push({ ...marker, tooltip });
      }
    }
  }
  const series = buildExemplarDiamondSeries(markers, {
    tooltip: (index) => markers[index].tooltip(),
    sink: ctx.tooltipSink,
    zlevel: ctx.options.zLevel?.series,
  });
  return series ? [series] : [];
}
