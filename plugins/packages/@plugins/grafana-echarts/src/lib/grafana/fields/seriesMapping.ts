import {
  type DataFrame,
  type Field,
  type FieldConfigSource,
  FieldMatcherID,
  FieldType,
  FrameMatcherID,
  getFieldDisplayName,
  getFieldMatcher,
  type MatcherConfig,
} from '@grafana/data';
import { type SeriesType } from 'editor/types';
import { isNumberXScatter } from 'lib/echarts/charts/narrowing';
import { framesHaveTimeField, resolveTimeField } from 'lib/echarts/converters/frames';
import { isSeriesHiddenByName } from 'lib/grafana/fields/seriesConfig';
import { isNumberField, isTimeField } from 'lib/grafana/narrowing';
import { type PanelOptions } from 'types';

const NUMBER_FIELD: MatcherConfig = { id: FieldMatcherID.byType, options: FieldType.number };

const isAxisField = (field: Field) => isNumberField(field) || isTimeField(field);

/** True for the Manual mapping, and for an Auto mapping with a saved frame, X field or Y field. */
export const hasSavedMapping = ({ mapping, series }: Pick<PanelOptions, 'mapping' | 'series'>): boolean =>
  mapping === 'manual' || (series ?? []).some(({ frame, x, y }) => frame?.matcher || x?.matcher || y?.matcher);

/**
 * Apply the "Series mapping" option of a scatter panel, as core XY chart `prepSeries`. The result has one frame for
 * each series config and each data frame that it matches. X is the first field, and the only number or time fields
 * are X and the Y fields, so the converters read the frame with no knowledge of the mapping. The other number and
 * time fields get the type `other`: they draw no series, and the tooltip shows them.
 * `seriesNames` has the name to show for each Y field that no override of `fieldConfig` hides. A Y field keeps the
 * display name of the data as its display name, because the overrides and the legend visibility match that name.
 * In Auto mode with a time field and no saved X field, the chart keeps the time axis: X is the time field. With no
 * saved frame and no saved Y field too, the frames do not change.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/utils.ts
 */
export function applySeriesMapping(
  frames: DataFrame[],
  seriesType: SeriesType,
  { mapping, series }: Pick<PanelOptions, 'mapping' | 'series'>,
  fieldConfig?: FieldConfigSource
): { frames: DataFrame[]; seriesNames?: Map<Field, string> } {
  const manual = mapping === 'manual';
  const configs = series?.length ? series : [{}];
  const keepsTimeAxis = !manual && framesHaveTimeField(frames) && !configs.some(({ x }) => x?.matcher);
  if (!isNumberXScatter(seriesType, keepsTimeAxis && !hasSavedMapping({ mapping, series }))) {
    return { frames };
  }

  const mapped: DataFrame[] = [];
  const yFields: Field[] = [];
  const names: string[] = [];
  for (const config of configs) {
    const frameMatcher = config.frame?.matcher;
    if (manual && !(frameMatcher && config.x?.matcher && config.y?.matcher)) {
      continue;
    }
    const matchesX = getFieldMatcher(config.x?.matcher ?? NUMBER_FIELD);
    const matchesY = getFieldMatcher(config.y?.matcher ?? NUMBER_FIELD);
    frames.forEach((frame, frameIndex) => {
      // Core reads only the index matcher.
      if (frameMatcher && !(frameMatcher.id === FrameMatcherID.byIndex && frameMatcher.options === frameIndex)) {
        return;
      }
      const x = keepsTimeAxis
        ? resolveTimeField(frame)
        : frame.fields.find((field) => isAxisField(field) && matchesX(field, frame, frames));
      const ys = frame.fields
        .filter((field) => x && field !== x && isNumberField(field) && matchesY(field, frame, frames))
        // A Manual config is one series.
        .slice(0, manual ? 1 : undefined);

      const others = frame.fields.filter((field) => field !== x);
      const fields = (x ? [x, ...others] : others).map((field): Field => {
        if (ys.includes(field)) {
          const displayName = getFieldDisplayName(field, frame, frames);
          const y: Field = {
            ...field,
            config: { ...field.config, displayName },
            // The palette slot is the place of the series, as core.
            state: { ...field.state, seriesIndex: yFields.length },
          };
          // A field that an override hides is not a series in core. A legend click does not change the names.
          if (!fieldConfig || !isSeriesHiddenByName(fieldConfig, displayName)) {
            yFields.push(y);
            // A saved name can be a number.
            names.push(String(config.name?.fixed ?? displayName));
          }
          return y;
        }
        return {
          ...field,
          type: field !== x && isAxisField(field) ? FieldType.other : field.type,
          state: { ...field.state, seriesIndex: undefined },
        };
      });
      mapped.push({ ...frame, fields });
    });
  }
  const shown = stripCommonWords(names);
  return { frames: mapped, seriesNames: new Map(yFields.map((field, i) => [field, shown[i]])) };
}

/**
 * The names without the words that all of them start with and end with, as core `autoNameSeries`. When a name has no
 * other word, all names stay. Core then shows an empty name.
 */
function stripCommonWords(names: string[]): string[] {
  if (names.length < 2) {
    return names;
  }
  const words = names.map((name) => name.split(/\s+/));
  const countCommon = (lists: string[][]) => {
    const end = lists[0].findIndex((word, i) => lists.some((list) => list[i] !== word));
    return end === -1 ? lists[0].length : end;
  };
  const prefix = countCommon(words);
  const suffix = countCommon(words.map((list) => [...list].reverse()));
  const stripped = words.map((list) => list.slice(prefix, Math.max(prefix, list.length - suffix)).join(' '));
  return stripped.includes('') ? names : stripped;
}
