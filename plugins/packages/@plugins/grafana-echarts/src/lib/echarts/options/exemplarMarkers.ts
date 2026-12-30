import { type CustomSeriesOption, type CustomSeriesRenderItem } from 'echarts';
import { isRect } from 'lib/echarts/options/narrowing';
import { SILENT_TOOLTIP_CHROME, seriesTooltip } from 'lib/echarts/tooltip/option';
import { type TooltipModel, type TooltipSink } from 'lib/echarts/tooltip/types';

// The exemplar markers at the time and the value of each exemplar: a square of 6 px, as core Heatmap
// (`heatmapPathsPoints` in public/app/plugins/panel/heatmap/utils.ts), or a diamond, as core Time series
// (public/app/plugins/panel/timeseries/plugins/ExemplarMarker.tsx). A custom series draws them, so a marker has
// hover events.
// https://echarts.apache.org/en/option.html#series-custom

/** The id and name of the exemplar series. A name is necessary: ECharts names an unnamed series `series\0<index>`. */
export const EXEMPLAR_SERIES_ID = '__exemplars';

const MARKER_SIZE = 6;
/**
 * The hover box of core: a white border of 1 px in the marker and a fill of 30% white on it (`cursor.points` in
 * `prepConfig`). The box is 1 px smaller than the marker, so its stroke of 1 px is in the marker. It is
 * transparent until a hover, because the emphasis state of an element of a custom series sets its style only.
 */
const HOVER_BOX = { fill: 'rgba(255, 255, 255, 0.3)', stroke: 'white', lineWidth: 1 };

/** The side of the diamond of core Time series: a square with a turn of 45 degrees. */
const DIAMOND_SIDE = 4.79;
/** Core makes a hovered diamond 1.3 times as large. */
const DIAMOND_HOVER_SCALE = 1.3;
/** The box around a diamond that has its hover, as large as `markerWrapper` of core. */
const DIAMOND_HIT = { width: 16, height: 12 };

interface ExemplarSeriesOptions {
  /** The tooltip content of the marker at this index of `points`. */
  tooltip?: (index: number) => TooltipModel;
  sink?: TooltipSink;
  zlevel?: number;
}

/**
 * The squares of core Heatmap, in one CSS color. The grid clips them, as core clips them to the plot. Core extends
 * the Y axis to an exemplar out of its range. The panel tooltip mode applies to them: in the Hidden mode a marker
 * has no tooltip, as core.
 */
export function buildExemplarMarkerSeries(
  points: Array<{ x: number; y: number }>,
  { color, ...options }: ExemplarSeriesOptions & { color: string }
): CustomSeriesOption | undefined {
  const renderItem: CustomSeriesRenderItem = (_params, api) => {
    const [x, y] = api.coord([api.value(0), api.value(2)]);
    // A value of 0 or less has no place on a log axis.
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const half = MARKER_SIZE / 2;
    const box = half - 0.5;
    return {
      type: 'group',
      children: [
        {
          type: 'rect',
          shape: { x: x - half, y: y - half, width: MARKER_SIZE, height: MARKER_SIZE },
          style: { fill: color },
        },
        {
          type: 'rect',
          shape: { x: x - box, y: y - box, width: 2 * box, height: 2 * box },
          style: { ...HOVER_BOX, opacity: 0 },
          emphasis: { style: { opacity: 1 } },
        },
      ],
    };
  };
  return buildExemplarSeries(points, renderItem, options);
}

/**
 * The diamonds of core Time series, each in its own CSS color. As core, a value out of the Y axis range is at the
 * edge of the plot, and the tooltip shows in each panel tooltip mode, also Hidden.
 */
export function buildExemplarDiamondSeries(
  points: Array<{ x: number; y: number; color: string }>,
  options: ExemplarSeriesOptions
): CustomSeriesOption | undefined {
  const renderItem: CustomSeriesRenderItem = ({ coordSys, dataIndex }, api) => {
    const [x, valueY] = api.coord([api.value(0), api.value(2)]);
    // ECharts types `coordSys` only as `{ type }`; on cartesian2d it is the grid rect.
    if (!isRect(coordSys) || x < coordSys.x || x > coordSys.x + coordSys.width) {
      return;
    }
    const bottom = coordSys.y + coordSys.height;
    // A value less than 0 has no pixel on a log axis. It is below the range.
    const y = Number.isNaN(valueY) ? bottom : Math.min(Math.max(valueY, coordSys.y), bottom);
    const half = DIAMOND_SIDE / Math.SQRT2;
    const { color } = points[dataIndex];
    return {
      type: 'group',
      children: [
        {
          type: 'rect',
          name: EXEMPLAR_SERIES_ID,
          shape: { x: x - DIAMOND_HIT.width / 2, y: y - DIAMOND_HIT.height / 2, ...DIAMOND_HIT },
          style: { fill: 'transparent' },
        },
        {
          type: 'polygon',
          name: EXEMPLAR_SERIES_ID,
          shape: {
            points: [
              [x, y - half],
              [x + half, y],
              [x, y + half],
              [x - half, y],
            ],
          },
          style: { fill: color, opacity: 0.5 },
          // The emphasis state sets the style only, so a stroke makes the diamond larger.
          emphasis: {
            style: {
              opacity: 1,
              stroke: color,
              lineWidth: DIAMOND_SIDE * (DIAMOND_HOVER_SCALE - 1),
              shadowBlur: 8,
              shadowColor: 'rgba(0, 0, 0, 0.5)',
            },
          },
        },
      ],
    };
  };
  const series = buildExemplarSeries(points, renderItem, options);
  // A marker at the edge of the plot shows in full, so the grid does not clip it.
  return series && { ...series, clip: false, tooltip: { ...series.tooltip, show: true } };
}

/** Whether a ZRender element is a part of a diamond. ECharts gives the `name` of a custom element to it. */
export const isExemplarDiamond = (element: { name?: string } | undefined): boolean =>
  element?.name === EXEMPLAR_SERIES_ID;

/**
 * One custom series with a marker for each point, or `undefined` when there is no point. The Y value of a point is
 * not in the data dimensions of the axes, so a marker does not change the Y axis. The series has its own item
 * tooltip, so an "All" (axis) tooltip does not list it as a row.
 * https://echarts.apache.org/en/option.html#series-custom.tooltip
 */
function buildExemplarSeries(
  points: Array<{ x: number; y: number }>,
  renderItem: CustomSeriesRenderItem,
  { tooltip, sink, zlevel }: ExemplarSeriesOptions
): CustomSeriesOption | undefined {
  if (points.length === 0) {
    return undefined;
  }
  return {
    id: EXEMPLAR_SERIES_ID,
    name: EXEMPLAR_SERIES_ID,
    type: 'custom',
    // The second value is `NaN`, so the markers add nothing to the Y axis extent. The third value is the Y.
    data: points.map(({ x, y }) => [x, NaN, y]),
    encode: { x: 0, y: 1 },
    renderItem,
    clip: true,
    // ECharts clips a custom series only when it draws all items in one pass. Without this, it draws more than 3000
    // items in steps, and the markers out of the plot show.
    // https://echarts.apache.org/en/option.html#series-custom.progressive
    progressive: 0,
    zlevel,
    // Over the cells (2) and a line series (3), also when a hover lifts them, and under the annotation lines (a
    // markLine, 5), as core. A hover lifts an element in its own `z` only.
    // https://echarts.apache.org/en/option.html#series-custom.z
    z: 4,
    legendHoverLink: false,
    tooltip: {
      trigger: 'item',
      ...SILENT_TOOLTIP_CHROME,
      // An item tooltip gives one item, not an array.
      ...(tooltip && seriesTooltip((params) => tooltip(Array.isArray(params) ? 0 : params.dataIndex), sink)),
    },
  };
}
