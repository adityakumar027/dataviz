import type { HeatmapCellRects } from 'lib/echarts/extensions/heatmapCellsShape';
import { type CustomSeriesOption, type CustomSeriesRenderItemReturn } from 'echarts';
import { getInstanceByDom } from 'echarts/core';
import { type VisualMapComponentOption } from 'echarts/types/dist/shared';
import { type BinnedHeatmapData } from 'lib/echarts/converters/binnedHeatmap';
import { encodeBinnedHeatmapData, getCellRect } from 'lib/echarts/options/binnedHeatmap';
import { HEATMAP_CELLS_SHAPE, HEATMAP_VALUE_DIM } from 'lib/echarts/options/constants';
import { getHeatmapColorAt, getHeatmapColorGroup } from 'lib/echarts/options/heatmapVisualMap';
import { isRect } from 'lib/echarts/options/narrowing';
import { buildBinnedHeatmapTooltipModel } from 'lib/echarts/tooltip/binnedHeatmap';
import { seriesTooltip } from 'lib/echarts/tooltip/option';
import { type BinnedHeatmapTooltipContext } from 'lib/echarts/tooltip/types';

/** Most groups that have one value each. A frame with more values has one group for each color. */
const MAX_VALUE_GROUPS = 256;

/**
 * The value range that the handles of a continuous color scale select, or `undefined` when the range has all
 * values. A handle at the end of the scale gives no limit, as in ECharts (`unboundedRange`). ECharts keeps
 * the range in the option of the chart, and `renderItem` gets only the root element of the chart.
 * https://echarts.apache.org/en/option.html#visualMap-continuous.range
 * https://echarts.apache.org/en/api.html#echartsInstance.getOption
 */
function getSelectedRange(visualMap: VisualMapComponentOption[], dom?: HTMLElement): [number, number] | undefined {
  const scaleIndex = visualMap.length - 1;
  const { min, max } = visualMap[scaleIndex];
  if (min == null || max == null || !dom) {
    return undefined;
  }
  const maps: unknown = getInstanceByDom(dom)?.getOption().visualMap;
  const map: unknown = Array.isArray(maps) ? maps[scaleIndex] : undefined;
  const range: unknown = typeof map === 'object' && map !== null && 'range' in map ? map.range : undefined;
  if (!Array.isArray(range)) {
    return undefined;
  }
  const [from, to] = [Number(range[0]), Number(range[1])];
  const [noFrom, noTo] = [from <= min, to >= max];
  return noFrom && noTo ? undefined : [noFrom ? -Infinity : from, noTo ? Infinity : to];
}

interface CellGroup extends HeatmapCellRects {
  /** The index in `data.cells` of each cell of the group. */
  cells: number[];
}

/**
 * The binned heatmap series in large mode, for `HEATMAP_LARGE_THRESHOLD` cells or more. One element for each
 * cell costs approximately ten times the draw time of core Heatmap, and its memory. Thus one item of the
 * series is one group of cells that have one color, and it draws all its cells as one path.
 *
 * The differences from the series of `getBinnedHeatmapSeries`:
 * - The color scale gives a color to a group, from the value of its first cell. A group has one value, or
 *   one color group (`getHeatmapColorGroup`) when the frame has more than `MAX_VALUE_GROUPS` values. The
 *   handles of the color scale hide each cell by its own value, as in the per-cell mode.
 * - The hovered item is a group. The shape finds the cell below the pointer, and the tooltip shows that cell.
 * - A hovered cell has no shadow, and the cells do not animate. A change of the state of one path draws
 *   all its cells again.
 *
 * https://echarts.apache.org/en/option.html#series-custom.renderItem
 */
export function getLargeBinnedHeatmapSeries(
  data: BinnedHeatmapData,
  visualMap: VisualMapComponentOption[],
  tooltipCtx: BinnedHeatmapTooltipContext,
  zlevel?: number,
  cellGap = 0
): CustomSeriesOption {
  // With few different values, one group has one value: the marker of the color scale then shows the value
  // of the hovered cell. With more, one group has one color, and the marker shows the value of its first cell.
  const values = new Set<number | null>();
  for (const cell of data.cells) {
    if (values.size > MAX_VALUE_GROUPS) {
      break;
    }
    values.add(cell.value);
  }
  const byColor = values.size > MAX_VALUE_GROUPS;
  const keyOf = byColor
    ? (value: number | null) => getHeatmapColorGroup(visualMap, value)
    : (value: number | null) => value ?? NaN;

  const groups: CellGroup[] = [];
  const groupOfKey = new Map<number, CellGroup>();
  // The range of all cells on each axis. Each item has it, so the axes get the range of the small mode.
  let [xMin, yMin, xMax, yMax] = [Infinity, Infinity, -Infinity, -Infinity];
  data.cells.forEach((cell, index) => {
    const key = keyOf(cell.value);
    let group = groupOfKey.get(key);
    if (!group) {
      group = { cells: [], rects: new Float32Array(0), hit: 0 };
      groupOfKey.set(key, group);
      groups.push(group);
    }
    group.cells.push(index);
    xMin = Math.min(xMin, cell.xStart, cell.xEnd);
    xMax = Math.max(xMax, cell.xStart, cell.xEnd);
    yMin = Math.min(yMin, cell.yStart, cell.yEnd);
    yMax = Math.max(yMax, cell.yStart, cell.yEnd);
  });
  for (const group of groups) {
    group.rects = new Float32Array(group.cells.length * 4);
  }

  // The pixel of each cell bound. The two axes are independent, so one bound has one pixel in a render.
  const [xPixels, yPixels] = [new Map<number, number>(), new Map<number, number>()];
  // `params.context` is a new object in each render: a new one makes the pixels out of date.
  let render: unknown;
  // The range of the color scale handles. A group with one value needs none: ECharts hides the item.
  let range: [number, number] | undefined;
  const first = data.cells[0];
  const produce = buildBinnedHeatmapTooltipModel(data, tooltipCtx);

  return {
    name: 'Heatmap',
    type: 'custom',
    coordinateSystem: 'cartesian2d',
    yAxisIndex: 0,
    zlevel,
    renderItem: (params, api): CustomSeriesRenderItemReturn => {
      const clip = params.coordSys;
      const group = groups[params.dataIndex];
      if (!isRect(clip) || !group) {
        return;
      }
      if (render !== params.context) {
        render = params.context;
        xPixels.clear();
        yPixels.clear();
        range = byColor ? getSelectedRange(visualMap, api.getZr().dom) : undefined;
      }
      const pixelOf = (pixels: Map<number, number>, bound: number, axis: 0 | 1) => {
        let pixel = pixels.get(bound);
        if (pixel === undefined) {
          pixel = api.coord(axis === 0 ? [bound, first.yStart] : [first.xStart, bound])[axis];
          pixels.set(bound, pixel);
        }
        return pixel;
      };
      const { rects } = group;
      // Adjacent cells of a group usually have one column or one row. A read of the Map for each bound of
      // each cell takes 76 ms at 500,000 cells.
      let previous: BinnedHeatmapData['cells'][number] | undefined;
      let [x0, y0, x1, y1] = [0, 0, 0, 0];
      group.cells.forEach((cellIndex, position) => {
        const cell = data.cells[cellIndex];
        if (cell.xStart !== previous?.xStart || cell.xEnd !== previous.xEnd) {
          x0 = pixelOf(xPixels, cell.xStart, 0);
          x1 = pixelOf(xPixels, cell.xEnd, 0);
        }
        if (cell.yStart !== previous?.yStart || cell.yEnd !== previous.yEnd) {
          y0 = pixelOf(yPixels, cell.yStart, 1);
          y1 = pixelOf(yPixels, cell.yEnd, 1);
        }
        previous = cell;
        const rect = getCellRect(x0, y0, x1, y1, cellGap, clip);
        const at = position * 4;
        rects[at] = rect?.x ?? 0;
        rects[at + 1] = rect?.y ?? 0;
        rects[at + 2] = rect?.width ?? 0;
        rects[at + 3] = rect?.height ?? 0;
      });
      // ECharts hides an item that has a value out of the range of the color scale handles. The value of the
      // item is the value of the first cell, so the group hides each of its cells that is out of the range,
      // and keeps its color for the other cells when ECharts hides the item.
      const outOfRange = (value: number | null) =>
        range != null && value != null && (value < range[0] || value > range[1]);
      group.hidden =
        range && Uint8Array.from(group.cells, (cellIndex) => Number(outOfRange(data.cells[cellIndex].value)));
      const groupValue = data.cells[group.cells[0]].value;
      const color = groupValue != null && outOfRange(groupValue) ? getHeatmapColorAt(visualMap, groupValue) : undefined;
      return {
        // @ts-expect-error ECharts types only its built-in shape names. `graphic.registerShape` adds this one.
        type: HEATMAP_CELLS_SHAPE,
        shape: { cells: group },
        style: { fill: color ?? api.visual('color') },
        // https://echarts.apache.org/en/option.html#series-custom.renderItem.return_rect.emphasisDisabled
        emphasisDisabled: true,
      };
    },
    encode: { x: [0, 2], y: [1, 3], tooltip: [HEATMAP_VALUE_DIM] },
    data: groups.map((group) => [xMin, yMin, xMax, yMax, data.cells[group.cells[0]].value]),
    legendHoverLink: false,
    // https://echarts.apache.org/en/option.html#series-custom.animation
    animation: false,
    // The hovered item is a group. The tooltip is for the cell of the group that the pointer is on.
    tooltip: seriesTooltip((params) => {
      const param = Array.isArray(params) ? params[0] : params;
      const group = groups[param?.dataIndex ?? 0];
      const dataIndex = group?.cells[group.hit] ?? 0;
      return produce({ ...param, dataIndex, value: encodeBinnedHeatmapData([data.cells[dataIndex]])[0] });
    }, tooltipCtx.tooltipSink),
  };
}
