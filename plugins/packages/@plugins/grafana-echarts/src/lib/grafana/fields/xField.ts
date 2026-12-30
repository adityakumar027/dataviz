import {
  type DataFrame,
  dateTimeFormat,
  type Field,
  FieldType,
  formattedValueToString,
  getDisplayProcessor,
  getFieldDisplayName,
  type GrafanaTheme2,
  outerJoinDataFrames,
  systemDateFormats,
} from '@grafana/data';
import { type TimeZone } from '@grafana/schema';
import { isTimeField } from 'lib/grafana/narrowing';
import { withSourceRowLinks } from 'lib/grafana/sourceRowLinks';

/**
 * Apply the "X Axis" option of the cartesian panel (core Bar chart `xField`). In each frame that has the field,
 * the field becomes the first string field, with its text as the values, and the time fields go. The converters
 * then read it as the category field. Several frames with a time field in the first join on time before, as core
 * `prepSeries`, so each series has a value for each category. When no frame has the field, the frames do not
 * change, and the x-axis is the default one.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/bar-chart/#x-axis
 * https://github.com/grafana/grafana/blob/v13.3.2/public/app/plugins/panel/barchart/utils.ts
 */
export function applyXField(
  frames: DataFrame[],
  name: string | undefined,
  theme: GrafanaTheme2,
  timeZone?: TimeZone
): DataFrame[] {
  if (!name) {
    return frames;
  }
  const joined =
    frames.length > 1 && frames[0].fields.some(isTimeField)
      ? outerJoinDataFrames({ frames, keepDisplayNames: true })
      : undefined;
  const sources = joined ? [withSourceRowLinks(joined, frames, ({ fields }) => fields.find(isTimeField))] : frames;
  let found = false;
  const result = sources.map((frame) => {
    const xField = frame.fields.find(
      (field) => getFieldDisplayName(field, frame, sources) === name || field.name === name
    );
    if (!xField) {
      return frame;
    }
    found = true;
    const others = frame.fields.filter((field) => field !== xField && !isTimeField(field));
    return { ...frame, fields: [toStringField(xField, theme, timeZone), ...others] };
  });
  return found ? result : frames;
}

/** The field as a string field of its text. A string field does not change. */
function toStringField(field: Field, theme: GrafanaTheme2, timeZone?: TimeZone): Field {
  if (field.type === FieldType.string) {
    return field;
  }
  const format = isTimeField(field) && !field.config.unit?.startsWith('time:') ? timeFormat(field.values) : undefined;
  const display = field.display ?? getDisplayProcessor({ field, theme, timeZone });
  return {
    ...field,
    type: FieldType.string,
    // A time field takes no palette slot, so the string field must take none (`getCartesianSeriesColor`).
    ...(isTimeField(field) ? { state: { ...field.state, seriesIndex: undefined } } : {}),
    values: field.values.map((value: unknown) =>
      format && typeof value === 'number'
        ? dateTimeFormat(value, { format, timeZone })
        : formattedValueToString(display(value))
    ),
  };
}

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

/**
 * The date format of a time x field with no time unit, from the smallest step between two rows, as core
 * `xValues` in `bars.ts` (core reads the step between two ticks).
 * https://github.com/grafana/grafana/blob/v13.3.2/public/app/plugins/panel/barchart/bars.ts
 */
function timeFormat(values: number[]): string {
  let step = Infinity;
  for (let i = 1; i < values.length; i++) {
    const diff = Math.abs(values[i] - values[i - 1]);
    if (diff > 0 && diff < step) {
      step = diff;
    }
  }
  const { interval } = systemDateFormats;
  // The limits are `timeUnitSize` of core: a month is 28 days and a year is 365 days.
  const limits: Array<[number, string]> = [
    [SECOND, interval.millisecond],
    [60 * SECOND, interval.second],
    [60 * 60 * SECOND, interval.minute],
    [DAY, interval.hour],
    [28 * DAY, interval.day],
    [365 * DAY, interval.month],
  ];
  return limits.find(([limit]) => step < limit)?.[1] ?? interval.year;
}
