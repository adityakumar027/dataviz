import {
  type DataFrame,
  type Field,
  FieldType,
  getFieldDisplayName,
  type Labels,
  outerJoinDataFrames,
} from '@grafana/data';
import { HeatmapCellLayout } from '@grafana/schema';
import { heatmapFrameTypes } from 'editor/constants';
import { type EChartsFieldConfig } from 'editor/types';
import {
  getDenseColumnReader,
  getRowsColumnReaders,
  type HeatmapColumnReaders,
} from 'lib/echarts/converters/heatmapColumn';
import { formatBucketBound } from 'lib/echarts/format';
import { frameXIsTime } from 'lib/grafana/heatmap/xField';
import { withSourceRowLinks } from 'lib/grafana/sourceRowLinks';
import { type FieldTypedDataFrame, type NumericFrame } from 'lib/grafana/types';

/**
 * A single binned heatmap cell with explicit bounds in data space.
 *
 * Bounds are half-open rectangles `[xStart, xEnd) x [yStart, yEnd)` in the
 * axis' native units (time in ms for X, bucket value for Y). Drawing from
 * explicit bounds lets the cell layer render on a continuous `time` x-axis via
 * a custom series, which the native ECharts heatmap can't do in this version
 * (it requires two category axes).
 */
export interface BinnedHeatmapCell {
  xStart: number;
  xEnd: number;
  yStart: number;
  yEnd: number;
  value: number | null;
  /**
   * The numeric field this cell's value was read from, and its row within that
   * field. Both layouts build one cell per (field, row) pair, so the tooltip
   * footer can resolve the hovered cell's data links (see `EChartsTooltip`).
   */
  field: Field<number>;
  rowIndex: number;
}

/**
 * A Y-axis bucket (heatmap row), with its bounds in data space and the label to
 * show for it. For Prometheus-style histograms the label is the `le` upper
 * bound; for plain wide series reused as rows it is the field display name.
 */
export interface BinnedHeatmapBucket {
  start: number;
  end: number;
  label: string;
  /** The labels of the two bounds of an ordinal bucket, or its one centered label. Others show `start` and `end`. */
  boundLabels?: string[];
  /** True for a row that has a field name and no bounds. */
  isName?: boolean;
  /**
   * True for the `+Inf` bucket on a numeric scale. `end` only gives the cell a finite height, and `label` is
   * the upper bound.
   */
  openEnded?: boolean;
}

/**
 * The chart-agnostic binned heatmap model: the cells plus the value and Y
 * (bucket) ranges needed to configure the visualMap and the bucket axis.
 */
export interface BinnedHeatmapData {
  cells: BinnedHeatmapCell[];
  /** Min/max of finite cell values, for the visualMap color range. */
  valueMin: number;
  valueMax: number;
  /** Min/max of the bucket (Y) bounds, for the heatmap value axis. */
  yMin: number;
  yMax: number;
  /**
   * Whether the X axis is time-based. The dataplane heatmap X field may be time
   * or numeric, so the caller uses this to pick a `time` vs `value` x-axis. True
   * only when every contributing frame's X field is a time field.
   */
  xIsTime: boolean;
  /** The distinct Y buckets (rows), ordered by their lower bound. */
  yBuckets: BinnedHeatmapBucket[];
  /**
   * How to draw the Y axis. `buckets` pins one label per bucket bound (source
   * buckets). `linear` and `log` use a plain numeric scale with auto ticks,
   * which suits the many uniform buckets of a calculated heatmap. Unset means
   * `buckets`.
   */
  yScale?: BinnedHeatmapYScale;
  /**
   * How to place the Y bucket labels. `bound` labels each bucket at its upper
   * edge (Prometheus `le` histograms / numeric cell bounds); `lowerBound` labels
   * each bucket at its lower edge (`ge` rows); `center` labels each bucket at its
   * midpoint (ordinal rows labelled by field name).
   */
  yLabelPlacement: 'bound' | 'lowerBound' | 'center';
  /**
   * True when the rows sit at row numbers rather than at real numbers: `le` buckets on the
   * `auto` scale, where the converter puts row r at r to r + 1. Only then do `yAxis.min` and
   * `yAxis.max` name row numbers, and only then are they ignored.
   */
  ordinalRows: boolean;
  /**
   * The value field of the first contributing frame, so the caller can build a
   * display processor (unit, decimals) for the cell values from real field
   * config rather than a synthetic field.
   */
  valueField: Field<number>;
  /** The name of the cell value in the tooltip, from the first contributing frame. */
  valueName: string;
  /** `config.interval` of the X field of the first contributing frame, in milliseconds. */
  xInterval?: number | null;
  /**
   * The tooltip header shows the end of the cell on X, as core does for a heatmap-cells frame. Unset shows the
   * start: the time of a heatmap-rows row, which core also shows. From the first contributing frame.
   */
  xHeaderAtEnd?: boolean;
  /** The labels of the ordinal rows. Unset when the Y axis is numeric. From the first contributing frame. */
  rowLabels?: HeatmapRowLabels;
  columns?: HeatmapColumnReaders;
}

/**
 * The labels that give the row of an exemplar on ordinal rows, as `yMatchWithLabel` and `yOrdinalLabel` of core
 * `rowsToCellsHeatmap`. `name` is the first label of the first row (`le` for a Prometheus histogram). `values[r]` is
 * that label on row r, which goes from r to r + 1 on the Y axis.
 */
export interface HeatmapRowLabels {
  name?: string;
  values: string[];
}

/** Y axis scale of the cell layer. `log` carries its base. */
export type BinnedHeatmapYScale = { type: 'buckets' } | { type: 'linear' } | { type: 'log'; log: number };

/**
 * Cells to leave out, like core Grafana's "Hide cells with values" options: a
 * cell is drawn only when `le < value < ge`. Null values are never drawn when
 * a filter is set.
 */
export interface BinnedHeatmapCellFilter {
  le?: number;
  ge?: number;
}

/**
 * How to place `le` buckets on the Y axis, like core Grafana's "Y bucket
 * scale" for heatmap-rows. `auto` (the default) gives every bucket the same
 * height, which keeps exponential Prometheus buckets readable. `linear` and
 * `log` place buckets at their numeric bounds.
 *
 * As in core, the scale also applies to a heatmap-cells frame. There, `auto`
 * is a log 2 scale for a sparse frame and the field config scale for a dense
 * frame.
 */
export type BinnedHeatmapRowsScale = { type: 'auto' } | { type: 'linear' } | { type: 'log'; log: number };

export interface BinnedHeatmapOptions {
  filter?: BinnedHeatmapCellFilter;
  rowsScale?: BinnedHeatmapRowsScale;
  layout?: HeatmapCellLayout;
  /** Core's `rowsFrame.value`: the value name of a heatmap-rows frame. */
  valueName?: string;
}

/** Cells plus the bucket metadata derived from a single heatmap frame. */
interface FrameHeatmap {
  /** See `BinnedHeatmapData.valueName`, `xInterval`, `xHeaderAtEnd` and `rowLabels`. */
  valueName?: string;
  xInterval?: number | null;
  xHeaderAtEnd?: boolean;
  rowLabels?: HeatmapRowLabels;
  cells: BinnedHeatmapCell[];
  buckets: BinnedHeatmapBucket[];
  /** Numeric Y scale of a heatmap-cells frame or of log rows. Unset for source buckets. */
  yScale?: BinnedHeatmapYScale;
  labelPlacement: BinnedHeatmapData['yLabelPlacement'];
  /** True when the rows sit at row numbers, so the axis bounds would name rows. */
  ordinalRows: boolean;
  /** The frame's value field, used to derive the cell value display (unit, decimals). */
  valueField?: Field<number>;
  columns?: HeatmapColumnReaders;
}

const EMPTY_FRAME_HEATMAP: FrameHeatmap = { cells: [], buckets: [], labelPlacement: 'bound', ordinalRows: false };

export { formatBucketBound } from 'lib/echarts/format';

/**
 * Whether a frame is a Grafana heatmap frame (heatmap-rows or heatmap-cells),
 * identified by its dataplane frame type. See
 * https://grafana.com/developers/dataplane/heatmap
 */
export function isBinnedHeatmapFrame(frame: DataFrame): boolean {
  const type = frame.meta?.type;
  return type != null && heatmapFrameTypes.includes(type);
}

/** Smallest positive gap between consecutive sorted values, for cell sizing. */
function minPositiveStep(values: number[]): number {
  const unique = new Set<number>();
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (Number.isFinite(value)) {
      unique.add(value);
    }
  }
  const sorted = Array.from(unique).sort((a, b) => a - b);
  let step = Infinity;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > 0 && gap < step) {
      step = gap;
    }
  }
  return Number.isFinite(step) ? step : 1;
}

function fieldByName<T>(frame: FieldTypedDataFrame<T, EChartsFieldConfig>, name: string): Field<T> | undefined {
  return frame.fields.find((field) => field.name === name);
}

function rowLabelPlacement(
  labels: Labels | undefined,
  layout: HeatmapCellLayout | undefined
): BinnedHeatmapData['yLabelPlacement'] {
  switch (layout) {
    case HeatmapCellLayout.le:
      return 'bound';
    case HeatmapCellLayout.ge:
      return 'lowerBound';
    case HeatmapCellLayout.unknown:
      return 'center';
    default:
      return labels?.le != null ? 'bound' : labels?.ge != null ? 'lowerBound' : 'center';
  }
}

/**
 * Heatmap-rows: the first field is the X axis and every *remaining* numeric
 * field is a bucket row. Per the dataplane spec the X field is not required to
 * be time — it may be numeric — so the X axis is taken positionally (the first
 * field) rather than by type, matching core Grafana (`heatmap.fields[0]`). See
 * https://grafana.com/developers/dataplane/heatmap
 *
 * The bucket's upper bound comes from its `le` label (Prometheus histogram
 * convention); the lower bound is the previous row's upper bound. When no `le`
 * labels exist (e.g. a plain wide time series reused as heatmap-rows), rows fall
 * back to unit-height buckets indexed by field order.
 *
 * X cells span `[x, x + step)` where `step` is the smallest gap between X values
 * (the last column reuses the prior step).
 */
function rowsToCells(
  frame: FieldTypedDataFrame<number, EChartsFieldConfig>,
  series: DataFrame[],
  keep: ((value: number | null) => boolean) | undefined,
  rowsScale: BinnedHeatmapRowsScale = { type: 'auto' },
  valueName?: string,
  layout?: HeatmapCellLayout
): FrameHeatmap {
  const xField = frame.fields[0];
  if (!xField || (xField.type !== FieldType.time && xField.type !== FieldType.number)) {
    return EMPTY_FRAME_HEATMAP;
  }

  // Every numeric field after the X field is a bucket row. The X field is taken
  // positionally, so a numeric X field is never also treated as a row.
  const numericFields = frame.fields.filter((field, index) => index > 0 && field.type === FieldType.number);
  if (numericFields.length === 0) {
    return EMPTY_FRAME_HEATMAP;
  }

  const xs = xField.values;
  const xStep = minPositiveStep(xs);

  // Order rows by their numeric `le` upper bound when present so stacked bucket
  // bounds are contiguous; otherwise keep field order.
  const hasLe = numericFields.some((field) => field.labels?.le != null);
  const parseLe = (field: Field, fallback: number): number => {
    const le = field.labels?.le;
    if (le == null) {
      return fallback;
    }
    const num = le === '+Inf' ? Infinity : Number(le);
    return Number.isNaN(num) ? fallback : num;
  };

  const rows = numericFields.map((field, index) => ({
    field,
    name: getFieldDisplayName(field, frame, series),
    le: field.labels?.le,
    upper: hasLe ? parseLe(field, index + 1) : index + 1,
  }));
  const allLe = rows.every((row) => row.le != null);
  if (allLe) {
    rows.sort((a, b) => a.upper - b.upper);
  }

  // `le` buckets on the `auto` scale are ordinal: bucket r spans [r, r + 1),
  // labelled with its `le` bound. See `BinnedHeatmapRowsScale`.
  // A log scale cannot show a `le="0"` (or negative) bound, so such a frame
  // falls back to ordinal rows. A frame that mixes `le` rows with named rows
  // keeps field order and the named rows clear the lower `le` label.
  const logFits = rows.every((row) => !Number.isFinite(row.upper) || row.upper > 0);
  const logBase = allLe && rowsScale.type === 'log' && logFits ? rowsScale.log : undefined;
  const ordinal = !allLe || rowsScale.type === 'auto' || (rowsScale.type === 'log' && !logBase);

  const labelName = Object.keys(rows[0].field.labels ?? {})[0];
  const hasNumberLabel = !Number.isNaN(Number(rows[0].field.labels?.[labelName]));
  // With `le` labels the bucket label is the upper bound (the original `le`
  // string preserves "+Inf"); otherwise it is the field display name.
  const bucketLabels = rows.map(
    ({ field, le, name }) => le ?? (hasNumberLabel && field.labels?.[labelName] != null ? name : undefined)
  );

  const cells: BinnedHeatmapCell[] = [];
  const buckets: BinnedHeatmapBucket[] = [];
  for (let r = 0; r < rows.length; r++) {
    const { field, upper } = rows[r];
    let yStart: number;
    let yEnd: number;
    if (ordinal) {
      yStart = r;
      yEnd = r + 1;
    } else if (logBase) {
      // A log scale has no 0: the first bucket starts one ratio below its
      // bound, and an open (+Inf) top bucket ends one ratio above its start.
      const next = rows[r + 1]?.upper;
      const ratio = r > 0 ? upper / rows[r - 1].upper : Number.isFinite(next) && next > upper ? next / upper : logBase;
      yStart = r === 0 ? upper / ratio : rows[r - 1].upper;
      const prevRatio = r > 1 ? rows[r - 1].upper / rows[r - 2].upper : logBase;
      yEnd = Number.isFinite(upper) ? upper : yStart * prevRatio;
    } else {
      yStart = r === 0 ? 0 : rows[r - 1].upper;
      // An open-ended (+Inf) top bucket reuses the previous bucket's height so it
      // stays visible rather than spanning to infinity.
      const prevHeight = r === 0 ? 1 : rows[r - 1].upper - (r === 1 ? 0 : rows[r - 2].upper);
      yEnd = Number.isFinite(upper) ? upper : yStart + prevHeight;
    }

    const label = bucketLabels[r];
    let boundLabels: string[] | undefined;
    if (ordinal && label != null) {
      const placement = rowLabelPlacement(field.labels, layout);
      if (placement === 'bound') {
        // As in core, the first `le` bucket starts at "0.0". A named row clears the
        // previous label, so the next `le` row starts at "0.0" again.
        boundLabels = [bucketLabels[r - 1] ?? (rows[r].le != null ? '0.0' : '-Inf'), label];
      } else {
        boundLabels = placement === 'lowerBound' ? [label, bucketLabels[r + 1] ?? '+Inf'] : [label];
      }
    }
    buckets.push({
      start: yStart,
      end: yEnd,
      label: label ?? rows[r].name,
      ...(boundLabels && { boundLabels }),
      ...(label == null && { isName: true }),
      ...(allLe && !ordinal && !Number.isFinite(upper) && { openEnded: true }),
    });

    for (let i = 0; i < xs.length; i++) {
      const raw = field.values[i];
      const value = typeof raw === 'number' ? raw : null;
      if (keep && !keep(value)) {
        continue;
      }
      cells.push({ xStart: xs[i], xEnd: xs[i] + xStep, yStart, yEnd, value, field, rowIndex: i });
    }
  }

  // Numeric `le` rows on a log scale get a log axis; other rows keep one label per bound.
  const yScale: BinnedHeatmapYScale | undefined = logBase ? { type: 'log', log: logBase } : undefined;
  return {
    cells,
    buckets,
    labelPlacement: rowLabelPlacement(rows[0].field.labels, layout),
    ordinalRows: ordinal,
    valueField: rows[0]?.field,
    yScale,
    ...(ordinal && {
      rowLabels: {
        name: labelName,
        values: labelName ? rows.map(({ field }) => field.labels?.[labelName] ?? '') : [],
      },
    }),
    // The default names are the names of core (`rowsToCellsHeatmap`).
    valueName: valueName || (rowsScale.type === 'auto' ? 'Value' : 'count'),
    xInterval: xField.config.interval,
    columns: getRowsColumnReaders(rows.map(({ field }) => field)),
  };
}

/**
 * The log base of a Y field, read from the `scaleDistribution` that core
 * Grafana's heatmap calculation writes to the `yMin` field config.
 * See https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/heatmap/#y-bucket-scale
 */
function fieldLogBase(field: Field | undefined): number | undefined {
  const custom: unknown = field?.config.custom;
  const distribution: unknown =
    typeof custom === 'object' && custom !== null && 'scaleDistribution' in custom
      ? custom.scaleDistribution
      : undefined;
  if (typeof distribution !== 'object' || distribution === null || !('type' in distribution)) {
    return undefined;
  }
  if (distribution.type !== 'log') {
    return undefined;
  }
  return 'log' in distribution && typeof distribution.log === 'number' ? distribution.log : 2;
}

/**
 * Bounds for the buckets of a dense frame, which has only one Y bound per cell
 * (`yMin` or `yMax`). The missing bound is the adjacent bucket's bound. The
 * outermost bucket reuses the last step: a ratio on a log scale, a difference
 * on a linear scale. This matches core Grafana, which sizes dense cells from
 * the bucket increment.
 */
function denseBucketBounds(values: number[], edge: 'min' | 'max', logBase?: number): Map<number, [number, number]> {
  const unique = new Set<number>();
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (Number.isFinite(value)) {
      unique.add(value);
    }
  }
  const sorted = Array.from(unique).sort((a, b) => a - b);
  const bounds = new Map<number, [number, number]>();
  if (sorted.length === 0) {
    return bounds;
  }
  const n = sorted.length;
  const step = (a: number, b: number) => (logBase ? b / a : b - a);
  const apply = (value: number, by: number, dir: 1 | -1) => (logBase ? value * by ** dir : value + by * dir);

  if (edge === 'min') {
    const lastStep = n > 1 ? step(sorted[n - 2], sorted[n - 1]) : (logBase ?? 1);
    sorted.forEach((value, i) => bounds.set(value, [value, i < n - 1 ? sorted[i + 1] : apply(value, lastStep, 1)]));
  } else {
    const firstStep = n > 1 ? step(sorted[0], sorted[1]) : (logBase ?? 1);
    sorted.forEach((value, i) => bounds.set(value, [i > 0 ? sorted[i - 1] : apply(value, firstStep, -1), value]));
  }
  return bounds;
}

/** The Y bound field of a dense frame: `yMin` or `yMax`, when the frame has only one. */
function denseYEdge(frame: NumericFrame): Field<number> | undefined {
  const yMin = fieldByName(frame, 'yMin');
  const yMax = fieldByName(frame, 'yMax');
  return yMin && !yMax ? yMin : yMax && !yMin ? yMax : undefined;
}

/**
 * Whether a log `rowsScale` can show the dense heatmap-cells frames. A log
 * scale has no 0, so a bound of 0 or less in one frame keeps the field config
 * scale for all the dense frames. The cells of all the frames draw on one axis.
 */
function denseLogFits(frames: DataFrame[]): boolean {
  return frames
    .filter((frame) => frame.meta?.type === 'heatmap-cells')
    .every((frame) => denseYEdge(frame)?.values.every((value) => !Number.isFinite(value) || value > 0) ?? true);
}

/**
 * Heatmap-cells: one row per cell.
 *
 * - Sparse frames have both bounds per axis (`xMin`/`xMax`, `yMin`/`yMax`).
 * - Dense frames have one bound per axis. `xMin`/`yMin` is the lower edge and
 *   `xMax`/`yMax` the upper edge (core's `ge`/`le` layouts); the other edge is
 *   inferred from the bucket size. A center `x`/`y` spans +/- half a step.
 *
 * A dense `yMin`/`yMax` frame (for example the output of core's heatmap
 * calculation) gets a numeric Y scale, log when the field config says so,
 * unless `rowsScale` sets a different scale.
 * A sparse frame (for example a Prometheus native histogram) gets a log 2
 * scale, unless `rowsScale` sets a different scale. See `sparseLogScale`.
 * The first value field that isn't an axis-bound field is the displayed value.
 * See https://grafana.com/developers/dataplane/heatmap#heatmap-cells
 */
function cellsToCells(
  frame: NumericFrame,
  keep: ((value: number | null) => boolean) | undefined,
  rowsScale: BinnedHeatmapRowsScale,
  sparseLogOfFrames: SparseLogScale | undefined,
  denseLogFits: boolean
): FrameHeatmap {
  const xMin = fieldByName(frame, 'xMin');
  const xMax = fieldByName(frame, 'xMax');
  const xCenter =
    fieldByName(frame, 'x') ?? (xMin || xMax ? undefined : frame.fields.find((field) => field.type === FieldType.time));

  const yMin = fieldByName(frame, 'yMin');
  const yMax = fieldByName(frame, 'yMax');
  const yCenter = fieldByName(frame, 'y');

  const axisNames = new Set(['x', 'xMin', 'xMax', 'y', 'yMin', 'yMax']);
  const valueField = frame.fields.find(
    (field) => field.type === FieldType.number && !axisNames.has(field.name) && field !== xCenter && field !== yCenter
  );

  if (!valueField) {
    return EMPTY_FRAME_HEATMAP;
  }

  const rowCount = frame.length;
  const xEdge = xMin ?? xMax;
  const xStep = xCenter ? minPositiveStep(xCenter.values) : xEdge ? minPositiveStep(xEdge.values) : 1;
  const yStep = yCenter ? minPositiveStep(yCenter.values) : 1;

  // Dense Y: exactly one of yMin / yMax.
  const yEdgeField = denseYEdge(frame);
  // As in core, `rowsScale` replaces the scale of the field config. See `denseLogFits`.
  const yLog =
    rowsScale.type === 'linear'
      ? undefined
      : rowsScale.type === 'log' && denseLogFits
        ? rowsScale.log
        : fieldLogBase(yEdgeField);
  const denseY = yEdgeField
    ? denseBucketBounds(yEdgeField.values, yEdgeField === yMin ? 'min' : 'max', yLog)
    : undefined;

  // The log scale is one for all sparse frames. A dense frame does not use it.
  const sparseLog = yMin && yMax ? sparseLogOfFrames : undefined;

  const cells: BinnedHeatmapCell[] = [];
  // Distinct Y bucket bounds (cells repeat the same row across X), keyed to
  // dedupe so the bucket axis gets one label per row.
  const buckets: BinnedHeatmapBucket[] = [];
  const denseBuckets = new Map<number, BinnedHeatmapBucket>();
  if (denseY) {
    for (const [bound, [start, end]] of denseY) {
      const bucket = { start, end, label: formatBucketBound(end) };
      denseBuckets.set(bound, bucket);
      buckets.push(bucket);
    }
  }
  // A sparse frame can revisit a bucket, so it still looks the bucket up by its bounds. A dense
  // frame has one bucket for each Y bound, and reusing it skips a string key for every cell.
  const bucketByKey = new Map<string, BinnedHeatmapBucket>();
  const xMinValues = xMin?.values;
  const xMaxValues = xMax?.values;
  const xCenterValues = xCenter?.values;
  const yMinValues = yMin?.values;
  const yMaxValues = yMax?.values;
  const yCenterValues = yCenter?.values;
  const yValues = yEdgeField?.values;
  const isDenseY = denseY !== undefined;
  for (let i = 0; i < rowCount; i++) {
    let xs: number;
    let xe: number;
    if (xMinValues && xMaxValues) {
      xs = Number(xMinValues[i]);
      xe = Number(xMaxValues[i]);
    } else if (xMinValues) {
      xs = Number(xMinValues[i]);
      xe = xs + xStep;
    } else if (xMaxValues) {
      xe = Number(xMaxValues[i]);
      xs = xe - xStep;
    } else if (xCenterValues) {
      xs = Number(xCenterValues[i]) - xStep / 2;
      xe = Number(xCenterValues[i]) + xStep / 2;
    } else {
      xs = i;
      xe = i + 1;
    }

    let ys: number;
    let ye: number;
    let bucket: BinnedHeatmapBucket | undefined;
    if (isDenseY && yValues) {
      const denseBucket = denseBuckets.get(Number(yValues[i]));
      if (denseBucket) {
        bucket = denseBucket;
        ys = bucket.start;
        ye = bucket.end;
      } else {
        ys = NaN;
        ye = NaN;
      }
    } else {
      ys = yMinValues ? Number(yMinValues[i]) : yCenterValues ? Number(yCenterValues[i]) - yStep / 2 : i;
      ye = yMaxValues ? Number(yMaxValues[i]) : yCenterValues ? Number(yCenterValues[i]) + yStep / 2 : i + 1;
    }
    if (sparseLog && !(ys > 0)) {
      // A log scale has no 0. As in core, a bucket with a lower bound of 0 or
      // less starts at the bottom of the axis. It is not drawn when it ends there.
      if (!(ye > sparseLog.floor)) {
        continue;
      }
      ys = sparseLog.floor;
      bucket = undefined;
    }
    const raw = valueField.values[i];
    const value = typeof raw === 'number' ? raw : null;

    if (!bucket) {
      const key = `${ys}:${ye}`;
      bucket = bucketByKey.get(key);
      if (!bucket) {
        bucket = { start: ys, end: ye, label: formatBucketBound(ye) };
        bucketByKey.set(key, bucket);
        buckets.push(bucket);
      }
    }

    if (keep && !keep(value)) {
      continue;
    }
    cells.push({ xStart: xs, xEnd: xe, yStart: ys, yEnd: ye, value, field: valueField, rowIndex: i });
  }

  const columnXs = (xMin ?? xMax ?? xCenter)?.values;
  const columnYs = (yEdgeField ?? (yMin ? undefined : yCenter))?.values;
  let yScale: BinnedHeatmapYScale | undefined;
  if (denseY) {
    yScale = yLog ? { type: 'log', log: yLog } : { type: 'linear' };
  } else if (sparseLog) {
    yScale = { type: 'log', log: sparseLog.base };
  } else if (yMin && yMax && rowsScale.type === 'linear') {
    yScale = { type: 'linear' };
  }

  return {
    cells,
    buckets,
    labelPlacement: 'bound',
    ordinalRows: false,
    valueField,
    yScale,
    valueName: getFieldDisplayName(valueField, frame),
    xInterval: (xMax ?? xMin ?? xCenter)?.config.interval,
    xHeaderAtEnd: true,
    ...(columnXs &&
      columnYs && {
        columns: new Map([[valueField, getDenseColumnReader(columnXs, columnYs, valueField.values)]]),
      }),
  };
}

/** Default log base of a sparse heatmap-cells frame, as in core Grafana. */
const SPARSE_LOG_BASE = 2;

/** The log scale of the sparse frames: its base and the bottom of the axis. */
interface SparseLogScale {
  base: number;
  floor: number;
}

/**
 * The log scale of the sparse heatmap-cells frames, or `undefined` when they
 * do not draw on a log scale. Core Grafana draws a sparse frame on a log
 * scale, and `rowsFrame.yBucketScale` replaces that scale. The base is the
 * base of `rowsScale`, then the base in the `yMin` field config of the first
 * sparse frame, then 2.
 *
 * `floor` is the bottom of the axis: the smallest lower bound above 0 in all
 * the sparse frames, down to a whole magnitude. The cells of all the frames
 * draw on one axis, so the frames share one floor. With no lower bound above
 * 0, the frames keep one label per bucket bound.
 * See `prepConfig` in
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/utils.ts
 */
function sparseLogScale(frames: DataFrame[], rowsScale: BinnedHeatmapRowsScale): SparseLogScale | undefined {
  if (rowsScale.type === 'linear') {
    return undefined;
  }
  const lowerBounds = frames
    .filter((frame) => frame.meta?.type === 'heatmap-cells' && fieldByName(frame, 'yMax'))
    .map((frame) => fieldByName<number>(frame, 'yMin'))
    .filter((field) => field !== undefined);
  let lowest = Infinity;
  for (const field of lowerBounds) {
    for (const value of field.values) {
      if (value > 0 && value < lowest) {
        lowest = value;
      }
    }
  }
  if (!Number.isFinite(lowest)) {
    return undefined;
  }
  const base = rowsScale.type === 'log' ? rowsScale.log : (fieldLogBase(lowerBounds[0]) ?? SPARSE_LOG_BASE);
  return { base, floor: base ** logFloorExponent(lowest, base) };
}

/** Keeps a whole magnitude whole: `Math.log(1000) / Math.log(10)` is 2.9999999999999996. */
const LOG_EPSILON = 1e-9;

/** The exponent of the whole magnitude of `base` at or below `value`. */
export function logFloorExponent(value: number, base: number): number {
  return Math.floor(Math.log(value) / Math.log(base) + LOG_EPSILON);
}

/** The exponent of the whole magnitude of `base` at or above `value`. */
export function logCeilExponent(value: number, base: number): number {
  return Math.ceil(Math.log(value) / Math.log(base) - LOG_EPSILON);
}

/** Build the keep-predicate for a cell filter. No filter keeps every cell. */
function cellFilterPredicate(filter?: BinnedHeatmapCellFilter): ((value: number | null) => boolean) | undefined {
  if (filter?.le == null && filter?.ge == null) {
    return undefined;
  }
  const { le = -Infinity, ge = Infinity } = filter;
  return (value) => value != null && value > le && value < ge;
}

/**
 * Convert Grafana heatmap frames (heatmap-rows and/or heatmap-cells) into the
 * common binned cell model plus the value and bucket ranges. Multiple heatmap
 * frames are merged into a single cell set.
 *
 * `filter` leaves out cells by value; the value range comes from the kept
 * cells only. `rowsScale` places `le` buckets and sets the scale of a
 * heatmap-cells frame (see `BinnedHeatmapRowsScale`).
 *
 * Returns `null` when no usable cells can be derived, so the caller can skip the
 * heatmap layer.
 */
export function frameToBinnedHeatmap(
  frames: DataFrame[],
  series: DataFrame[] = frames,
  { filter, rowsScale = { type: 'auto' }, valueName: rowsValueName, layout }: BinnedHeatmapOptions = {}
): BinnedHeatmapData | null {
  let valueName: string | undefined;
  let xInterval: number | null | undefined;
  let xHeaderAtEnd: boolean | undefined;
  let rowLabels: HeatmapRowLabels | undefined;
  const keep = cellFilterPredicate(filter);
  const sparseLog = sparseLogScale(frames, rowsScale);
  // Only a log rows scale reads this, and it scans every value of every dense frame.
  const denseFits = rowsScale.type === 'log' && denseLogFits(frames);
  let cells: BinnedHeatmapCell[] = [];
  const columns: HeatmapColumnReaders = new Map();
  const bucketByKey = new Map<string, BinnedHeatmapBucket>();
  // X axis is time only when every frame that actually contributes cells uses a
  // time X field; a single numeric-X frame drops the whole layer to a value axis.
  let xIsTime = true;
  // Bucket labels sit where every contributing frame puts them, and at the center
  // when the frames put them at different places.
  const labelPlacements = new Set<BinnedHeatmapData['yLabelPlacement']>();
  // Rows sit at row numbers only when every contributing frame places them there.
  let ordinalRows = true;
  // The value field of the first frame that contributes cells
  let valueField: Field<number> | undefined;
  // Numeric Y scale of the first frame that has one; source buckets otherwise.
  let yScale: BinnedHeatmapYScale | undefined;

  // Series frames and named wide frames join into one rows frame before
  // `rowsToCells`, as core does, so one-field `le` frames sort and follow the
  // scale like one wide frame (grafana/dataviz#799 review). Multi-bucket `le`
  // histograms keep their own shared numeric bounds and do not join.
  const rowUnits: Array<{ frame: DataFrame; index: number }> = [];
  const joinable: DataFrame[] = [];
  let firstJoinable = -1;
  frames.forEach((frame, index) => {
    if (frame.meta?.type === 'heatmap-cells') {
      rowUnits.push({ frame, index });
      return;
    }
    const numericFields = frame.fields.filter((field, fieldIndex) => fieldIndex > 0 && field.type === FieldType.number);
    const hasLe = numericFields.some((field) => field.labels?.le != null);
    if (numericFields.length === 0 || (numericFields.length > 1 && hasLe)) {
      rowUnits.push({ frame, index });
      return;
    }
    if (firstJoinable === -1) {
      firstJoinable = index;
    }
    joinable.push(frame);
  });
  if (joinable.length > 0) {
    const joined =
      joinable.length === 1
        ? joinable[0]
        : outerJoinDataFrames({
            frames: joinable,
            keepDisplayNames: true,
            joinBy: (field, frame) => field === frame.fields[0],
          });
    rowUnits.push({
      frame: withSourceRowLinks(joined ?? joinable[0], joinable, (frame) => frame.fields[0]),
      index: firstJoinable,
    });
    rowUnits.sort((a, b) => a.index - b.index);
  }

  for (const { frame } of rowUnits) {
    const frameHeatmap =
      frame.meta?.type === 'heatmap-cells'
        ? cellsToCells(frame, keep, rowsScale, sparseLog, denseFits)
        : // heatmap-rows (and timeseries-wide reused as rows).
          rowsToCells(frame, series, keep, rowsScale, rowsValueName, layout);

    // A frame whose cells the filter removed still owns its rows: core keeps an
    // empty row for a series that is all 0, so skipping the frame would drop that
    // row from the axis (grafana/dataviz#799). Only a frame with neither cells nor
    // buckets contributes nothing.
    if (frameHeatmap.cells.length === 0 && frameHeatmap.buckets.length === 0) {
      continue;
    }

    yScale ??= frameHeatmap.yScale;
    // Keep the first frame's array, and copy the cells of the frames that follow it. A loop,
    // not `cells.push(...frameHeatmap.cells)`: a spread of many cells can exceed the call stack.
    if (cells.length === 0) {
      cells = frameHeatmap.cells;
    } else {
      for (const cell of frameHeatmap.cells) {
        cells.push(cell);
      }
    }
    // The first contributing frame sets the value field, the value name, the interval and the row labels.
    if (!valueField) {
      ({ valueName, xInterval, xHeaderAtEnd, rowLabels } = frameHeatmap);
    }
    valueField ??= frameHeatmap.valueField;
    frameHeatmap.columns?.forEach((reader, field) => columns.set(field, reader));
    xIsTime = xIsTime && frameXIsTime(frame);
    labelPlacements.add(frameHeatmap.labelPlacement);
    ordinalRows = ordinalRows && frameHeatmap.ordinalRows;
    for (const bucket of frameHeatmap.buckets) {
      const key = `${bucket.start}:${bucket.end}`;
      if (!bucketByKey.has(key)) {
        bucketByKey.set(key, bucket);
      }
    }
  }

  if ((cells.length === 0 && bucketByKey.size === 0) || !valueField) {
    return null;
  }

  const yBuckets = Array.from(bucketByKey.values()).sort((a, b) => a.start - b.start);
  const [labelPlacement] = labelPlacements;

  let valueMin = Infinity;
  let valueMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;

  for (const cell of cells) {
    if (cell.value != null && Number.isFinite(cell.value)) {
      valueMin = Math.min(valueMin, cell.value);
      valueMax = Math.max(valueMax, cell.value);
    }
  }
  // The Y range spans every bucket, including buckets whose cells the filter
  // left out, so hiding empty cells does not crop the axis.
  for (const bucket of yBuckets) {
    if (Number.isFinite(bucket.start)) {
      yMin = Math.min(yMin, bucket.start);
    }
    if (Number.isFinite(bucket.end)) {
      yMax = Math.max(yMax, bucket.end);
    }
  }

  if (!Number.isFinite(valueMin)) {
    valueMin = 0;
    valueMax = 0;
  }
  if (!Number.isFinite(yMin)) {
    yMin = 0;
    yMax = 1;
  }
  // A log axis cannot show 0. When a log histogram is mixed with ordinal series
  // rows, keep every row visible on the bucket axis instead of clipping them.
  if (yScale?.type === 'log' && yMin <= 0) {
    yScale = undefined;
  }

  return {
    cells,
    valueMin,
    valueMax,
    yMin,
    yMax,
    xIsTime,
    yBuckets,
    yLabelPlacement: labelPlacements.size === 1 ? labelPlacement : 'center',
    ordinalRows,
    yScale,
    valueField,
    valueName: valueName ?? 'Value',
    xInterval,
    xHeaderAtEnd,
    rowLabels,
    columns,
  };
}
