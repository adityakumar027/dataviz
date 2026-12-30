import {
  type DataFrame,
  type Field,
  FieldColorModeId,
  formattedValueToString,
  getDisplayProcessor,
  getFieldDisplayName,
  type GrafanaTheme2,
  type ValueFormatter,
} from '@grafana/data';
import { GraphTransform, StackingMode } from '@grafana/schema';
import { type LineSeriesOption } from 'echarts';
import { type OptionDataValue } from 'echarts/types/src/util/types';
import { toSymlog } from 'lib/echarts/axes/symlog';
import { getSymlogThresholds } from 'lib/echarts/axes/yAxes';
import { getBarRadius } from 'lib/echarts/options/cartesian';
import { resolveFieldStyleOptions } from 'lib/echarts/converters/fieldOverrides';
import { connectStackedLines, stackTop } from 'lib/echarts/converters/stackedLines';
import {
  estimateBarThickness,
  getBarFillColor,
  getBarGaps,
  getOverlapBarGaps,
  getBarLabelFontSize,
  getBarValueEndRadius,
  hasPerBarColor,
  resolvePanelStacking,
  toPercentOfTotal,
} from 'lib/echarts/options/bars';
import {
  type CartesianBandLayout,
  type CartesianDataInput,
  type CartesianSeriesSource,
  type CartesianValueSource,
  type ResolvedSeriesValues,
} from 'lib/echarts/converters/types';
import { getFieldConfigFromField } from 'lib/grafana/fields/fieldConfig';
import { type PanelOptions } from 'types';

/**
 * The drawn values, label texts and data items of the cartesian series, shared by
 * the time and the category converter. A drawn value differs from the field
 * value for percent stacking (the share of the stack), for the "Negative Y"
 * transform and on a symlog axis. Then each data item carries the field value last, where the tooltip
 * and the value labels read it (see `unwrapEChartsValue`).
 */

/**
 * Drawn values of every source: the `drawnValues` of a stack of lines, the percent of the stack total,
 * then the "Negative Y" transform. Last, the connected points of the stacked lines go on their
 * segments (see `connectStackedLines`).
 */
export function resolveDrawnValues(
  sources: CartesianValueSource[],
  stacking: StackingMode
): Array<Array<number | null>> {
  const drawn = sources.map(({ values, drawnValues }) => drawnValues ?? values);
  const stacks = getStacks(sources);
  if (stacking === StackingMode.Percent) {
    // Each stack has its own total (see `getStacks`).
    for (const stackedIndexes of stacks.values()) {
      const shares = toPercentOfTotal(stackedIndexes.map((index) => drawn[index]));
      stackedIndexes.forEach((index, i) => (drawn[index] = shares[i]));
    }
  }
  const negated = drawn.map((values, index) =>
    isNegativeY(sources[index].field) ? values.map((value) => (value == null ? null : -value)) : values
  );
  // A symlog axis is a value axis of symlog positions (`lib/echarts/axes/symlog.ts`). A series in a stack draws the
  // distance from the position of the stack below it to the position of its top, because ECharts adds these values.
  const symlog = getSymlogThresholds(
    sources.map((source) => source.field),
    stacking
  );
  const result = negated.map((values, index) => {
    const threshold = symlog[index];
    if (threshold == null) {
      return values;
    }
    const indexes = sources[index].stacked ? [...stacks.values()].find((stack) => stack.includes(index)) : undefined;
    const stack = indexes?.map((member) => negated[member]) ?? [values];
    const k = indexes?.indexOf(index) ?? 0;
    return values.map((value, point) => {
      if (value == null) {
        return null;
      }
      const top = stackTop(stack, k, point);
      return toSymlog(top, threshold) - toSymlog(top - value, threshold);
    });
  });
  for (const lines of stacks.values()) {
    const xs = sources[lines[0]]?.xs;
    if (!sources[lines[0]].isBar && xs && lines.some((index) => sources[index].connected)) {
      const connected = connectStackedLines(
        xs,
        lines.map((index) => result[index]),
        lines.map((index) => sources[index].connected ?? [])
      );
      lines.forEach((index, i) => (result[index] = connected[i]));
    }
  }
  return result;
}

/**
 * The y position where each source draws each point: the drawn value (see `resolveDrawnValues`), plus the
 * values below it for a source in a stack. A "Constant" source has the position of its line at each point.
 */
export function resolveDrawnPositions(
  sources: CartesianValueSource[],
  stacking: StackingMode
): Array<Array<number | null>> {
  const positions = resolveDrawnValues(sources, stacking);
  for (const indexes of getStacks(sources).values()) {
    const stack = indexes.map((index) => positions[index]);
    const tops = stack.map((values, k) => values.map((_, point) => stackTop(stack, k, point)));
    indexes.forEach((index, k) => (positions[index] = tops[k]));
  }
  // The line of a "Constant" series is at its one drawn value at each point, so the hover finds the line there.
  return positions.map((values, i) => {
    if (!isConstant(sources[i].field, sources[i].isBar)) {
      return values;
    }
    const line = values.find((value) => value != null) ?? null;
    return values.map(() => line);
  });
}

/**
 * The indexes of the stacked sources, by stack. A source without a `stackId` is in the one stack of its
 * draw style: bars and lines stack in different groups (see `LINE_STACK_GROUP_ID`).
 */
export function getStacks(sources: CartesianValueSource[]): Map<string, number[]> {
  const stacks = new Map<string, number[]>();
  sources.forEach((source, index) => {
    if (source.stacked) {
      const id = source.stackId ?? (source.isBar ? 'bar' : 'line');
      stacks.set(id, [...(stacks.get(id) ?? []), index]);
    }
  });
  return stacks;
}

/** Core Time series / Bar chart `custom.transform: negative-Y`: the series draws below zero. */
export function isNegativeY(field: Field): boolean {
  return getFieldConfigFromField(field).custom?.transform === GraphTransform.NegativeY;
}

/**
 * Core Time series `custom.transform: constant`: the series draws a line across the plot at its first value
 * (see `constantLine` of `resolveSeriesValues`). A bar series ignores it.
 */
export function isConstant(field: Field, isBar: boolean): boolean {
  return !isBar && getFieldConfigFromField(field).custom?.transform === GraphTransform.Constant;
}

/**
 * The values of a "Constant" series. The series draws only its first value, as core `preparePlotData2`. The
 * tooltip shows the first value at each point, as core.
 */
export function constantValues(values: Array<number | null>) {
  const first = values.findIndex((value) => value != null);
  return {
    values: values.map(() => values[first] ?? null),
    drawnValues: values.map((value, i) => (i === first ? value : null)),
  };
}

/**
 * Value label text for each point of a bar series. Percent stacking labels the
 * share with the `percentunit` unit, as core `prepConfig`; otherwise the label is
 * the field value with its unit, decimals and value mappings.
 */
export function getBarLabelTexts(
  source: CartesianValueSource,
  drawn: Array<number | null>,
  percent: boolean,
  formatValue: ValueFormatter,
  theme: GrafanaTheme2
): string[] {
  if (percent && source.stacked) {
    const share = getDisplayProcessor({
      field: { ...source.field, config: { ...source.field.config, unit: 'percentunit' } },
      theme,
    });
    return drawn.map((value) => (value == null ? '' : formattedValueToString(share(Math.abs(value)))));
  }
  return source.values.map((value) => (value == null ? '' : formattedValueToString(formatValue(value))));
}

/**
 * Per-bar fill colors, or `undefined` when the series has one color. "Color by
 * field" colors each bar from that field's display color at the same row. A
 * field with thresholds colors each bar from its threshold step; a colored value
 * mapping colors the bars it matches, and the other bars keep the series color.
 * See core `prepConfig` in `public/app/plugins/panel/barchart/utils.ts`.
 */
export function getPerBarColors(
  source: CartesianValueSource & { color: string },
  colorField: Field | undefined,
  rows: Array<number | null>,
  theme: GrafanaTheme2
): Array<string | undefined> | undefined {
  if (!source.isBar) {
    return undefined;
  }
  if (colorField) {
    const display = colorField.display;
    return rows.map((row) => (row == null || !display ? undefined : display(colorField.values[row]).color));
  }
  const { field } = source;
  if (!hasPerBarColor(field) || !field.display) {
    return undefined;
  }
  if (field.config.color?.mode === FieldColorModeId.Thresholds) {
    const display = field.display;
    return source.values.map((value) => (value == null ? undefined : display(value).color));
  }
  // The display color of an unmapped value is the palette color by Grafana's
  // series index, which is off by one per label column (see
  // `getCartesianSeriesColor`). A fixed series color keeps only the mapping colors.
  const display = getDisplayProcessor({
    field: { ...field, config: { ...field.config, color: { mode: FieldColorModeId.Fixed, fixedColor: source.color } } },
    theme,
  });
  return source.values.map((value) => (value == null ? undefined : display(value).color));
}

/** The "Color by field" field in a frame, matched by display name or name, as core `prepSeries`. */
export function findColorByField(
  frame: DataFrame,
  frames: DataFrame[],
  options: Pick<PanelOptions, 'colorByField'>
): Field | undefined {
  const name = options.colorByField;
  if (!name) {
    return undefined;
  }
  return frame.fields.find((field) => getFieldDisplayName(field, frame, frames) === name || field.name === name);
}

/**
 * ECharts data items of one series. With no transform, per-bar color or radius
 * the items are the plain values (category axis) or `[x, value]` pairs (time
 * axis), as before. A transformed point adds the field value as a last dimension.
 * https://echarts.apache.org/en/option.html#series-bar.data
 */
export function buildCartesianData(input: CartesianDataInput): LineSeriesOption['data'] {
  const { xs, drawn, values, horizontal, colors, radius = 0, barFillOpacity } = input;
  const connected = new Set(input.connected);
  // A category series has one form: ECharts reads a plain value between `[index, value]` items as the first
  // category. A time point always has its x, so only a transformed point adds the field value.
  const seriesTransformed = !xs && drawn.some((value, i) => value !== (values[i] ?? null));
  return drawn.map((value, i) => {
    const raw = values[i] ?? null;
    const transformed = seriesTransformed || value !== raw;
    let point: OptionDataValue | OptionDataValue[];
    if (xs) {
      point = transformed ? [xs[i], value, raw] : [xs[i], value];
    } else if (transformed) {
      point = horizontal ? [value, i, raw] : [i, value, raw];
    } else {
      point = value;
    }

    const color = colors?.[i];
    const itemStyle = {
      ...(color ? { color: getBarFillColor(color, barFillOpacity), borderColor: color } : {}),
      ...(radius > 0 && value != null ? { borderRadius: getBarValueEndRadius(radius, value, horizontal) } : {}),
    };
    if (connected.has(i)) {
      return { value: point, symbol: 'none' };
    }
    if (raw == null && value != null) {
      // The point draws with no field value (a stack adds 0), so the hover of its symbol shows no item tooltip.
      // https://echarts.apache.org/en/option.html#series-line.data.tooltip
      return { value: point, tooltip: { show: false } };
    }
    return Object.keys(itemStyle).length > 0 ? { value: point, itemStyle } : point;
  });
}

/**
 * Data, value labels and bar spacing of every series, as core Bar chart. Percent
 * stacking and "Negative Y" set the drawn values; the last stacked bar and the
 * unstacked bars get the value-end corner radius; the value label size fits the
 * estimated bar thickness.
 */
export function resolveSeriesValues(
  sources: CartesianSeriesSource[],
  layout: CartesianBandLayout,
  options: PanelOptions,
  theme: GrafanaTheme2
): ResolvedSeriesValues[] {
  const stacking = resolvePanelStacking(options);
  const percent = stacking === StackingMode.Percent;
  const drawn = resolveDrawnValues(sources, stacking);
  // The last bar of each bar stack gets the value-end corners. Each bar stack takes one slot.
  const barStacks = [...getStacks(sources).values()].filter((indexes) => sources[indexes[0]].isBar);
  const topStacked = new Set(barStacks.map((indexes) => indexes[indexes.length - 1]));
  // Overlapping bars (core Time series) share one slot.
  const slots = layout.overlapBars
    ? Math.min(1, sources.filter((source) => source.isBar).length)
    : sources.filter((source) => source.isBar && !source.stacked).length + barStacks.length;
  const barGaps = layout.overlapBars ? getOverlapBarGaps() : getBarGaps(slots, options.groupWidth);

  const labelTexts = sources.map((source, i) =>
    source.isBar ? getBarLabelTexts(source, drawn[i], percent, source.formatValue, theme) : undefined
  );
  // A "Bar width" of the panel or of the field fixes the bar thickness, so "Group width" does not make the bars
  // thinner. A bar with no width still becomes thinner, and the labels of all bars have one size.
  const fixedWidths = sources.every(
    (source) => !source.isBar || resolveFieldStyleOptions(source.field, options).barWidth
  );
  const labelGroupWidth = fixedWidths ? undefined : options.groupWidth;
  const thickness = estimateBarThickness(layout.plotLength ?? 0, layout.bandCount, slots, labelGroupWidth);
  // Only a bar that draws a label may set the label size. A NaN bar draws nothing, so its
  // "No value" text must not shrink the labels of the other bars.
  const barTexts = labelTexts.flatMap((texts, i) =>
    (texts ?? []).filter((text, point) => text !== '' && isDrawnValue(drawn[i][point]))
  );
  const labelFontSize =
    layout.plotLength == null && options.text?.valueSize == null
      ? undefined
      : getBarLabelFontSize(barTexts, thickness, layout.horizontal, options.text?.valueSize);
  const radius = getBarRadius(options.barRadius) ?? 0;

  return sources.map((source, i) => {
    const data = buildCartesianData({
      xs: source.xs,
      drawn: drawn[i],
      values: source.values,
      horizontal: layout.horizontal,
      colors: getPerBarColors(source, source.colorField, source.rows, theme),
      radius: source.isBar && (!source.stacked || topStacked.has(i)) ? radius : 0,
      barFillOpacity: resolveFieldStyleOptions(source.field, options).barFillOpacity,
      connected: source.connected,
    });
    if (!source.isBar) {
      // The drawn value, so the line of a "Constant" series is at the symlog position on a symlog axis.
      const constant = isConstant(source.field, false) ? drawn[i].find((value) => value != null) : undefined;
      return constant == null
        ? { data }
        : { data, constantLine: layout.horizontal ? { xAxis: constant } : { yAxis: constant } };
    }
    return { data, labelTexts: labelTexts[i], labelFontSize, barGaps };
  });
}

/** A value that a bar can draw: not missing and not NaN. */
function isDrawnValue(value: number | null | undefined): value is number {
  return value != null && !Number.isNaN(value);
}
