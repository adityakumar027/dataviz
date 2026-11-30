// The `series-truncated` cut (`state.19`). The Renderer draws the first `maxSeries` series, in frame order and in
// field order. It does not sort the series.
import { type DataFrame, FieldType } from '@grafana/data';

/**
 * The families that raise `series-truncated`. Their charts draw one series for each number field. For the gauge
 * family and the stat family, a number field is one gauge or one stat cell when the panel reduces the field with a
 * calculation. With all values (`reduceOptions.values`), each row is one gauge or one cell, and the cut does not
 * count the rows: the `limit` option of the panel sets their number.
 */
export const TRUNCATED_FAMILIES = new Set(['cartesian', 'gauge', 'stat', 'stream']);

/**
 * The families that also draw a field that is not a number field. With all fields (`reduceOptions.fields`), a text
 * field is one stat cell. It is not a series, so the cut does not count it, and keeps it when its frame has no
 * number field left.
 */
export const TEXT_FIELD_FAMILIES = new Set(['stat']);

interface TruncateOptions {
  /** Keeps a frame that has no number field left, with its other fields. If not set, the frame is left out. */
  keepFramesWithNoNumberField?: boolean;
}

/**
 * Keeps the first `max` number fields (series) of the frames, and every field that is not a number field. A frame
 * with no number field left is left out, unless `keepFramesWithNoNumberField` is set. `omitted` is the number of
 * number fields that are not kept.
 */
export function truncateSeries(
  series: DataFrame[],
  max: number,
  { keepFramesWithNoNumberField = false }: TruncateOptions = {}
): { series: DataFrame[]; omitted: number } {
  let kept = 0;
  let omitted = 0;
  const frames = series.flatMap((frame) => {
    const hadNumbers = frame.fields.some((field) => field.type === FieldType.number);
    const fields = frame.fields.filter((field) => {
      if (field.type !== FieldType.number) {
        return true;
      }
      if (kept < max) {
        kept++;
        return true;
      }
      omitted++;
      return false;
    });
    const hasNumbers = fields.some((field) => field.type === FieldType.number);
    if (hadNumbers && !hasNumbers && !keepFramesWithNoNumberField) {
      return [];
    }
    return [fields.length === frame.fields.length ? frame : { ...frame, fields }];
  });
  return omitted === 0 ? { series, omitted } : { series: frames, omitted };
}
