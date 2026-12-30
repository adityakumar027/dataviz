import { getHierarchyIssue } from './hierarchyIssue';
import { type VizLegendItem } from '@grafana/ui';
import { type FieldConfigSource } from '@grafana/data';
import { frameToHierarchy, getHierarchyValueFields, type HierarchyData } from 'lib/echarts/converters/hierarchy';
import {
  getFlameGraphSeries,
  getFlameGraphViewport,
  isRootAtBottom,
  makeFlameGraphColor,
} from 'lib/echarts/options/flameGraph';
import {
  getSunburstSeries,
  getTreemapSeries,
  hierarchyDefaultOptions,
  type HierarchySeriesContext,
  makeHierarchyColorResolver,
} from 'lib/echarts/options/hierarchy';
import { DEFAULT_CHART_LEGEND } from 'lib/echarts/options/legend';
import { unlistedIf } from 'lib/echarts/options/legendItems';
import { getValueFormatter } from 'lib/echarts/style';
import { getHiddenSeriesNames, isSeriesHiddenByName } from 'lib/grafana/fields/seriesConfig';
import {
  type ChartContext,
  type ChartModule,
  type EChartFlameGraphOption,
  type EChartSunburstSeriesOption,
  type EChartTreemapSeriesOption,
  type HierarchyChartContext,
} from './types';

/**
 * Top-level node names that the legend visibility toggle hides. The legend lists
 * the roots, so the toggle writes root names into the `hideSeriesFrom` override.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/configure-legend/#isolate-series-data-in-a-visualization
 */
function getHiddenRootNames(data: HierarchyData, fieldConfig: FieldConfigSource): Set<string> {
  return getHiddenSeriesNames(
    fieldConfig,
    data.roots.map((root) => root.name)
  );
}

/** The last tree of each list of frames, with the inputs that made it. */
const trees = new WeakMap<object, { inputs: unknown[]; data: HierarchyData | null }>();

/**
 * The tree of the frames. `getViewport`, `buildOption` and `buildLegendItems` read the same frames, so the tree
 * is made one time for each change of the data, the theme, the Levels option or the Value options.
 */
function getHierarchyData(ctx: ChartContext): HierarchyData | null {
  const { hierarchyLevels, reduceOptions } = ctx.options;
  const inputs = [ctx.theme, hierarchyLevels, reduceOptions];
  const last = trees.get(ctx.frames);
  if (last?.inputs.every((input, index) => input === inputs[index])) {
    return last.data;
  }
  const data = frameToHierarchy(ctx.frames, ctx.theme, hierarchyLevels, reduceOptions);
  trees.set(ctx.frames, { inputs, data });
  return data;
}

/**
 * Hierarchy chart family: treemap, sunburst and flame graph built from a value-weighted tree.
 *
 * The tree is reconstructed from either a flame-graph nested-set frame or a flat
 * categorical frame (see echarts/converters/hierarchy.ts). The render variants
 * share the same model; `ctx.seriesType` selects one.
 */
export const hierarchyChartModule: ChartModule = {
  legend: DEFAULT_CHART_LEGEND,

  getDataIssue(ctx) {
    return getHierarchyIssue(ctx.frames, ctx.options.reduceOptions);
  },

  // The sunburst labels depend on the size of the arcs in pixels.
  rebuildOnResize: (ctx) => ctx.seriesType === 'sunburst',

  // The flame graph is one row for each level, so it can be higher than the panel.
  getViewport(ctx, viewRoot) {
    const data = ctx.seriesType === 'flamegraph' ? getHierarchyData(ctx) : null;
    if (!data) {
      return undefined;
    }
    const viewport = getFlameGraphViewport(data, getHiddenRootNames(data, ctx.fieldConfig), viewRoot);
    return { ...viewport, startsAtBottom: isRootAtBottom(ctx.options) };
  },

  buildOption(
    ctx: HierarchyChartContext,
    { plotWidth = 0, plotHeight, plotTop, viewRoot }
  ): EChartTreemapSeriesOption | EChartSunburstSeriesOption | EChartFlameGraphOption | null {
    const data = getHierarchyData(ctx);
    if (!data) {
      return null;
    }

    const valueFields = getHierarchyValueFields(ctx.frames, ctx.options.reduceOptions);
    const seriesCtx: HierarchySeriesContext = {
      ...ctx,
      valueFields,
      formatValue: valueFields[0] ? getValueFormatter(valueFields[0], ctx.theme, ctx.timeZone) : ctx.formatValue,
      // A legend click hides a top-level node, as a core pie hides a slice.
      hiddenRoots: getHiddenRootNames(data, ctx.fieldConfig),
    };

    if (ctx.seriesType === 'flamegraph') {
      const plot = { width: plotWidth, height: plotHeight, top: plotTop, viewRoot };
      return { ...hierarchyDefaultOptions, series: [getFlameGraphSeries(data, seriesCtx, plot)] };
    }
    if (ctx.seriesType === 'sunburst') {
      const plot = { width: plotWidth, height: plotHeight ?? 0 };
      return { ...hierarchyDefaultOptions, series: [getSunburstSeries(data, seriesCtx, plot)] };
    }
    return { ...hierarchyDefaultOptions, series: [getTreemapSeries(data, seriesCtx)] };
  },

  buildLegendItems(ctx: HierarchyChartContext): VizLegendItem[] {
    const data = getHierarchyData(ctx);
    if (!data) {
      return [];
    }

    // Only top-level nodes are listed; deeper nodes inherit derived shades and
    // would overwhelm a flat legend. Swatch color mirrors the chart via the shared
    // resolver: a fixed-color override wins, then the field's by-value color
    // scheme, then the classic palette by position. The flame graph has its own
    // colors (see `makeFlameGraphColor`).
    const hidden = getHiddenRootNames(data, ctx.fieldConfig);
    const valueFields = getHierarchyValueFields(ctx.frames, ctx.options.reduceOptions);
    const resolveColor = makeHierarchyColorResolver(ctx.theme, ctx.fieldConfig, valueFields[0]);
    const frameColor =
      ctx.seriesType === 'flamegraph' ? makeFlameGraphColor(data, { ...ctx, valueFields, hiddenRoots: hidden }) : null;
    return data.roots.map((root, index) => ({
      label: root.name,
      fieldName: root.name,
      color: frameColor ? frameColor(root, index, 0) : resolveColor(root.name, root.value, index, 0),
      yAxis: 1,
      disabled: hidden.has(root.name),
      // A "Fields with name" override that names the node sets `hideFrom.legend`.
      data: unlistedIf(isSeriesHiddenByName(ctx.fieldConfig, root.name, 'legend')),
      getItemKey: () => `hierarchy-${index}`,
      getDisplayValues: () => [],
    }));
  },
};
