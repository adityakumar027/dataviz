import {
  type DataFrame,
  type Field,
  FieldType,
  type FieldConfigSource,
  formattedValueToString,
  getDisplayProcessor,
  getFieldDisplayName,
  type GrafanaTheme2,
} from '@grafana/data';
import { type TimeZone } from '@grafana/schema';
import { getConfiguredHideFrom } from 'lib/grafana/fields/seriesConfig';

// The tooltip of a point on a number x axis, as core XY chart: the rows are X, Y, and then the other fields of the
// frame row.
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/XYChartTooltip.tsx

/** The parts of the tooltip that are the same for each point of a series. */
export interface XYTooltipSeries {
  name: string;
  x: Field;
  y: Field;
  /** The fields that have a row, in row order. */
  fields: Field[];
  /** The label of each row. */
  labels: string[];
}

export interface XYTooltipRow {
  field: Field;
  label: string;
  value: string;
}

/** A row label without the series name, because the header has that name. The same rule as core `stripSeriesName`. */
function stripSeriesName(name: string, seriesName: string): string {
  return name !== seriesName && name.includes(' ') ? name.replace(seriesName, '').trim() : name;
}

/**
 * The tooltip parts of each X and Y pair, in series order. The other fields are `_rest` of core `prepSeries`: each
 * field of the frame that is not X and not a drawn series. A number field is one of them only when "Hide in area"
 * hides it from the chart, so `frames` must be the frames that still have it (`ChartContext.sourceFrames`).
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/utils.ts
 */
export function getXYTooltipSeries(
  frames: DataFrame[],
  pairs: Array<{ x: Field; y: Field }>,
  fieldConfig: FieldConfigSource,
  seriesNames?: Map<Field, string>
): Array<XYTooltipSeries | undefined> {
  const hideFrom = getConfiguredHideFrom(fieldConfig);
  const drawn = new Set(pairs.map(({ y }) => y));
  return pairs.map(({ x, y }) => {
    const frame = frames.find((candidate) => candidate.fields.includes(y));
    if (!frame) {
      return undefined;
    }
    const rest = frame.fields.filter(
      (field) =>
        field !== x && !drawn.has(field) && (field.type !== FieldType.number || hideFrom(field, frame, frames).viz)
    );
    const name = seriesNames?.get(y) ?? getFieldDisplayName(y, frame, frames);
    const fields = [x, y, ...rest].filter((field) => !hideFrom(field, frame, frames).tooltip);
    const labels = fields.map((field) => stripSeriesName(getFieldDisplayName(field, frame, frames), name));
    return { name, x, y, fields, labels };
  });
}

/** The rows of the point at `rowIndex` of the frame. */
export function getXYTooltipRows(
  series: XYTooltipSeries,
  rowIndex: number,
  theme: GrafanaTheme2,
  timeZone?: TimeZone
): XYTooltipRow[] {
  return series.fields.map((field, i) => ({
    field,
    label: series.labels[i],
    value: formatFieldValue(field, rowIndex, theme, timeZone),
  }));
}

/** The display value of a cell (unit, decimals, value mappings), as core `fmt`. */
export function formatFieldValue(field: Field, rowIndex: number, theme: GrafanaTheme2, timeZone?: TimeZone): string {
  const display = field.display ?? getDisplayProcessor({ field, theme, timeZone });
  return formattedValueToString(display(field.values[rowIndex]));
}
