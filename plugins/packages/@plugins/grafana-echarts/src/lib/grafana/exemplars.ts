import { type DataFrame, FieldType, getLinksSupplier, type InterpolateFunction } from '@grafana/data';

// Reads the exemplars that a data source (for example Prometheus) gives with the query result: the annotation frame
// named `exemplar`. The chart families place and draw the markers.
// https://grafana.com/docs/grafana/latest/fundamentals/exemplars/
// Core reference: `prepareHeatmapData` in public/app/plugins/panel/heatmap/fields.ts.

const isExemplarFrame = (frame: DataFrame) => frame.name === 'exemplar';

/** The first exemplar frame of `annotations`, as core Heatmap reads it. See `linkExemplarFrame`. */
export function readExemplarFrame(
  annotations: DataFrame[] | undefined,
  replaceVariables: InterpolateFunction
): DataFrame | undefined {
  const source = annotations?.find(isExemplarFrame);
  return source && linkExemplarFrame(source, replaceVariables);
}

/** Each exemplar frame of `annotations`, as core Time series reads them: one for each query. See `linkExemplarFrame`. */
export const readExemplarFrames = (
  annotations: DataFrame[] | undefined,
  replaceVariables: InterpolateFunction
): DataFrame[] =>
  (annotations ?? [])
    .filter(isExemplarFrame)
    .map((source) => linkExemplarFrame(source, replaceVariables))
    .filter((frame) => frame != null);

/**
 * A copy of an exemplar frame with data links, or `undefined` when it has no exemplar to draw. The first field is the
 * time of each exemplar. Each field gets the data links of its config with the variables of the panel, as core
 * does, because Grafana does not always give links to an annotation frame (grafana/grafana#119619).
 * https://grafana.com/docs/grafana/latest/panels-visualizations/configure-data-links/
 */
function linkExemplarFrame(source: DataFrame, replaceVariables: InterpolateFunction): DataFrame | undefined {
  if (source.length === 0 || source.fields.length < 2 || source.fields[0].type !== FieldType.time) {
    return undefined;
  }
  const frame: DataFrame = { ...source, fields: source.fields.map((field) => ({ ...field })) };
  for (const field of frame.fields) {
    field.getLinks = getLinksSupplier(frame, field, field.state?.scopedVars ?? {}, replaceVariables);
  }
  return frame;
}

/** Whether `annotations` has exemplars, as the core Heatmap editor finds them: the `resultType` of the frame meta. */
export const hasExemplars = (annotations: DataFrame[] | undefined): boolean =>
  annotations?.some((frame) => frame.meta?.custom?.resultType === 'exemplar') === true;
