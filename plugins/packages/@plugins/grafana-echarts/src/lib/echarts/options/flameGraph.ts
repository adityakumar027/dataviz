import { colorManipulator, FieldColorModeId } from '@grafana/data';
import { type CustomSeriesOption } from 'echarts';
import { type ECElementEvent } from 'echarts/core';
import { type FlameGraphTextAlign } from 'editor/types';
import { type ChartViewport } from 'lib/echarts/charts/types';
import { getDiffShares, type HierarchyData, type HierarchyNode } from 'lib/echarts/converters/hierarchy';
import { getDiffColor, getPackageColor } from 'lib/echarts/options/flameGraphColors';
import {
  type HierarchySeriesContext,
  hierarchyLabel,
  hierarchyTooltip,
  makeHierarchyColorResolver,
  selectedLabels,
} from 'lib/echarts/options/hierarchy';
import { resolveContrastLabelColor } from 'lib/echarts/options/labels';
import { type HierarchyTreeItem } from 'lib/echarts/tooltip/types';
import { getSeriesColorOverride } from 'lib/grafana/fields/seriesConfig';
import { getMeasureContext } from 'lib/grafana/fitFontSize';
import { type PanelOptions } from 'types';

const FLAME_GRAPH_SERIES_ID = 'flamegraph';
// The sizes of core Flame graph in CSS px.
// https://github.com/grafana/grafana/blob/main/packages/grafana-flamegraph/src/constants.ts
const ROW_HEIGHT = 22;
const FRAME_GAP = 1;
const MIN_FRAME_WIDTH = 0.5;
const MUTED_FRAME_WIDTH = 10;
const MIN_LABEL_WIDTH = 20;
const LABEL_PADDING = 4;
// The opacity of the ancestors of the frame that the user zoomed into.
const ANCESTOR_OPACITY = 0.6;

const TRUNCATE_RESERVE = 1;
const IMPORT_PATH = /^(?:[\w.-]+\/)+(?!\s*$)/;

/** A frame with its place in the row, in units of the value. */
interface FlameFrame {
  /** The path of names, with a count for names that repeat below one parent. It is also the zoom state. */
  id: string;
  node: HierarchyNode;
  /** The index of the node in the children of its parent: the series index of a root for the color scheme. */
  index: number;
  start: number;
  /** The width in units of the value. Null, negative and NaN values have no width. */
  value: number;
}

interface Bar {
  shape: { x: number; y: number; width: number; height: number };
  fill: string;
  opacity: number;
  text?: string;
  align?: FlameGraphTextAlign;
}

/** The color of a frame. `undefined` keeps the color of the parent. */
type FrameColor = (node: HierarchyNode, index: number, depth: number) => string | undefined;

const positive = (value: number | null | undefined) => (value != null && value > 0 ? value : 0);

export const isRootAtBottom = (options: PanelOptions) => options.flameGraphDirection === 'rootAtBottom';

/** The frames of `nodes` side by side from `start`, in the order of the data. A root in `hidden` is left out. */
function placeFrames(nodes: HierarchyNode[] = [], start = 0, parentId = '', hidden?: Set<string>): FlameFrame[] {
  const repeats = new Map<string, number>();
  const frames: FlameFrame[] = [];
  let next = start;
  nodes.forEach((node, index) => {
    if (hidden?.has(node.name)) {
      return;
    }
    const repeat = repeats.get(node.name) ?? 0;
    repeats.set(node.name, repeat + 1);
    const value = positive(node.value);
    frames.push({ id: `${parentId}${JSON.stringify([node.name, repeat])}`, node, index, start: next, value });
    next += value;
  });
  return frames;
}

/** The frame with the id and the number of frames above it, found one level at a time along the path. */
function findFrame(roots: FlameFrame[], id?: string): { frame: FlameFrame; depth: number } | undefined {
  let frames = roots;
  for (let depth = 0; id !== undefined && frames.length > 0; depth++) {
    const frame = frames.find((candidate) => id.startsWith(candidate.id));
    if (!frame || frame.id === id) {
      return frame && { frame, depth };
    }
    frames = placeFrames(frame.node.children, frame.start, frame.id);
  }
  return undefined;
}

/**
 * The frame that fills the width: the frame of `viewRoot`, or the only root. A frame that a refresh removed, or
 * that has no width, gives the full graph.
 */
function resolveView(data: HierarchyData, hiddenRoots?: Set<string>, viewRoot?: string) {
  const roots = placeFrames(data.roots, 0, '', hiddenRoots);
  const onlyRoot = roots.length === 1 ? roots[0] : undefined;
  const found = findFrame(roots, viewRoot);
  const target = found && found.frame.value > 0 ? found : undefined;
  const focused = target?.frame ?? onlyRoot;
  return {
    roots,
    focused,
    // The number of frames above `focused`.
    depth: target?.depth ?? 0,
    isZoomed: focused !== onlyRoot,
    start: focused?.start ?? 0,
    value: focused?.value ?? roots.reduce((sum, root) => sum + root.value, 0),
  };
}

/**
 * The height of the chart: one row for each frame above the frames that fill the width, and one row for each level
 * from them down. After a zoom, the chart shows only the branch of the focused frame, so a deeper branch next to it
 * adds no row.
 */
export function getFlameGraphViewport(
  data: HierarchyData,
  hiddenRoots?: Set<string>,
  viewRoot?: string
): ChartViewport {
  const { roots, focused, depth, isZoomed } = resolveView(data, hiddenRoots, viewRoot);
  const branch = focused ? [focused] : roots;
  let levels = depth;
  for (let row = branch.map(({ node }) => node); row.length > 0; row = row.flatMap((node) => node.children ?? [])) {
    levels++;
  }
  return { minHeight: levels * ROW_HEIGHT, isZoomed };
}

/** The id of a clicked frame, or `undefined` for the frame that fills the width and for other series. */
export function flameGraphFrameId(params: ECElementEvent): string | undefined {
  const data: unknown = params.seriesId === FLAME_GRAPH_SERIES_ID ? params.data : undefined;
  return data != null && typeof data === 'object' && 'id' in data && typeof data.id === 'string' ? data.id : undefined;
}

/**
 * The color of each frame from the color scheme of the value field. The classic palette, the default of the panel,
 * gives each package one color, as core Flame graph by package. Each other scheme colors the frames as the treemap,
 * thus a by-value scheme colors each frame by its value, as core by value. A diff profile always shows the change
 * of each frame, as core.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/configure-standard-options/#color-scheme
 */
export function makeFlameGraphColor(data: HierarchyData, ctx: HierarchySeriesContext): FrameColor {
  const { theme } = ctx;
  const roots = data.roots.filter((root) => !ctx.hiddenRoots?.has(root.name));
  if (roots.some((root) => root.valueRight != null)) {
    const total = roots.reduce((sum, root) => sum + positive(root.value), 0);
    const totalRight = roots.reduce((sum, root) => sum + positive(root.valueRight), 0);
    return (node) => getDiffColor(getDiffShares(positive(node.value), node.valueRight ?? 0, total, totalRight));
  }
  const valueField = ctx.valueFields?.[0];
  // A field with no color scheme has the default of the panel, the classic palette.
  if ((valueField?.config.color?.mode ?? FieldColorModeId.PaletteClassic) !== FieldColorModeId.PaletteClassic) {
    const resolveColor = makeHierarchyColorResolver(theme, ctx.fieldConfig, valueField);
    return (node, index, depth) => resolveColor(node.name, node.value, index, depth);
  }
  const colors = new Map<string, string>();
  return ({ name }) => {
    let color = colors.get(name);
    if (color === undefined) {
      color = getSeriesColorOverride(ctx.fieldConfig, name, theme) ?? getPackageColor(name, theme);
      colors.set(name, color);
    }
    return color;
  };
}

function cutStart(text: string, width: number, font: string): string {
  const context = getMeasureContext();
  if (!context) {
    return text;
  }
  context.font = font;
  const fits = (part: string) => context.measureText(part).width <= width - TRUNCATE_RESERVE;
  if (fits(text)) {
    return text;
  }
  const characters = [...text];
  let start = 1;
  let end = characters.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (fits(characters.slice(middle).join(''))) {
      end = middle;
    } else {
      start = middle + 1;
    }
  }
  return characters.slice(start).join('');
}

function makeFrameLabel(label: ReturnType<typeof hierarchyLabel>, ctx: HierarchySeriesContext, font: string) {
  const { flameGraphSymbolLabel, flameGraphTextAlign } = ctx.options;
  const showsNameEnd = flameGraphTextAlign === 'right' && selectedLabels(ctx).includes('name');
  return (fullName: string, value: number, width: number): Pick<Bar, 'text' | 'align'> => {
    const symbol = flameGraphSymbolLabel === 'name' ? fullName.replace(IMPORT_PATH, '') : fullName;
    if (showsNameEnd) {
      const name = symbol.replace(/\s+/g, ' ');
      const nameEnd = cutStart(name, width - 2 * LABEL_PADDING, font);
      if (nameEnd !== name) {
        return { text: nameEnd, align: 'right' };
      }
    }
    return { text: (label?.formatter?.({ name: symbol, value }) ?? symbol).replace(/\s+/g, ' ') };
  };
}

/**
 * A flame graph as an ECharts `custom` series: one data item for each frame that the user can see. A frame under
 * 0.5 px, each frame below it, and each row outside the plot is not an item, so the cost of a draw follows what the
 * user sees and not the size of the profile. `width` and `height` are the size of the plot in px, and `top` is the
 * first pixel of the chart that the plot shows (`BaseOptionParts.plotTop`).
 * https://echarts.apache.org/en/option.html#series-custom
 */
export function getFlameGraphSeries(
  data: HierarchyData,
  ctx: HierarchySeriesContext,
  {
    width,
    viewRoot,
    height = getFlameGraphViewport(data, ctx.hiddenRoots, viewRoot).minHeight,
    top = 0,
  }: { width: number; height?: number; top?: number; viewRoot?: string }
): CustomSeriesOption {
  const { theme } = ctx;
  const view = resolveView(data, ctx.hiddenRoots, viewRoot);
  const scale = view.value > 0 ? width / view.value : 0;
  const frameColor = makeFlameGraphColor(data, ctx);
  const mutedColor = colorManipulator.emphasize(theme.colors.background.secondary, 0.1);
  const label = hierarchyLabel(data, ctx);
  const font = `12px ${theme.typography.fontFamily}`;
  const frameLabel = makeFrameLabel(label, ctx, font);
  const firstDepth = Math.floor(top / ROW_HEIGHT);
  const maxDepth = Math.ceil((top + height) / ROW_HEIGHT);
  const barHeight = ROW_HEIGHT - FRAME_GAP;
  const rootAtBottom = isRootAtBottom(ctx.options);
  const items: HierarchyTreeItem[] = [];
  const bars: Bar[] = [];

  // Depth first in the order of the data, with a stack: a profile can have more levels than the call stack.
  const stack: Array<{ frame: FlameFrame; depth: number; parentColor: string; parentValue?: number }> = view.roots
    .map((frame) => ({ frame, depth: 0, parentColor: mutedColor }))
    .reverse();
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { frame, depth, parentColor, parentValue } = next;
    const { id, node, index, start, value } = frame;
    const { name, self, valueRight, sourceRowIndex, sourceFieldIndex } = node;
    const left = (start - view.start) * scale;
    const x = Math.max(0, left);
    const visibleWidth = Math.min(width, left + value * scale) - x;
    if (visibleWidth < MIN_FRAME_WIDTH) {
      continue;
    }
    const color = frameColor(node, index, depth) ?? parentColor;
    if (depth + 1 < maxDepth) {
      const children = placeFrames(node.children, start, id);
      for (let child = children.length - 1; child >= 0; child--) {
        stack.push({ frame: children[child], depth: depth + 1, parentColor: color, parentValue: value });
      }
    }
    // A frame between the root and the plot is not an item, but its children can be.
    if (depth < firstDepth) {
      continue;
    }
    const muted = visibleWidth <= MUTED_FRAME_WIDTH;
    const gap = muted ? 0 : FRAME_GAP;
    const fill = muted ? mutedColor : color;
    const isViewRoot = id === view.focused?.id;
    const hasLabel = label?.show !== false && visibleWidth - gap >= MIN_LABEL_WIDTH;
    const fromRoot = depth * ROW_HEIGHT - top;
    const y = rootAtBottom ? height - fromRoot - barHeight : fromRoot;
    bars.push({
      shape: { x: x + gap / 2, y, width: visibleWidth - gap, height: barHeight },
      fill,
      opacity: !isViewRoot && view.focused?.id.startsWith(id) ? ANCESTOR_OPACITY : 1,
      ...(hasLabel && frameLabel(name, value, visibleWidth - gap)),
    });
    // The frame that fills the width has no id, so a click on it pins the tooltip and does not zoom.
    const itemId = isViewRoot ? undefined : id;
    const itemStyle = { color: fill };
    items.push({ id: itemId, name, value, self, valueRight, parentValue, sourceRowIndex, sourceFieldIndex, itemStyle });
  }

  return {
    id: FLAME_GRAPH_SERIES_ID,
    type: 'custom',
    coordinateSystem: 'none',
    // ECharts draws a series of 3,000 items or more in steps of 400 items, one step in each animation frame.
    // https://echarts.apache.org/en/option.html#series-custom.progressive
    progressive: 0,
    zlevel: ctx.options.zLevel?.series,
    data: items,
    // https://echarts.apache.org/en/option.html#series-custom.renderItem
    renderItem: ({ dataIndex }) => {
      const { shape, fill, opacity, text, align } = bars[dataIndex];
      const rect = { type: 'rect' as const, shape, style: { fill, opacity } };
      // A frame has no hover state, as in core. Otherwise the `highlight` of a hover changes the state of the frame,
      // and a state change paints each frame of the canvas again.
      // https://echarts.apache.org/en/option.html#series-custom.renderItem.return_rect.emphasisDisabled
      if (text === undefined) {
        return { ...rect, emphasisDisabled: true };
      }
      // The label is a child of a group, and not the `textContent` of the rect: in ECharts 6.1.0,
      // `textContent: false` does not remove the label of an element, so a frame that became too narrow
      // kept its old label.
      // https://echarts.apache.org/en/option.html#series-custom.renderItem.return_group
      return {
        type: 'group',
        emphasisDisabled: true,
        children: [
          rect,
          {
            type: 'text',
            silent: true,
            z2: 1,
            style: {
              x: align === 'right' ? shape.x + shape.width - LABEL_PADDING : shape.x + LABEL_PADDING,
              y: shape.y + shape.height / 2,
              text,
              // The label of a dimmed frame contrasts with the color that the panel shows.
              fill: resolveContrastLabelColor(theme, fill, opacity),
              font,
              align,
              verticalAlign: 'middle',
              width: shape.width - 2 * LABEL_PADDING,
              overflow: 'truncate',
              ellipsis: '',
            },
          },
        ],
      };
    },
    tooltip: hierarchyTooltip(data, ctx),
  };
}
