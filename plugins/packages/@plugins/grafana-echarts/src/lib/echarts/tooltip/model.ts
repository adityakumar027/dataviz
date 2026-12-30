import { getFieldDisplayName, type ValueFormatter } from '@grafana/data';
import { SortOrder } from '@grafana/schema';
import { type CallbackDataParams, type TopLevelFormatterParams } from 'echarts/types/dist/shared';
import { isSymbolSeriesType } from 'lib/echarts/options/cartesian';
import { formatEChartsValue, unwrapEChartsValue } from 'lib/echarts/style';
import { getFieldConfigFromField } from 'lib/grafana/fields/fieldConfig';
import { isSeriesHiddenByName } from 'lib/grafana/fields/seriesConfig';
import {
  type TooltipFieldResolver,
  type TooltipHeaderItem,
  type TooltipModel,
  type TooltipModelOptions,
  type TooltipRow,
  type TooltipRowOptions,
  type TooltipSink,
  type TooltipValueFormatterResolver,
} from 'lib/echarts/tooltip/types';

/**
 * A sink that discards its model. Used as a fallback where no React overlay is
 * wired (e.g. chart-module unit tests that call `buildOption` directly), so the
 * per-series `formatter` can be attached unconditionally.
 */
export const NOOP_TOOLTIP_SINK: TooltipSink = () => undefined;

/**
 * A model with no header text and no rows: the overlay draws nothing, and a click does not pin it.
 * A mark with `hideFrom.tooltip` gives this model.
 */
export function isEmptyTooltipModel(model: TooltipModel): boolean {
  const { header } = model;
  return model.rows.length === 0 && (header == null || (header.label === '' && header.value === ''));
}

/**
 * Axis-trigger tooltip params, which carry axis fields ECharts omits from
 * `CallbackDataParams`.
 *
 * ECharts declares this exact shape as `TooltipCallbackDataParams`
 * (`echarts/types/src/component/tooltip/TooltipView.d.ts:32`) but never exports
 * it, so importing it fails with TS2614 and it has to be restated here — same
 * constraint as `BrushAreaParam` in `lib/echarts/timeBrush.ts`.
 * https://echarts.apache.org/en/option.html#tooltip.formatter
 */
type TooltipParam = CallbackDataParams & {
  axisValueLabel?: string;
  axisValue?: number | string;
};

/**
 * The row swatch colour, when ECharts gives a plain CSS colour.
 *
 * `CallbackDataParams['color']` is a `ZRColor`, which also covers gradient and
 * pattern objects. Those have no CSS-string equivalent the swatch could render,
 * so they resolve to no swatch rather than to a stringified object.
 */
function tooltipColor(color: CallbackDataParams['color']): string | undefined {
  return typeof color === 'string' ? color : undefined;
}

/**
 * The color mark of an item. The fill of an XY chart point has the fill opacity, and its stroke is the solid series
 * color.
 */
export function tooltipItemColor({ seriesType, color, borderColor }: CallbackDataParams): string | undefined {
  return tooltipColor((isSymbolSeriesType(seriesType) && borderColor) || color);
}

/**
 * Build a resolver that indexes into an ordered list of per-series formatters by
 * the given key, falling back when the index is missing or out of range.
 */
export function indexedFormatterResolver(
  formatters: ValueFormatter[],
  fallback: ValueFormatter,
  key: 'seriesIndex' | 'dataIndex'
): TooltipValueFormatterResolver {
  return (item) => {
    const index = item[key];
    return (index != null ? formatters[index] : undefined) ?? fallback;
  };
}

/** The numeric magnitude of a tooltip item, or `undefined` for non-numeric/empty values. */
function tooltipNumeric(eChartValue: CallbackDataParams['value']): number | undefined {
  const numeric = unwrapEChartsValue(eChartValue);
  return typeof numeric === 'number' ? numeric : undefined;
}

/**
 * Apply `hideZeros`/`sort` to an ordered list of tooltip rows. `getValue` reads
 * the numeric magnitude used for both the zero test and the sort comparison.
 * Rows without a numeric value (nulls/"No value") are never hidden and sort to
 * the end. A new array is returned; input order is preserved when `sort` is
 * `None`/undefined (and the sort is stable for equal values).
 */
export function applyTooltipRowOptions<T>(
  rows: T[],
  getValue: (row: T) => number | undefined,
  { sort, hideZeros }: TooltipRowOptions = {}
): T[] {
  let result = hideZeros ? rows.filter((row) => getValue(row) !== 0) : rows;

  if (sort === SortOrder.Ascending || sort === SortOrder.Descending) {
    const direction = sort === SortOrder.Ascending ? 1 : -1;
    result = result
      .map((row, index) => ({ row, index, value: getValue(row) }))
      .sort((a, b) => {
        // Missing numerics sink to the end regardless of direction; equal values
        // keep their original order (stable).
        if (a.value == null || b.value == null) {
          return (a.value == null ? 1 : 0) - (b.value == null ? 1 : 0) || a.index - b.index;
        }
        return a.value === b.value ? a.index - b.index : (a.value - b.value) * direction;
      })
      .map((entry) => entry.row);
  }

  return result;
}

/**
 * Header text: the hovered x value. Axis triggers carry it as `axisValueLabel`;
 * item triggers (Single mode) don't, so `formatHeader` (supplied for time
 * axes) recovers it from the item's `[x, value]` tuple with Grafana's time
 * formatting. Falls back to the single item's `name` (category charts).
 */
function getHeader(items: TooltipParam[], formatHeader: TooltipModelOptions['formatHeader']): TooltipHeaderItem {
  const [first] = items;
  return (
    (first && formatHeader?.(first)) ?? {
      label: '',
      value: first?.axisValueLabel ?? (items.length === 1 ? String(first?.name ?? '') : ''),
    }
  );
}

/**
 * One row per packed dimension of a multi-value item (candlestick / boxplot).
 *
 * ECharts prefixes candlestick and boxplot items' `value` with the data index, so
 * their dimensions start at offset 1: candlestick reports
 * `[dataIndex, open, close, low, high]` and boxplot
 * `[dataIndex, min, q1, median, q3, max]`. Radar and parallel items hold only the
 * axis values, at offset 0.
 *
 * Each dimension comes from its own Grafana field, so each row resolves its own
 * formatter and `source` (by `dimensionIndex`), and the footer surfaces the links
 * of whichever of those fields define them.
 */
function expandMultiValueRows(
  item: TooltipParam,
  dimensions: string[],
  offset: number,
  resolveValueFormatter: TooltipValueFormatterResolver,
  color: string | undefined,
  resolveField: TooltipFieldResolver | undefined,
  hiddenByName: (name: string) => boolean
): TooltipRow[] {
  const packed = Array.isArray(item.value) ? item.value : [];
  return dimensions.flatMap((label, dimension) => {
    const source = resolveField?.({
      seriesIndex: item.seriesIndex,
      dataIndex: item.dataIndex,
      dimensionIndex: dimension,
    });
    // The field name or its display name, as the `byName` matcher of Grafana.
    if (source && (hiddenByName(source.field.name) || hiddenByName(getFieldDisplayName(source.field)))) {
      return [];
    }
    return [
      {
        color,
        label,
        value: formatEChartsValue(
          packed[dimension + offset] ?? null,
          resolveValueFormatter({ seriesIndex: item.seriesIndex, dataIndex: item.dataIndex, dimensionIndex: dimension })
        ),
        seriesIndex: item.seriesIndex,
        source,
      },
    ];
  });
}

/**
 * Whether an item of a multi-value chart is a single-value marker: an outlier or a mean of a boxplot, which is
 * an item of a scatter series with the value `[category index, value]`.
 */
const isMarkerItem = (item: TooltipParam) => item.seriesType === 'scatter';

/**
 * ECharts' placeholder name for a series the option left unnamed: an internal
 * `series\0<index>` marker, deliberately containing a NUL so it cannot collide
 * with a user-supplied name. It is not meant to be displayed. Radar draws every
 * polygon as data items of one unnamed series, so without this its rows would
 * read "series 0" instead of the polygon's own name.
 * https://github.com/apache/echarts/blob/master/src/util/model.ts
 */
const DUMMY_SERIES_NAME_PREFIX = 'series\0';

/** Row label for an item: prefer the series name, falling back to its name. */
function getLabel(item: TooltipParam, headerText: string): string {
  if (item.seriesName != null && item.seriesName !== '' && !item.seriesName.startsWith(DUMMY_SERIES_NAME_PREFIX)) {
    return item.seriesName;
  }
  const name = item.name != null ? String(item.name) : '';
  // Avoid repeating the header (used as the item name) as the row label.
  return name === headerText ? '' : name;
}

/**
 * Generic VizTooltip content model for cartesian, pie, and radar charts. Consumes
 * ECharts' `tooltip.formatter` params (a single item, or an array in axis mode)
 * and returns a {@link TooltipModel}. The header mirrors core Grafana's
 * `TimeSeriesTooltip`: the x/time value goes in `header.value` (label empty).
 * https://echarts.apache.org/en/option.html#tooltip.formatter
 */
export function buildTooltipModel(
  params: TopLevelFormatterParams,
  resolveValueFormatter: TooltipValueFormatterResolver,
  {
    rowOptions,
    resolveField,
    formatHeader,
    multiValueDimensions,
    multiValueOffset = 1,
    fieldConfig,
  }: TooltipModelOptions = {}
): TooltipModel {
  const items = Array.isArray(params) ? params : [params];

  // Header is the shared axis label, invariant across rows, so derive it before
  // any hide/sort reshaping.
  const header = getHeader(items, formatHeader);

  const ordered = rowOptions ? applyTooltipRowOptions(items, (item) => tooltipNumeric(item.value), rowOptions) : items;

  if (multiValueDimensions != null) {
    // Sorting/hiding by "the" value is meaningless when an item carries several,
    // so multi-value items expand in their natural dimension order.
    //
    // `custom.hideFrom.tooltip` is read by name from the overrides, for the item (a row or a
    // series) and for the field of each dimension. The config of the field cannot be the
    // source: a legend click sets the toggle on each field that is not in its list, and
    // these fields are axes or dimensions, which the legend does not list.
    const hiddenByName = (name: string) => fieldConfig != null && isSeriesHiddenByName(fieldConfig, name, 'tooltip');
    const rows = items
      .filter((item) => !hiddenByName(getLabel(item, '')))
      .flatMap((item): TooltipRow[] => {
        if (!isMarkerItem(item)) {
          return expandMultiValueRows(
            item,
            multiValueDimensions,
            multiValueOffset,
            resolveValueFormatter,
            tooltipColor(item.color),
            resolveField,
            hiddenByName
          );
        }
        // An item with no value (the mean of an empty box) has no row.
        if (tooltipNumeric(item.value) == null) {
          return [];
        }
        // The category index of a marker is the data index of its box, so the marker has the formatter of the box.
        const boxIndex: unknown = Array.isArray(item.value) ? item.value[0] : undefined;
        const dataIndex = typeof boxIndex === 'number' ? boxIndex : item.dataIndex;
        return [
          {
            color: tooltipColor(item.color),
            label: getLabel(item, ''),
            value: formatEChartsValue(item.value, resolveValueFormatter({ seriesIndex: item.seriesIndex, dataIndex })),
            seriesIndex: item.seriesIndex,
          },
        ];
      });
    // Each row is hidden: an empty model, so no tooltip shows.
    if (rows.length === 0) {
      return { header: { label: '', value: '' }, rows };
    }
    // The rows have the dimension names, so the header names the series of the one hovered item. The row of a
    // marker has the name of its series.
    const label = items.length === 1 && !isMarkerItem(items[0]) ? getLabel(items[0], header.value) : '';
    return { header: label ? { ...header, label } : header, rows };
  }

  const rows: TooltipRow[] = ordered.flatMap((item) => {
    const source = resolveField?.({ seriesIndex: item.seriesIndex, dataIndex: item.dataIndex });
    // Core `custom.hideFrom.tooltip`: the series draws, but has no tooltip row.
    if (source && getFieldConfigFromField(source.field).custom?.hideFrom?.tooltip === true) {
      return [];
    }
    // Each row formats with its own field's formatter so per-field unit/decimals
    // overrides are respected.
    const valueFormatter = resolveValueFormatter({ seriesIndex: item.seriesIndex, dataIndex: item.dataIndex });
    let value = formatEChartsValue(item.value, valueFormatter);
    // Slice charts (pie) expose the share of the whole as a percentage.
    if (typeof item.percent === 'number') {
      value = `${value} (${item.percent}%)`;
    }

    return [
      {
        color: tooltipItemColor(item),
        label: getLabel(item, header.value),
        rawValue: tooltipNumeric(item.value) ?? null,
        value,
        seriesIndex: item.seriesIndex,
        // Every row carries its own source so the overlay can surface the clicked
        // row's data links / ad-hoc filters, mirroring core's hovered-series footer.
        source,
      },
    ];
  });

  // Model-level source only when a single item is focused (Single mode, or one
  // hovered slice). A multi-row axis tooltip has no single focused field, so it
  // stays unset and the overlay falls back to the clicked row's own `source`.
  const source = items.length === 1 ? resolveField?.(items[0]) : undefined;

  return { header, rows, source };
}

/**
 * Adapt a {@link TooltipModel} producer into an ECharts `tooltip.formatter`. The
 * returned formatter pushes the model to the React overlay via `sink` and returns
 * an empty string so ECharts renders nothing (the box is styled invisible; see
 * `getSilentTooltipOption`). This is the single bridge between the ECharts option
 * layer and the React tooltip.
 * https://echarts.apache.org/en/option.html#tooltip.formatter
 */
export function toEmittingFormatter(
  produce: (params: TopLevelFormatterParams) => TooltipModel,
  sink: TooltipSink
): (params: TopLevelFormatterParams) => string {
  return (params) => {
    sink(produce(params));
    return '';
  };
}
