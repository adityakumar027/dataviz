import {
  colorManipulator,
  type DataFrame,
  type Field,
  FieldType,
  formatLabels,
  getFieldDisplayName,
  type GrafanaTheme2,
  outerJoinDataFrames,
  type TimeRange,
} from '@grafana/data';
import { type BoxplotSeriesOption, type CandlestickSeriesOption, type ScatterSeriesOption } from 'echarts';
import { candlestickDefaultNames } from 'editor/cartesian';
import { type EChartsFieldConfig, type MultiValueSeriesType } from 'editor/types';
import { type ChartContext, type ChartDataIssue, type MultiValueCartesianOption } from 'lib/echarts/charts/types';
import { findCategoricalFrame, framesHaveTimeField, resolveCategoriesFromFrame } from 'lib/echarts/converters/frames';
import { type CategoryCartesianData } from 'lib/echarts/converters/types';
import { getSeriesColor } from 'lib/echarts/style';
import { getHiddenSeriesNames, getSeriesColorOverride } from 'lib/grafana/fields/seriesConfig';
import { filterUnsupportedFields } from 'lib/grafana/filtering';
import { isNumberField, isStringField, isTimeField } from 'lib/grafana/narrowing';
import { withSourceRowLinks } from 'lib/grafana/sourceRowLinks';
import { type TimeSpan } from 'lib/grafana/time/outsideRange';
import { type FieldTypedDataFrame } from 'lib/grafana/types';
import { type PanelOptions } from 'types';

// Multi-value cartesian series carry several aligned dimensions per x position
// instead of the single value of line/bar (`null` renders a gap):
// - candlestick: `[open, close, low, high]`
//   (see https://echarts.apache.org/en/option.html#series-candlestick.data)
// - boxplot: `[min, Q1, median, Q3, max]`
//   (see https://echarts.apache.org/en/option.html#series-boxplot.data)

/** The values of a candle. The ECharts data order is different: `[open, close, low, high]`. */
export const CANDLESTICK_FIELDS = ['open', 'high', 'low', 'close'] as const;
/** ECharts boxplot data order, and the field names of a five-number frame. */
export const BOXPLOT_FIELDS = ['min', 'q1', 'median', 'q3', 'max'];

/** First numeric field whose name matches `name` (case-insensitive). A field without a name does not match. */
function findNumericFieldByName(frame: DataFrame, name: string): Field<number> | undefined {
  return frame.fields.find((field) => isNumberField(field) && field.name?.toLowerCase() === name);
}

/** Whether `frame` has a numeric field for every `name` (case-insensitive). */
function frameHasNumericFieldsNamed(frame: DataFrame, names: readonly string[]): boolean {
  return names.every((name) => findNumericFieldByName(frame, name) !== undefined);
}

/**
 * The multi-value series type a frame's fields describe, by name convention:
 * OHLC (`open`/`high`/`low`/`close`) → candlestick; five-number summary
 * (`min`/`q1`/`median`/`q3`/`max`) → boxplot. `undefined` when neither is fully
 * present.
 *
 * Detection is intentionally name-based, not "N numeric fields": a plain
 * multi-series frame (e.g. four metric columns) must never be mistaken for a
 * candlestick/boxplot. So the short default names of a candlestick (`o`, `max`) and
 * its fallbacks do not count here. Only the first frame with a numeric field is
 * inspected.
 */
export function resolveMultiValueSeriesType(frames: DataFrame[]): MultiValueSeriesType | undefined {
  const frame = findCategoricalFrame(frames);
  if (!frame) {
    return undefined;
  }
  if (frameHasNumericFieldsNamed(frame, CANDLESTICK_FIELDS)) {
    return 'candlestick';
  }
  if (frameHasNumericFieldsNamed(frame, BOXPLOT_FIELDS)) {
    return 'boxplot';
  }
  return undefined;
}

/** Whether the data is shaped for a multi-value cartesian type (candlestick/boxplot). */
export function framesLookMultiValue(frames: DataFrame[]): boolean {
  return resolveMultiValueSeriesType(frames) !== undefined;
}

/** Positional dimension array for one row: `field.values[row] ?? null` per field. No row gives all `null` (a gap). */
function rowValues(fields: Array<Field<number>>, row: number | undefined) {
  // Index -1 has no value, so a missing row reads as `null` in the same way as a missing value.
  return fields.map((field) => field.values[row ?? -1] ?? null);
}

/**
 * Row indices to render, constrained to the dashboard time range.
 *
 * The multi-value chart draws on a category x-axis (one category per row), so it
 * cannot pin its extent to the time range the way a `time` axis does. Instead,
 * when the frame has a time field we drop rows outside `[from, to]` so the panel
 * responds to time-range changes and stays aligned with the dashboard window
 * (matching Grafana's native candlestick). Frames without a time field (e.g. a
 * categorical boxplot) keep every row.
 */
function resolveRowIndices(
  frame: FieldTypedDataFrame<number | unknown, EChartsFieldConfig>,
  timeRange?: TimeRange
): number[] {
  const allRows = Array.from({ length: frame.length }, (_, row) => row);
  const timeField = frame.fields.find(isTimeField);
  if (!timeField || !timeRange) {
    return allRows;
  }

  const from = timeRange.from.valueOf();
  const to = timeRange.to.valueOf();
  return allRows.filter((row) => {
    const value = timeField.values[row];
    return value >= from && value <= to;
  });
}

/**
 * X-axis labels for a multi-value frame, one per rendered row.
 *
 * A candlestick frame is structurally a wide time series, so a time field (when
 * present) labels each item by its timestamp. Timezone-aware formatting is a
 * render-step concern; a stable ISO label keeps the category axis deterministic.
 * Otherwise this falls back to the shared string/row-index categories.
 */
function resolveMultiValueCategories(
  frame: FieldTypedDataFrame<number | string, EChartsFieldConfig>,
  rows: number[]
): string[] {
  const timeField = frame.fields.find(isTimeField);
  if (!timeField) {
    const categories = resolveCategoriesFromFrame(frame);
    return rows.map((row) => categories[row]);
  }

  return rows.map((row) => {
    const value = timeField.values[row];
    return new Date(value).toISOString();
  });
}

type CandlestickFields = Partial<Record<(typeof CANDLESTICK_FIELDS)[number], Field<number>>>;
type CandlestickOptions = Pick<PanelOptions, 'fields'>;

/**
 * The source field of each candle value: the field that the option names, else the first field with a default name.
 * With no open and no close, the first number field is open, also when the option names an open, as core.
 * A name is the display name or the field name, as the field picker saves them. `frames` are all frames of the panel,
 * because the picker makes its display names from them.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/fields.ts
 */
function findCandlestickFields(
  drawn: DataFrame[],
  frames: DataFrame[],
  { fields: selected }: CandlestickOptions
): CandlestickFields {
  const numbers = drawn.flatMap((frame) =>
    frame.fields
      .filter(isNumberField)
      .map((field) => ({ field, names: [field.name, getFieldDisplayName(field, frame, frames)] }))
  );
  const found: CandlestickFields = {};
  for (const key of CANDLESTICK_FIELDS) {
    const option = selected?.[key];
    const byOption = option ? numbers.find(({ names }) => names.includes(option)) : undefined;
    // The order of the names wins over the order of the fields: `high` is used before `max`.
    const byDefault = candlestickDefaultNames[key].flatMap((defaultName) =>
      numbers.filter(({ names }) => names.some((name) => name?.toLowerCase() === defaultName))
    );
    found[key] = (byOption ?? byDefault[0])?.field;
  }
  if (!found.open && !found.close) {
    found.open = numbers[0]?.field;
  }
  return found;
}

/**
 * Fill the values that have no source field, as core: close is the next open, open is the previous close, and high
 * and low are the open field. A value whose option names a field that is not in the data is not filled.
 */
function fillCandlestickFields(found: CandlestickFields, { fields: selected }: CandlestickOptions): CandlestickFields {
  let { open, close } = found;
  if (open && !close && !selected?.close) {
    // The last candle has no next open, so its close is its open.
    close = { ...open, values: [...open.values.slice(1), ...open.values.slice(-1)] };
  } else if (close && !open && !selected?.open) {
    // The first candle has no previous close, so its open is its close.
    open = { ...close, values: [...close.values.slice(0, 1), ...close.values.slice(0, -1)] };
  }
  return {
    open,
    high: found.high ?? (selected?.high ? undefined : open),
    low: found.low ?? (selected?.low ? undefined : open),
    close,
  };
}

/** The fields in the order of the ECharts data, `[open, close, low, high]`, or `null` when one is missing. */
function packCandlestickFields({ open, high, low, close }: CandlestickFields): Array<Field<number>> | null {
  return open && high && low && close ? [open, close, low, high] : null;
}

/** The five fields of a boxplot frame in the order of the ECharts data, or `null` when one is missing. */
function resolveBoxplotFields(frame: DataFrame): Array<Field<number>> | null {
  const fields = BOXPLOT_FIELDS.map((name) => findNumericFieldByName(frame, name));
  return fields.every((field) => field !== undefined) ? fields : null;
}

/**
 * `[min, q1, median, q3, max]` of raw values. Null, NaN and infinite values are not used: an infinite value
 * moves the boxes of all fields off the chart. No value gives five nulls, so the item draws no box.
 *
 * The quartiles use linear interpolation, as numpy and R do by default. This is the calculation of
 * `number.quantile` of ECharts, which is not imported: an import of the ECharts runtime here adds ECharts to
 * the entry bundle of each panel.
 * https://github.com/apache/echarts/blob/master/src/util/number.ts
 */
export function fiveNumberSummary(values: Array<number | null | undefined>): Array<number | null> {
  const sorted = values.filter((value): value is number => Number.isFinite(value));
  sorted.sort((a, b) => a - b);
  return [0, 0.25, 0.5, 0.75, 1].map((p) => {
    if (sorted.length === 0) {
      return null;
    }
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    // The last value has no upper neighbor: `p` is 1 there, so the fraction is 0.
    const fraction = position - lower;
    return fraction > 0 ? sorted[lower] + fraction * (sorted[lower + 1] - sorted[lower]) : sorted[lower];
  });
}

/** One calculated box: the item of the boxplot series, the values outside its whiskers, and the mean. */
export interface RawBoxplotStats {
  /** `[lower whisker, q1, median, q3, upper whisker]`. An item can hold `null` at runtime (a gap). */
  box: number[];
  outliers: number[];
  mean: number | null;
}

/**
 * The box of raw values with the 1.5 × IQR rule of Tukey, the default of matplotlib and R: each whisker ends at
 * the last value that is not more than 1.5 times the interquartile range from the box. The values after the
 * whiskers are the outliers. A whisker does not go into the box, as in matplotlib.
 * https://matplotlib.org/stable/api/_as_gen/matplotlib.pyplot.boxplot.html
 */
export function rawBoxplotStats(values: Array<number | null | undefined>): RawBoxplotStats {
  const [, q1, median, q3] = fiveNumberSummary(values);
  if (q1 == null || median == null || q3 == null) {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- ECharts has no type for a `null` gap
    return { box: [null, null, null, null, null] as unknown as number[], outliers: [], mean: null };
  }
  const reach = 1.5 * (q3 - q1);
  const outliers: number[] = [];
  let lower = q1;
  let upper = q3;
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) {
      continue;
    }
    sum += value;
    count++;
    if (value < q1 - reach || value > q3 + reach) {
      outliers.push(value);
    } else {
      lower = Math.min(lower, value);
      upper = Math.max(upper, value);
    }
  }
  // A sum of large values can overflow to infinity. Then the mean is a running mean, which stays in the range
  // of the values. The two divisions keep `value - mean` from an overflow with values of opposite signs.
  let mean = sum / count;
  if (!Number.isFinite(mean)) {
    mean = 0;
    let seen = 0;
    for (const value of values) {
      if (value != null && Number.isFinite(value)) {
        seen++;
        mean += value / seen - mean / seen;
      }
    }
    // The mean of finite values is finite: a rounding error at the limit does not give infinity.
    mean = Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, mean));
  }
  // Equal outliers draw on the same spot, so each value is kept one time (a field of mostly zeros has many).
  return { box: [lower, q1, median, q3, upper], outliers: [...new Set(outliers)], mean };
}

/**
 * How a rendered multi-value item maps back to the frame: `fields` in ECharts
 * data (dimension) order and `rows[dataIndex]` giving the frame row each item
 * was built from. The row indirection matters because time-based frames drop
 * rows outside the dashboard range (see `resolveRowIndices`), so `dataIndex` is
 * not the frame row. A boxplot item of a category that its frame does not have
 * has no row. Consumed by the tooltip footer to resolve data links.
 */
export interface MultiValueSourceMapping {
  fields: Array<Field<number>>;
  rows: Array<number | undefined>;
  /**
   * The raw field of each item of a calculated boxplot, for the unit and decimals of the tooltip. Such an item
   * comes from all rows of one field, so `fields` and `rows` are empty and no data link applies.
   */
  itemFields?: Array<Field<number>>;
  /**
   * Calculates the items of a calculated boxplot, one for each field of `itemFields`. Without it, the items are
   * read from `fields` and `rows`. It sorts the values, so only `buildBoxplots` calls it: the tooltip does not
   * sort the values again.
   */
  stats?: () => RawBoxplotStats[];
}

/** One {@link MultiValueSourceMapping} for each drawn series, in series order. Empty when unavailable. */
export function resolveMultiValueSources(ctx: ChartContext<MultiValueSeriesType>): MultiValueSourceMapping[] {
  const frames = filterUnsupportedFields(ctx.frames);
  if (ctx.seriesType === 'boxplot') {
    // A series hidden with the legend is not drawn, so it has no series index (see `buildMultiValueOption`).
    const { series } = resolveBoxplotSeries(frames, ctx.timeRange);
    const hidden = getHiddenSeriesNames(
      ctx.fieldConfig,
      series.map(({ name }) => name)
    );
    return series.filter(({ name }) => !hidden.has(name));
  }
  const { frame, fields } = resolveCandlestick(frames, ctx.options);
  const packed = packCandlestickFields(fields);
  return frame && packed ? [{ fields: packed, rows: resolveRowIndices(frame, ctx.timeRange) }] : [];
}

export function multiValueSpans(ctx: ChartContext<MultiValueSeriesType>): TimeSpan[] {
  const frames = filterUnsupportedFields(ctx.frames);
  if (ctx.seriesType === 'candlestick') {
    const { frame, fields } = resolveCandlestick(frames, ctx.options);
    const packed = packCandlestickFields(fields);
    return frame && packed ? itemSpans(frame, packed) : [];
  }
  const drawn = resolveBoxplotFrames(frames);
  if (drawn.length === 0) {
    return resolveRawBoxplotFields(frames).flatMap(({ frame, field }) => itemSpans(frame, [field]));
  }
  // `resolveBoxplotFrames` returns only frames with a full field set.
  return drawn.flatMap((frame) => itemSpans(frame, resolveBoxplotFields(frame)!));
}

function itemSpans(frame: DataFrame, fields: Array<Field<number>>): TimeSpan[] {
  const times = frame.fields.find(isTimeField)?.values;
  if (!times) {
    return [[-Infinity, Infinity]];
  }
  let first = Infinity;
  let last = -Infinity;
  times.forEach((time, row) => {
    if (Number.isFinite(time) && fields.every(({ values }) => Number.isFinite(values[row]))) {
      first = Math.min(first, time);
      last = Math.max(last, time);
    }
  });
  return first <= last ? [first, last].map((time): TimeSpan => [time, time]) : [];
}

/** The time or category field of a frame: the x value of each row. */
const isXField = (field: Field) => isTimeField(field) || isStringField(field);

/**
 * The frames a boxplot draws, one series for each. Each frame with a full field set is one series. If no frame
 * has the full set, the frames are joined on their time or category field, and the joined frame is the one series.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/transformations/transformers/joinDataFrames.ts
 */
function resolveBoxplotFrames(frames: DataFrame[]): DataFrame[] {
  const full = frames.filter((frame) => resolveBoxplotFields(frame) !== null);
  if (full.length > 0 || frames.length < 2 || !frames.every((frame) => frame.fields.some(isXField))) {
    return full;
  }
  const joined = outerJoinDataFrames({ frames, joinBy: isXField });
  return joined && frameHasNumericFieldsNamed(joined, BOXPLOT_FIELDS)
    ? [withSourceRowLinks(joined, frames, ({ fields }) => fields.find(isXField))]
    : [];
}

/**
 * The name of each boxplot series: the frame name, then the refId. A legend item and a color override act on a
 * name, so each name is unique. One query can return several frames with the same name (for example, one for each
 * host), so a name that repeats gets the labels of the frame. A name that still repeats gets a number, from 2.
 * A number never makes the name of another frame, so a frame keeps the name that it has without the numbers.
 */
function boxplotSeriesNames(frames: DataFrame[]): string[] {
  const base = frames.map((frame) => seriesName(frame, frame.refId ?? 'Boxplot'));
  const names = frames.map((frame, index) => {
    const repeats = base.indexOf(base[index]) !== base.lastIndexOf(base[index]);
    const labels = repeats ? resolveBoxplotFields(frame)?.[2].labels : undefined;
    return labels ? `${base[index]} ${formatLabels(labels)}` : base[index];
  });
  // The names of the frames are taken before a number is added to a name that repeats.
  const taken = new Set(names);
  return names.map((name, index) => {
    if (names.indexOf(name) === index) {
      return name;
    }
    let count = 2;
    while (taken.has(`${name} ${count}`)) {
      count++;
    }
    taken.add(`${name} ${count}`);
    return `${name} ${count}`;
  });
}

/** One boxplot series: its legend name and how its items map back to the frame. */
interface BoxplotSeriesSource extends MultiValueSourceMapping {
  name: string;
}

/**
 * The raw number fields of a calculated boxplot, each with its frame: all number fields of all frames. Empty
 * when a number field has a five-number name, because that data is a summary with a field missing.
 */
function resolveRawBoxplotFields(frames: DataFrame[]): Array<{ field: Field<number>; frame: DataFrame }> {
  const raw = frames.flatMap((frame) => frame.fields.filter(isNumberField).map((field) => ({ field, frame })));
  return raw.some(({ field }) => BOXPLOT_FIELDS.includes(field.name?.toLowerCase())) ? [] : raw;
}

/**
 * The boxplot series of the frames and the categories they share. The x-axis has the categories of all frames in
 * the order they are first seen (time categories are in time order). `rows` has one entry for each category.
 * Without a five-number frame, the one series has one calculated item for each raw number field, and the
 * category is the display name of the field.
 */
function resolveBoxplotSeries(
  frames: DataFrame[],
  timeRange?: TimeRange
): { categories: string[]; series: BoxplotSeriesSource[] } {
  const drawn = resolveBoxplotFrames(frames);
  const raw = drawn.length === 0 ? resolveRawBoxplotFields(frames) : [];
  if (raw.length > 0) {
    return {
      categories: raw.map(({ field, frame }) => getFieldDisplayName(field, frame, frames) ?? ''),
      series: [
        {
          // The refId names the series only when all boxes come from one query. An empty refId is no name.
          name: (new Set(raw.map(({ frame }) => frame.refId)).size === 1 && raw[0].frame.refId) || 'Boxplot',
          fields: [],
          rows: [],
          itemFields: raw.map(({ field }) => field),
          // Rows outside the dashboard time range are not used.
          stats: () =>
            raw.map(({ field, frame }) =>
              rawBoxplotStats(resolveRowIndices(frame, timeRange).map((row) => field.values[row]))
            ),
        },
      ],
    };
  }
  const names = boxplotSeriesNames(drawn);
  const parts = drawn.map((frame, index) => {
    const rows = resolveRowIndices(frame, timeRange);
    return {
      name: names[index],
      // `resolveBoxplotFrames` returns only frames with a full field set.
      fields: resolveBoxplotFields(frame)!,
      rows,
      labels: resolveMultiValueCategories(frame, rows),
      hasTime: frame.fields.some(isTimeField),
    };
  });
  if (parts.length === 1) {
    return { categories: parts[0].labels, series: parts };
  }
  // shortcut: with several frames, a category that repeats in one frame keeps only its last row. Upgrade when a
  // user needs repeated categories across queries.
  const categories = [...new Set(parts.flatMap((part) => part.labels))];
  if (parts.every((part) => part.hasTime)) {
    // The ISO labels sort in time order. The time brush needs the categories in time order.
    categories.sort();
  }
  const categoryIndex = new Map(categories.map((category, index) => [category, index]));
  return {
    categories,
    series: parts.map(({ name, fields, rows, labels }) => {
      const categoryRows = new Array<number | undefined>(categories.length).fill(undefined);
      labels.forEach((label, i) => {
        categoryRows[categoryIndex.get(label)!] = rows[i];
      });
      return { name, fields, rows: categoryRows };
    }),
  };
}

/**
 * `JoinNullMode` "retain": the join keeps `null`s and fills rows a frame does not have with `undefined`.
 * The constant is `@grafana/data` internal (`joinDataFrames.d.ts`).
 */
const NULL_RETAIN = 1;

/**
 * The frame in time order, as core `maybeSortFrame`, because a filled open or close reads the row before or after.
 * `sourceRows` gives the source row of each row. It is not set when the rows are in time order already.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/transformations/transformers/joinDataFrames.ts
 */
function sortByTime(frame: DataFrame): { frame: DataFrame; sourceRows?: number[] } {
  const times = frame.fields.find(isTimeField)?.values;
  if (!times || times.every((time, row) => row === 0 || time >= times[row - 1])) {
    return { frame };
  }
  const sourceRows = times.map((_, row) => row).sort((a, b) => times[a] - times[b]);
  return {
    frame: {
      ...frame,
      fields: frame.fields.map((field) => ({
        ...field,
        values: sourceRows.map((row): unknown => field.values[row]),
        // A data link reads the row of the source frame, as core `regenerateLinksSupplier`.
        getLinks:
          field.getLinks &&
          ((config) => field.getLinks!({ ...config, valueRowIndex: sourceRows[config.valueRowIndex!] })),
      })),
    },
    sourceRows,
  };
}

/**
 * The frame a candlestick reads, and its field for each candle value. Several frames with a time field are joined
 * on time, as the core candlestick does, so one candle can use fields from several queries. A time that a frame does
 * not have gives a gap in the fields of that frame. If two frames have a field with the same name, the field of the
 * first frame is used.
 * The joined frame keeps the name of the first frame, so the legend name and its color override do not change.
 * A joined row without an OHLC value is left out: the category axis has one slot for each row, so the times of
 * a query on another time grid make the candles thin.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/fields.ts
 */
function resolveCandlestick(
  frames: DataFrame[],
  options: CandlestickOptions
): { frame?: DataFrame; fields: CandlestickFields; sourceRows?: number[] } {
  const timed = frames.filter((frame) => frame.fields.some(isTimeField));
  // One frame with a time field needs no join. A frame without a time field is not used, as in the join.
  if (timed.length < 2) {
    const source = timed[0] ?? findCategoricalFrame(frames);
    if (!source) {
      return { fields: {} };
    }
    const sorted = sortByTime(source);
    return {
      ...sorted,
      fields: fillCandlestickFields(findCandlestickFields([sorted.frame], frames, options), options),
    };
  }
  // The fields are found before the join, because the join changes the field names and the display names.
  const found = findCandlestickFields(timed, frames, options);
  // Each frame gets a last field with its row numbers. The join sorts and removes rows, and the row numbers go
  // with them, so this field gives the source row of each joined row.
  const numbered = timed.map((frame) => ({
    ...frame,
    fields: [
      ...frame.fields,
      { name: '', type: FieldType.number, config: {}, values: Array.from({ length: frame.length }, (_, row) => row) },
    ],
  }));
  // One null mode for all fields, so that a value and its row number come from the same source row.
  const joined = outerJoinDataFrames({ frames: numbered, nullMode: () => NULL_RETAIN });
  if (!joined) {
    return { fields: {} };
  }
  // The join puts the time field first, then the other fields of each frame in frame order.
  const [timeField] = joined.fields;
  const sources: Array<Field | undefined> = [
    undefined,
    ...numbered.flatMap(({ fields }) => fields.filter((field) => field !== fields.find(isTimeField))),
  ];
  const joinedIndexes = CANDLESTICK_FIELDS.map((key) => (found[key] ? sources.indexOf(found[key]) : -1));
  const rows = timeField.values.flatMap((_, row) =>
    joinedIndexes.some((index) => joined.fields[index]?.values[row] != null) ? [row] : []
  );
  // The indexes of the row number fields.
  let end = 0;
  const rowNumberIndexes = timed.map((frame) => (end += frame.fields.length));
  const joinedFields: CandlestickFields = {};
  CANDLESTICK_FIELDS.forEach((key, i) => {
    const index = joinedIndexes[i];
    const field: Field | undefined = joined.fields[index];
    if (!field || !isNumberField(field)) {
      return;
    }
    const rowNumbers = joined.fields[rowNumberIndexes.find((rowNumberIndex) => rowNumberIndex > index)!];
    joinedFields[key] = {
      ...field,
      values: rows.map((row) => field.values[row]),
      // A data link reads the row of the source frame, as core `regenerateLinksSupplier` (see `insertNulls.ts`).
      // A time that the source frame does not have gives no row, so the value has no link.
      getLinks:
        field.getLinks &&
        ((config) => {
          const row: unknown = rowNumbers.values[rows[config.valueRowIndex!]];
          return typeof row === 'number' ? field.getLinks!({ ...config, valueRowIndex: row }) : [];
        }),
    };
  });
  return {
    frame: {
      name: findCategoricalFrame(timed)?.name,
      length: rows.length,
      fields: [{ ...timeField, values: rows.map((row): unknown => timeField.values[row]) }],
    },
    fields: fillCandlestickFields(joinedFields, options),
  };
}

/** The fix steps for each candlestick data issue (#931). Rows are numbered from 1. */
export const CANDLESTICK_ISSUE_MESSAGES = {
  'candlestick-time-missing': 'A candlestick needs a time field. Add a time field, or select another series type.',
  'candlestick-fields-missing': (name: string) =>
    `Field ${name} is missing. Select a number field for ${name} in the Candlestick options, or select another series type.`,
  'high-below-low': (row: number) => `Row ${row} has high below low. A candlestick needs high at or above low.`,
};

/**
 * The data issue of a candlestick, or `undefined` when the data fits. A candlestick needs a time field (it has no
 * category axis), a number field, and high at or above low in each row. A value has no field when the data has no
 * number field, or when its option names a field that is not in the data. The series type picker can select
 * candlestick for any data, so the panel shows this issue in place of the chart.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/candlestick/
 */
export function getCandlestickDataIssue(ctx: ChartContext): ChartDataIssue | undefined {
  if (ctx.seriesType !== 'candlestick') {
    return undefined;
  }
  if (!framesHaveTimeField(ctx.frames)) {
    return { reason: 'candlestick-time-missing', message: CANDLESTICK_ISSUE_MESSAGES['candlestick-time-missing'] };
  }
  const { fields, sourceRows } = resolveCandlestick(filterUnsupportedFields(ctx.frames), ctx.options);
  const { high, low } = fields;
  const missing = CANDLESTICK_FIELDS.find((name) => !fields[name]);
  if (!high || !low || missing) {
    return {
      reason: 'candlestick-fields-missing',
      message: CANDLESTICK_ISSUE_MESSAGES['candlestick-fields-missing'](missing ?? CANDLESTICK_FIELDS[0]),
    };
  }
  const row = high.values.findIndex((value, i) => value != null && low.values[i] != null && value < low.values[i]);
  if (row !== -1) {
    const sourceRow = sourceRows?.[row] ?? row;
    return { reason: 'high-below-low', message: CANDLESTICK_ISSUE_MESSAGES['high-below-low'](sourceRow + 1) };
  }
  return undefined;
}

/** The fix steps for each boxplot data issue (#932). Rows are numbered from 1. */
export const BOXPLOT_ISSUE_MESSAGES = {
  'boxplot-fields-missing': (name: string) =>
    `Field ${name} is missing. A boxplot needs the number fields min, q1, median, q3 and max. Rename a field with Organize fields, or select another series type.`,
  /** `series` names the series of the row when the boxplot has more than one. */
  'boxplot-out-of-order': (row: number, lower: string, upper: string, series?: string) =>
    `Row ${row}${series ? ` of ${series}` : ''} has ${lower} above ${upper}. Each row needs min, q1, median, q3 and max in this order.`,
};

/**
 * The data issue of a boxplot, or `undefined` when the data fits. A boxplot needs the number fields min, q1,
 * median, q3 and max in one frame, or across frames that join, or raw number fields with none of these names.
 * The named fields must be in order in each row of each drawn frame.
 */
export function getBoxplotDataIssue(ctx: ChartContext): ChartDataIssue | undefined {
  if (ctx.seriesType !== 'boxplot') {
    return undefined;
  }
  const frames = filterUnsupportedFields(ctx.frames);
  const drawn = resolveBoxplotFrames(frames);
  if (drawn.length === 0) {
    if (resolveRawBoxplotFields(frames).length > 0) {
      return undefined;
    }
    const frame = findCategoricalFrame(frames);
    const missing = BOXPLOT_FIELDS.find((name) => !frame || !findNumericFieldByName(frame, name)) ?? BOXPLOT_FIELDS[0];
    return { reason: 'boxplot-fields-missing', message: BOXPLOT_ISSUE_MESSAGES['boxplot-fields-missing'](missing) };
  }
  for (const frame of drawn) {
    // `resolveBoxplotFrames` returns only frames with a full field set.
    const named = resolveBoxplotFields(frame)!;
    for (let row = 0; row < frame.length; row++) {
      for (let i = 0; i < named.length - 1; i++) {
        const lower = named[i].values[row];
        const upper = named[i + 1].values[row];
        if (lower != null && upper != null && lower > upper) {
          return {
            reason: 'boxplot-out-of-order',
            message: BOXPLOT_ISSUE_MESSAGES['boxplot-out-of-order'](
              row + 1,
              BOXPLOT_FIELDS[i],
              BOXPLOT_FIELDS[i + 1],
              drawn.length > 1 ? boxplotSeriesNames(drawn)[drawn.indexOf(frame)] : undefined
            ),
          };
        }
      }
    }
  }
  return undefined;
}

/** Frame display name for a multi-value series, or a fallback. */
function seriesName(frame: DataFrame, fallback: string): string {
  return frame.name?.trim() ? frame.name : fallback;
}

/**
 * Candlestick series from the OHLC fields of `resolveCandlestick`. Extra fields (volume, moving
 * averages) are ignored here. Returns `null` when any OHLC field is missing.
 *
 * See https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/candlestick/
 */
function buildCandlestick(
  frame: DataFrame,
  candle: CandlestickFields,
  theme: GrafanaTheme2,
  rows: number[],
  zlevel: number | undefined
): CandlestickSeriesOption | null {
  const fields = packCandlestickFields(candle);
  if (!fields) {
    return null;
  }

  return {
    name: seriesName(frame, 'OHLC'),
    type: 'candlestick',
    zlevel,
    data: rows.map((row) => rowValues(fields, row)),
    // Bullish/bearish (`color`/`color0`) styling is a render-step concern; this
    // single color is a fallback derived from the close field.
    itemStyle: { color: getSeriesColor(fields[1], theme) },
  };
}

/**
 * Boxplot fill: the series color at 30% opacity. A series color with its own alpha keeps that alpha, so a
 * transparent color stays hidden. A color that does not parse is returned unchanged.
 */
function getBoxplotFillColor(color: string): string {
  try {
    const values: unknown = colorManipulator.decomposeColor(color).values;
    const alpha = Array.isArray(values) && values.length > 3 ? Number(values[3]) : 1;
    return alpha < 1 ? color : colorManipulator.alpha(color, 0.3);
  } catch {
    return color;
  }
}

/**
 * Boxplot series, one for each frame with five aligned numeric fields (see `resolveBoxplotSeries`). Boxplot has no
 * Grafana-native field convention, so fields are resolved by this plugin's name convention
 * (`min`/`q1`/`median`/`q3`/`max`, case-insensitive). ECharts puts the series side by side in each category.
 * The name is the frame name, then the refId. Raw data is one series of calculated items.
 * https://echarts.apache.org/en/option.html#series-boxplot
 *
 * `markers` are the scatter series of a calculated series, on the category index of each box: the outliers,
 * then the means when the "Show mean" option is on. ECharts has no outlier or mean in the boxplot series.
 * https://echarts.apache.org/en/option.html#series-scatter
 */
function buildBoxplots(
  series: BoxplotSeriesSource[],
  ctx: ChartContext<MultiValueSeriesType>,
  zlevel: number | undefined
): { series: BoxplotSeriesOption[]; markers: ScatterSeriesOption[] } {
  const markers: ScatterSeriesOption[] = [];
  const boxes = series.map(({ name, fields, rows, stats, itemFields }): BoxplotSeriesOption => {
    // A series maps to a legend item by name, so a fixed-color override is read by name. Without one, the
    // median field (or the first raw field) gives a representative series color.
    const color =
      getSeriesColorOverride(ctx.fieldConfig, name, ctx.theme) ??
      getSeriesColor(fields[2] ?? itemFields?.[0], ctx.theme);
    const items = stats?.();
    if (items) {
      markers.push({
        name: 'Outlier',
        type: 'scatter',
        zlevel,
        symbolSize: 6,
        itemStyle: { color },
        data: items.flatMap((item, index) => item.outliers.map((value) => [index, value])),
      });
      if (ctx.options.boxplotShowMean) {
        markers.push({
          name: 'Mean',
          type: 'scatter',
          zlevel,
          symbol: 'diamond',
          itemStyle: { color },
          // A field with no value has no mean: `null` draws no marker.
          data: items.map((item, index) => [index, item.mean]),
        });
      }
    }
    return {
      name,
      type: 'boxplot',
      zlevel,
      // ECharts types boxplot values as `number | '-'`, but the plugin uses `null` for gaps
      // we might get runtime values of null for missing values within echarts, but the types are on the input from grafana
      data: items?.map((item) => item.box) ?? rows.map((row) => rowValues(fields, row)),
      // Boxplot draws its box border, whiskers and median with the stroke, and the
      // tooltip chip reads the stroke too. The fill is the same series color at lower
      // opacity so the solid median line stays visible on top of the box.
      itemStyle: {
        color: getBoxplotFillColor(color),
        borderColor: color,
      },
    };
  });
  return { series: boxes, markers };
}

/**
 * Convert Grafana frames into an ECharts multi-value cartesian chart: candlestick / boxplot.
 *
 * Each x position carries multiple aligned numeric dimensions instead of the
 * single value of line/bar. A candlestick draws one series: several frames are joined
 * on the time field (see `resolveCandlestick`). A boxplot
 * draws one series for each frame. The context's
 * `seriesType` selects both the field mapping and the ECharts series type.
 *
 * The frame's `zLevel.series` (from `options`) is applied to the built series so
 * it paints on its own zrender layer, matching the single-value cartesian paths.
 * When the frame has a time field, rows outside the context's `timeRange` are
 * dropped so the panel tracks the dashboard time window.
 *
 * Returns `null` when no usable multi-value data can be derived, so callers can
 * fall back to a no-data view.
 */
export function multiValueCartesianToEChartsOption(
  ctx: ChartContext<MultiValueSeriesType>
): (CategoryCartesianData<MultiValueCartesianOption['series']> & { markers?: ScatterSeriesOption[] }) | null {
  const { frames: unfilteredFrames, theme, seriesType, timeRange, options } = ctx;
  const frames = filterUnsupportedFields(unfilteredFrames);
  const zlevel = options.zLevel?.series;

  if (seriesType === 'boxplot') {
    const { categories, series } = resolveBoxplotSeries(frames, timeRange);
    // The markers are not in `series`: they have no legend item, and they draw only with their box series.
    return series.length > 0 ? { categories, ...buildBoxplots(series, ctx, zlevel) } : null;
  }

  const { frame, fields } = resolveCandlestick(frames, options);
  if (!frame) {
    return null;
  }

  // Time-based frames are constrained to the dashboard range; categorical frames
  // keep every row (see resolveRowIndices).
  const rows = resolveRowIndices(frame, timeRange);

  const built = buildCandlestick(frame, fields, theme, rows, zlevel);
  if (!built) {
    return null;
  }

  // The single series maps to one legend item by name (not to a Grafana field),
  // so honor a fixed-color override read by name here. This colors both the
  // chart and the legend (which reads `itemStyle.color`). Visibility is applied
  // in `buildMultiValueOption` so the legend keeps the item to toggle it back.
  const colorOverride = getSeriesColorOverride(ctx.fieldConfig, String(built.name ?? ''), theme);
  if (colorOverride) {
    built.itemStyle = { ...built.itemStyle, color: colorOverride };
  }

  return { categories: resolveMultiValueCategories(frame, rows), series: [built] };
}
