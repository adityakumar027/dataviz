import {
  type DataFrame,
  type DecimalCount,
  type Field,
  type FieldConfigSource,
  type FieldDisplay,
  FieldType,
  formattedValueToString,
  getDisplayProcessor,
  getFieldColorModeForField,
  getFieldDisplayValues,
  getValueFormat,
  type GrafanaTheme2,
  type InterpolateFunction,
  type ReduceDataOptions,
  type ValueFormatter,
} from '@grafana/data';
import { SortOrder } from '@grafana/schema';
import { PIE_CALC_DEFAULT } from 'editor/pie';
import { type PieSliceModel } from 'lib/echarts/converters/types';
import { getPaletteColorByIndex, getValueFormatter } from 'lib/echarts/style';
import { getHiddenSeriesNames, getSeriesColorOverride, isSeriesHiddenByName } from 'lib/grafana/fields/seriesConfig';

/**
 * Resolve every pie slice (visible and hidden) from Grafana frames using
 * Grafana's own `getFieldDisplayValues` (the engine core's pie/stat panels use),
 * driven by the standard `reduceOptions`. Grafana owns the reduction, multi-frame
 * handling, display name, color, and unit/decimals formatting, so a multi-series
 * response (e.g. one frame per Prometheus series) yields one slice per series:
 *
 * - **Calculate** (`values: false`): each numeric field across every frame becomes
 *   one slice, reduced to a single value by `reduceOptions.calcs[0]`.
 * - **All values** (`values: true`): each row becomes a slice, capped by
 *   `reduceOptions.limit`.
 *
 * `getFieldDisplayValues`' default matcher is numeric-only, so value fields that
 * arrive as text (e.g. a datasource emitting `"12.5"`) must be converted to a
 * numeric field upstream with a "Convert field type" transform. Hidden slices are
 * read by name from `fieldConfig` (pie slices are not Grafana fields, so the
 * override engine cannot target them) and a per-slice fixed-color override always
 * wins.
 *
 * The full slice set (including hidden slices) is ordered by `sort` (Grafana Pie
 * chart "Slice sorting"): `desc` largest-first, `asc` smallest-first, `none` data
 * order; non-finite values sort to the end. Sorting the shared model keeps the
 * chart, legend, and tooltip in the same order. Defaults to `none` here; the panel
 * passes its own default (`desc`) via `PIE_SORT_DEFAULT`.
 *
 * Returns an empty array when no frame yields a numeric slice (`getFieldDisplayValues`
 * emits a "No data" placeholder in that case, which is filtered out).
 *
 * The result is memoized per `series` reference (see `sliceModelCache`): the chart
 * option, tooltip, and legend paths all resolve slices with identical inputs in one
 * render, so this runs the underlying `getFieldDisplayValues` reduction just once.
 */
export function resolvePieSlices(
  series: DataFrame[],
  theme: GrafanaTheme2,
  fieldConfig: FieldConfigSource,
  reduceOptions: ReduceDataOptions | undefined,
  replaceVariables: InterpolateFunction,
  timeZone?: string,
  sort: SortOrder = SortOrder.None
): PieSliceModel[] {
  const deps: readonly unknown[] = [theme, fieldConfig, reduceOptions, replaceVariables, timeZone, sort];
  const cached = sliceModelCache.get(series);
  if (cached && cached.deps.every((dep, index) => Object.is(dep, deps[index]))) {
    return cached.slices;
  }
  const slices = computePieSlices(series, theme, fieldConfig, reduceOptions, replaceVariables, timeZone, sort);
  sliceModelCache.set(series, { deps, slices });
  return slices;
}

/**
 * Last resolved slice model per source-frame array. Keyed on `series` via a
 * `WeakMap` so separate panels keep independent entries and stale frames are
 * garbage-collected; the remaining inputs are compared by identity (all are
 * render-stable) to invalidate the entry on any real change.
 */
const sliceModelCache = new WeakMap<DataFrame[], { deps: readonly unknown[]; slices: PieSliceModel[] }>();

function computePieSlices(
  series: DataFrame[],
  theme: GrafanaTheme2,
  fieldConfig: FieldConfigSource,
  reduceOptions: ReduceDataOptions | undefined,
  replaceVariables: InterpolateFunction,
  timeZone: string | undefined,
  sort: SortOrder
): PieSliceModel[] {
  const displays = getFieldDisplayValues({
    data: series,
    reduceOptions: normalizePieReduceOptions(reduceOptions),
    fieldConfig,
    replaceVariables,
    theme,
    timeZone,
  })
    // Drop the synthetic "No data" placeholder core emits when nothing matched
    // (it carries no source column index).
    .filter((display) => display.colIndex !== undefined);

  const names = displays.map((display) => display.display.title ?? '');
  const hidden = getHiddenSeriesNames(fieldConfig, names);

  // The slice's underlying field name, used as an extra override-match alias.
  // Grafana's `byName` matcher matches a field by its raw name OR its display
  // name, but the display name can be dynamic (labels / multi-frame) and only
  // becomes stable once a `displayName` override pins it — which is why color and
  // visibility overrides otherwise appeared to work only when a displayName
  // override was also defined. Matching the raw field name too closes that gap.
  const fieldNames = displays.map(sourceFieldName);
  // Only alias when the raw name uniquely identifies one slice: in "All values"
  // mode every row shares the value field's name, so it must not match (it would
  // hit every row).
  const aliasFor = (index: number): string | undefined => {
    const fieldName = fieldNames[index];
    const unique =
      fieldName !== '' && fieldNames.indexOf(fieldName) === index && fieldNames.lastIndexOf(fieldName) === index;
    return unique ? fieldName : undefined;
  };

  const slices = displays.map((display, index) => {
    const name = names[index];
    const alias = aliasFor(index);
    const numeric = display.display.numeric;
    const value = typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : undefined;
    // The legend and tooltip toggles match the same names as the viz toggle: the display name, then the alias.
    const hiddenFrom = (area: 'legend' | 'tooltip') =>
      isSeriesHiddenByName(fieldConfig, name, area) ||
      (alias !== undefined && isSeriesHiddenByName(fieldConfig, alias, area));
    // A fixed-color override (matched by display name, then the raw field-name
    // alias) always wins. It is already a CSS color.
    const override =
      getSeriesColorOverride(fieldConfig, name, theme) ??
      (alias ? getSeriesColorOverride(fieldConfig, alias, theme) : undefined);
    const rowColor = reduceOptions?.values ? getRowPaletteColor(display, index, theme) : undefined;
    return {
      name,
      value,
      // Override, else the display processor's color (the field's Color scheme /
      // palette, already theme-resolved), falling back to the classic palette by
      // slice position so slices stay distinct and stable.
      color: override ?? rowColor ?? (display.display.color || getPaletteColorByIndex(index, theme)),
      hidden: hidden.has(name) || (alias !== undefined && isSeriesHiddenByName(fieldConfig, alias)),
      hideFromLegend: hiddenFrom('legend'),
      hideFromTooltip: hiddenFrom('tooltip'),
      field: toSliceField(display, name, value),
      // The real backing column + row, so the tooltip footer resolves the
      // slice's data links (the synthetic `field` above carries none).
      sourceField: sourceField(display),
      sourceRowIndex: display.rowIndex ?? 0,
    };
  });

  // Order the whole set (hidden included, matching core) by value. `Array.sort` is
  // stable, so `none` keeps data order and equal values keep their relative order.
  return slices.sort(comparePieSlicesByValue(sort));
}

/**
 * The palette color of one "All values" row. Grafana caches the display result of
 * a field by value, so rows with an equal value get the color of the first one.
 * A value mapping color still wins. Returns `undefined` when the color scheme
 * colors by value (thresholds, gradients), so equal values share a color.
 */
function getRowPaletteColor(display: FieldDisplay, index: number, theme: GrafanaTheme2): string | undefined {
  const field = sourceField(display);
  if (!field || getFieldColorModeForField(field).isByValue) {
    return undefined;
  }
  // A new processor has no cache, and reads the palette position of this row.
  const process = getDisplayProcessor({ field: { ...field, state: { ...field.state, seriesIndex: index } }, theme });
  const { color } = process(field.values[display.rowIndex ?? 0]);
  return color && theme.visualization.getColorByName(color);
}

/**
 * Comparator ordering pie slices by value for the `sort` option, mirroring core
 * Grafana (`comparePieChartItemsByValue`): non-finite (`undefined`) values sort to
 * the end regardless of direction; then `desc` is largest-first, `asc` is
 * smallest-first, and `none` leaves finite values in their original (stable) order.
 */
function comparePieSlicesByValue(sort: SortOrder): (a: PieSliceModel, b: PieSliceModel) => number {
  return (a, b) => {
    if (a.value === undefined) {
      return 1;
    }
    if (b.value === undefined) {
      return -1;
    }
    if (sort === SortOrder.Descending) {
      return b.value - a.value;
    }
    if (sort === SortOrder.Ascending) {
      return a.value - b.value;
    }
    return 0;
  };
}

/**
 * Normalize the panel's `reduceOptions` for a pie: a slice is one value, so only
 * the first calc is used (extra calcs would emit duplicate slices), defaulting to
 * Sum (part-to-whole) when unset. `values`/`limit`/`fields` pass through so
 * "All values", the row limit, and the field selector behave like core Grafana.
 */
function normalizePieReduceOptions(reduceOptions: ReduceDataOptions | undefined): ReduceDataOptions {
  return {
    values: reduceOptions?.values ?? false,
    limit: reduceOptions?.limit,
    calcs: [reduceOptions?.calcs?.[0] ?? PIE_CALC_DEFAULT],
    fields: reduceOptions?.fields,
  };
}

/**
 * A single-value numeric field carrying `value` and the source field's config
 * (`FieldDisplay.field`, which holds unit/decimals), so the legend's calc columns
 * render the slice value under any reducer. `state` is cleared so no stale calc
 * cache leaks through.
 */
function toSliceField(display: FieldDisplay, name: string, value: number | undefined): Field {
  return { name, type: FieldType.number, config: display.field, values: [value ?? null], state: undefined };
}

/** The raw name of the source field a slice was reduced from (`''` when unavailable). */
function sourceFieldName(display: FieldDisplay): string {
  return sourceField(display)?.name ?? '';
}

/**
 * The real frame column a slice was reduced from — the field that still carries
 * `getLinks` and `config.links`, unlike the synthetic single-value slice field.
 * `undefined` for the "No data" placeholder (no `colIndex`).
 */
function sourceField(display: FieldDisplay): Field | undefined {
  if (display.colIndex === undefined) {
    return undefined;
  }
  return display.view?.dataFrame.fields[display.colIndex];
}

/**
 * Per-slice value formatters in render (dataIndex) order, each honoring its own
 * field's unit/decimals. Shared by the slice labels, the pie tooltip, and the
 * generic tooltip resolver so every surface formats a slice value identically.
 */
export function getPieSliceFormatters(
  slices: PieSliceModel[],
  theme: GrafanaTheme2,
  timeZone?: string
): ValueFormatter[] {
  return slices.map((slice) => getValueFormatter(slice.field, theme, timeZone));
}

/**
 * Sum of the slices' values (non-finite treated as `0`) — the denominator for
 * percentage shares. Callers pass the visible slices so shares are of the drawn
 * total, keeping labels and tooltip in agreement.
 */
export function getPieSliceTotal(slices: PieSliceModel[]): number {
  return slices.reduce((sum, slice) => sum + (slice.value ?? 0), 0);
}

/** Grafana's `percent` value formatter (input already scaled to 0–100). */
const percentValueFormat = getValueFormat('percent');

/**
 * A slice value's share of `total` as a percentage string, rendered through
 * Grafana's `percent` value formatter (like every other value) and the slice
 * field's own `decimals` (defaulting to 0, matching core Grafana's pie). Empty
 * values or a non-positive total render as `0`.
 */
export function formatPieShare(value: number | undefined, total: number, decimals?: DecimalCount): string {
  const percent = value != null && total > 0 ? (value / total) * 100 : 0;
  return formattedValueToString(percentValueFormat(percent, decimals ?? 0));
}
